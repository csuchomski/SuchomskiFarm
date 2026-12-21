-- 095 — a reservation can be changed
--
-- STATUS: run 2026-12-21
--
-- The farm could cancel a reservation but not change it: a customer who
-- asked for 1 gallon and wanted 2 had to be cancelled and reserved again,
-- which lost when they'd first asked. Now change_reservation(order, qty)
-- moves the stock held for it up or down and keeps the order.
--
--   orders.original_quantity  what was first asked for, kept the first time
--                             it's changed (null while never changed)
--   orders.changed_at         when it was last changed
--   orders.changed_by         who last changed it
--
-- Stamped by stamp_order_actors, like 094's columns, so a signed-in user
-- can't write them directly and any path that changes a reservation's
-- quantity is recorded.
--
-- Owners only. Like reserve_product, the owner isn't held back by stock set
-- aside for weekly pickups — only by what's actually unreserved.
--
-- Also: cancel_order counted in whole units (int), so cancelling a 1.5
-- gallon reservation released 2 gallons of holds. Held stock is correct
-- today (1 gallon held, one 1-gallon order open), so nothing to repair; it
-- now counts exactly.

alter table public.orders
  add column if not exists original_quantity numeric,
  add column if not exists changed_at timestamptz,
  add column if not exists changed_by uuid;

comment on column public.orders.original_quantity is 'What was first reserved, kept when the reservation is first changed (095).';
comment on column public.orders.changed_at is 'When the reservation''s quantity was last changed (095).';
comment on column public.orders.changed_by is 'Who last changed the reservation''s quantity (095).';

create or replace function public.stamp_order_actors()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_me uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if v_me is not null then
      new.placed_by := v_me;
      new.picked_up_by := case when new.status = 'completed' then v_me end;
      new.cancelled_by := case when new.status = 'cancelled' then v_me end;
      new.original_quantity := null;
      new.changed_at := null;
      new.changed_by := null;
    end if;
    return new;
  end if;

  -- The server (no signed-in user) may set these freely: that's the backfill.
  if v_me is null then
    return new;
  end if;

  new.placed_by := old.placed_by;
  new.picked_up_by := old.picked_up_by;
  new.cancelled_by := old.cancelled_by;
  new.original_quantity := old.original_quantity;
  new.changed_at := old.changed_at;
  new.changed_by := old.changed_by;

  if new.status is distinct from old.status then
    if new.status = 'completed' then
      new.picked_up_by := v_me;
    elsif new.status = 'cancelled' then
      new.cancelled_by := v_me;
    end if;
    -- A pickup undone: no longer picked up by anyone.
    if old.status = 'completed' and new.status <> 'completed' then
      new.picked_up_by := null;
    end if;
  end if;

  -- A reservation changed while it waits (095).
  if old.status = 'reserved' and new.status = 'reserved' and new.quantity is distinct from old.quantity then
    new.original_quantity := coalesce(old.original_quantity, old.quantity);
    new.changed_at := now();
    new.changed_by := v_me;
  end if;
  return new;
end $$;

create or replace function public.change_reservation(p_order_id bigint, p_quantity numeric)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_order orders%rowtype;
  v_change numeric;
  v_batch record;
  v_take numeric;
begin
  p_quantity := round(p_quantity, 3);
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Invalid quantity — to take it to nothing, cancel the order';
  end if;

  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not public.is_business_owner(v_order.business_id) then raise exception 'Not allowed'; end if;
  if v_order.status <> 'reserved' then raise exception 'Only an order waiting for pickup can be changed'; end if;

  -- Same lock order as reserve_product: the product, then its batches.
  perform 1 from products where id = v_order.product_id for update;

  v_change := p_quantity - v_order.quantity;
  if v_change = 0 then return; end if;

  if v_change > 0 then
    for v_batch in
      select * from inventory_batches
      where product_id = v_order.product_id and quantity > reserved
      order by produced_date for update
    loop
      exit when v_change <= 0;
      v_take := least(v_batch.quantity - v_batch.reserved, v_change);
      update inventory_batches set reserved = reserved + v_take where id = v_batch.id;
      v_change := v_change - v_take;
    end loop;
    if v_change > 0 then
      raise exception 'Not enough on the shelf — only % more is unreserved', round(p_quantity - v_order.quantity - v_change, 3);
    end if;
  else
    v_change := -v_change;
    for v_batch in
      select * from inventory_batches
      where product_id = v_order.product_id and reserved > 0
      order by produced_date for update
    loop
      exit when v_change <= 0;
      v_take := least(v_batch.reserved, v_change);
      update inventory_batches set reserved = reserved - v_take where id = v_batch.id;
      v_change := v_change - v_take;
    end loop;
  end if;

  update orders set quantity = p_quantity where id = p_order_id;
end $$;

revoke all on function public.change_reservation(bigint, numeric) from public, anon;
grant execute on function public.change_reservation(bigint, numeric) to authenticated;

create or replace function public.cancel_order(p_order_id bigint)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_order orders%rowtype; v_remaining numeric; v_batch record; v_take numeric;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not coalesce(v_order.customer_id = auth.uid(), false) and not public.is_business_owner(v_order.business_id) then raise exception 'Not allowed'; end if;
  if v_order.status <> 'reserved' then raise exception 'Order is not active'; end if;
  v_remaining := v_order.quantity;
  for v_batch in
    select * from inventory_batches
    where product_id = v_order.product_id and reserved > 0
    order by produced_date for update
  loop
    exit when v_remaining <= 0;
    v_take := least(v_batch.reserved, v_remaining);
    update inventory_batches set reserved = reserved - v_take where id = v_batch.id;
    v_remaining := v_remaining - v_take;
  end loop;
  update orders set status = 'cancelled', cancelled_date = now() where id = p_order_id;
end $$;
