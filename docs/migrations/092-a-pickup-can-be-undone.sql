-- 092 — a pickup can be undone
--
-- STATUS: run 2026-12-20
--
-- Marking the wrong order picked up was only fixable by hand (090, 091):
-- every pickup touches the order, the books (084), the cow's credit, the
-- jar count and the stock, and putting the stock back meant working out
-- from the milking records which days it came from. Now:
--
--   public.order_draws    which produced dates each pickup drew from, and
--                         how much of each — written by complete_pickup and
--                         complete_scheduled_pickup from here on
--   orders.fulfilled_week the week of a weekly order a pickup counted for —
--                         written by collect_as_weekly and
--                         complete_scheduled_pickup
--   public.undo_pickup    puts a completed pickup back the way it was
--
-- What undo_pickup does, by how the pickup was made:
--
--   a reservation collected (complete_pickup, or collect_as_weekly)
--       → the order is reserved again, unpaid, and its milk is held for it
--         again on the days it came from. Collected as a weekly pickup, it
--         is untied from the weekly order and that week is due again.
--   a weekly pickup with no reservation (complete_scheduled_pickup)
--       → there was no order before it, so the order is cancelled; its milk
--         goes back on the shelf, and that week is due again.
--
-- Either way: the books line goes (post_order_to_books, 084), the cow's
-- credit is withdrawn (herd.meat_sales and herd.revenue_entries,
-- soft-deleted), and the jars the pickup counted out are taken off (the
-- pickup line is removed, so a real pickup later counts them again —
-- jar_ledger allows one per order).
--
-- A pickup made before this migration has no draws on file: its milk goes
-- back on the first day it drew from (orders.added_from). Its week, for a
-- weekly pickup, is the fulfilled date nearest the day it was picked up.
--
-- A short pickup (1.5 of 2 gallons) released the rest to the shelf when it
-- was collected; undone, the order is for what was picked up.
--
-- Owners only. Also: the per-cow sale rows (herd.meat_sales) of orders 4788
-- and 4791 were missed by 090 and 091 and are soft-deleted here.

-- ── where a pickup's milk came from ─────────────────────────────────────

create table if not exists public.order_draws (
  order_id      bigint not null references public.orders(id) on delete cascade,
  produced_date date   not null,
  quantity      numeric not null check (quantity > 0),
  primary key (order_id, produced_date)
);

comment on table public.order_draws is
  'Which produced dates a pickup drew its stock from, and how much of each (092). Written by complete_pickup and complete_scheduled_pickup; read by undo_pickup to put the stock back where it came from.';

-- Written and read only by the functions, which are security definer.
alter table public.order_draws enable row level security;

alter table public.orders
  add column if not exists fulfilled_week date;

comment on column public.orders.fulfilled_week is
  'The week of the weekly order (schedule_id) this pickup counted for (092). undo_pickup makes that week due again.';

-- ── complete_pickup: unchanged, but notes what it drew ─────────────────

create or replace function public.complete_pickup(p_order_id bigint, p_final_quantity numeric default null::numeric, p_payment_method text default null::text, p_amount_paid numeric default null::numeric)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_order orders%rowtype; v_final numeric; v_release numeric; v_consume numeric;
        v_batch record; v_take numeric; v_price numeric; v_added_from date; v_added_to date;
        v_by_animal jsonb := '{}'::jsonb;
        v_key text; v_animal uuid; v_qty numeric; v_total_cost numeric;
begin
  select * into v_order from orders where id = p_order_id for update;
  if not found then raise exception 'Order not found'; end if;
  if not coalesce(v_order.customer_id = auth.uid(), false) and not public.is_business_owner(v_order.business_id) then raise exception 'Not allowed'; end if;
  if v_order.status <> 'reserved' then raise exception 'Order is not active'; end if;
  v_final := round(coalesce(p_final_quantity, v_order.quantity), 3);
  if v_final < 0 or v_final > v_order.quantity then raise exception 'Invalid final quantity'; end if;
  if p_payment_method is not null and not exists (
       select 1 from payment_methods
        where code = p_payment_method and active
          and business_id = v_order.business_id
     ) then
    raise exception 'Invalid payment method: %', p_payment_method; end if;

  v_release := v_order.quantity - v_final;
  for v_batch in
    select * from inventory_batches where inventory_batches.product_id = v_order.product_id and reserved > 0
    order by produced_date for update
  loop
    exit when v_release <= 0;
    v_take := least(v_batch.reserved, v_release);
    update inventory_batches set reserved = reserved - v_take where id = v_batch.id;
    v_release := v_release - v_take;
  end loop;

  -- A pickup undone and collected again starts its draws afresh.
  delete from order_draws where order_id = p_order_id;

  v_consume := v_final;
  for v_batch in
    select * from inventory_batches where inventory_batches.product_id = v_order.product_id and reserved > 0
    order by produced_date for update
  loop
    exit when v_consume <= 0;
    v_take := least(v_batch.reserved, v_consume);
    if v_take > 0 then
      v_added_from := least(coalesce(v_added_from, v_batch.produced_date), v_batch.produced_date);
      v_added_to   := greatest(coalesce(v_added_to, v_batch.produced_date), v_batch.produced_date);
      -- Remember which animals supplied this much, before the batch is
      -- decremented and possibly deleted below.
      --
      -- This used to read herd_animal_id off the batch, which is null on a
      -- pooled batch — one tank, several cows — so a farm that pools its milk
      -- attributed nothing to anybody, ever. batch_shares splits what was
      -- taken across the milkings that filled it, and answers for a batch
      -- that names one animal too.
      for v_animal, v_qty in
        select animal_id, quantity from herd.batch_shares(v_batch.id, v_take)
      loop
        v_key := v_animal::text;
        v_by_animal := jsonb_set(
          v_by_animal, array[v_key],
          to_jsonb(coalesce((v_by_animal ->> v_key)::numeric, 0) + v_qty)
        );
      end loop;
      -- Which day it came from, so undo_pickup can put it back there (092).
      insert into order_draws (order_id, produced_date, quantity)
      values (p_order_id, v_batch.produced_date, v_take)
      on conflict (order_id, produced_date) do update set quantity = order_draws.quantity + excluded.quantity;
    end if;
    update inventory_batches set quantity = quantity - v_take, reserved = reserved - v_take where id = v_batch.id;
    v_consume := v_consume - v_take;
  end loop;
  delete from inventory_batches where inventory_batches.product_id = v_order.product_id and quantity = 0;

  select price into v_price from products where id = v_order.product_id;
  v_total_cost := round(coalesce(v_price,0) * v_final, 2);

  update orders set status='completed', picked_up_date=now(), quantity=v_final,
    unit_price = v_price, total_cost = v_total_cost,
    payment_method = p_payment_method, amount_paid = p_amount_paid,
    added_from = v_added_from, added_to = v_added_to
  where id = p_order_id;

  -- Split the proceeds across the animals that actually supplied this order.
  -- The arithmetic moved to herd.attribute_order, which the standing-order
  -- path now shares — it had none of its own and credited nobody.
  if v_final > 0 and v_by_animal <> '{}'::jsonb then
    perform herd.attribute_order(
      p_order_id, v_order.product_id, v_by_animal, round(v_total_cost * 100)::bigint, current_date
    );
  end if;
end $function$;

-- ── complete_scheduled_pickup: unchanged, but notes draws and the week ──

create or replace function public.complete_scheduled_pickup(p_schedule_id bigint, p_quantity numeric default null::numeric, p_payment_method text default null::text, p_amount_paid numeric default null::numeric)
returns bigint
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_sched schedules%rowtype; v_qty numeric; v_pickup_date date; v_remaining numeric;
        v_batch record; v_take numeric; v_order_id bigint; v_price numeric;
        v_added_from date; v_added_to date; v_business bigint;
        -- Who filled the tank this pickup drew from, and how much of it was
        -- theirs. Nothing here tracked that before, so a standing order sold
        -- milk that no cow was ever credited for.
        v_by_animal jsonb := '{}'::jsonb;
        v_key text; v_animal uuid; v_part numeric;
        -- Which days it drew from (092), written once the order exists.
        v_draws jsonb := '{}'::jsonb;
        v_day text;
begin
  select * into v_sched from schedules where id = p_schedule_id for update;
  if not found then raise exception 'Schedule not found'; end if;
  if not coalesce(v_sched.customer_id = auth.uid(), false) and not public.is_business_owner(v_sched.business_id) then raise exception 'Not allowed'; end if;
  if v_sched.cancelled_at is not null then raise exception 'That standing order was cancelled'; end if;
  v_qty := round(coalesce(p_quantity, v_sched.quantity), 3);
  if v_qty <= 0 then raise exception 'Invalid quantity'; end if;
  if v_qty > v_sched.quantity and not public.is_business_owner(v_sched.business_id) then
    raise exception 'This week is for % — collecting more than that needs a separate order', v_sched.quantity;
  end if;
  if p_payment_method is not null and not exists (
       select 1 from payment_methods
        where code = p_payment_method and active
          and business_id = v_sched.business_id
     ) then
    raise exception 'Invalid payment method: %', p_payment_method; end if;
  v_pickup_date := next_pickup_date(v_sched.day, v_sched.start_date, v_sched.skipped_dates, v_sched.fulfilled_dates);
  if v_pickup_date is null then raise exception 'That standing order has no next pickup'; end if;

  select business_id, price into v_business, v_price from products where id = v_sched.product_id;

  v_remaining := v_qty;
  for v_batch in
    select * from inventory_batches where inventory_batches.product_id = v_sched.product_id and quantity > reserved
    order by produced_date for update
  loop
    exit when v_remaining <= 0;
    v_take := least(v_batch.quantity - v_batch.reserved, v_remaining);
    if v_take > 0 then
      v_added_from := least(coalesce(v_added_from, v_batch.produced_date), v_batch.produced_date);
      v_added_to   := greatest(coalesce(v_added_to, v_batch.produced_date), v_batch.produced_date);
      v_day := to_char(v_batch.produced_date, 'YYYY-MM-DD');
      v_draws := jsonb_set(v_draws, array[v_day], to_jsonb(coalesce((v_draws ->> v_day)::numeric, 0) + v_take));
    end if;
    for v_animal, v_part in
      select animal_id, quantity from herd.batch_shares(v_batch.id, v_take)
    loop
      v_key := v_animal::text;
      v_by_animal := jsonb_set(
        v_by_animal, array[v_key],
        to_jsonb(coalesce((v_by_animal ->> v_key)::numeric, 0) + v_part)
      );
    end loop;
    update inventory_batches set quantity = quantity - v_take where id = v_batch.id;
    v_remaining := v_remaining - v_take;
  end loop;
  if v_remaining > 0 then raise exception 'Not enough inventory on hand for this pickup'; end if;
  delete from inventory_batches where inventory_batches.product_id = v_sched.product_id and quantity = 0;

  insert into orders (customer_id, product_id, quantity, status, reserved_date, picked_up_date, schedule_id,
                      unit_price, total_cost, payment_method, amount_paid, added_from, added_to, business_id,
                      fulfilled_week)
  values (v_sched.customer_id, v_sched.product_id, v_qty, 'completed', now(), now(), p_schedule_id,
          v_price, round(coalesce(v_price,0) * v_qty, 2), p_payment_method, p_amount_paid,
          v_added_from, v_added_to, v_business, v_pickup_date)
  returning id into v_order_id;

  insert into order_draws (order_id, produced_date, quantity)
  select v_order_id, d.key::date, d.value::numeric from jsonb_each_text(v_draws) d;

  if v_by_animal <> '{}'::jsonb then
    perform herd.attribute_order(
      v_order_id, v_sched.product_id, v_by_animal,
      round(round(coalesce(v_price, 0) * v_qty, 2) * 100)::bigint, current_date
    );
  end if;

  update schedules
  set fulfilled_dates = coalesce(fulfilled_dates, '[]'::jsonb) || to_jsonb(to_char(v_pickup_date, 'YYYY-MM-DD'))
  where id = p_schedule_id;
  return v_order_id;
end $function$;

-- ── collect_as_weekly: unchanged, but notes the week ────────────────────

create or replace function public.collect_as_weekly(
  p_order_id bigint,
  p_schedule_id bigint,
  p_final_quantity numeric default null,
  p_payment_method text default null,
  p_amount_paid numeric default null
)
returns date
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  o orders%rowtype;
  s schedules%rowtype;
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_target int;
  v_week date;
  d date;
begin
  select * into o from orders where id = p_order_id for update;
  if not found or not public.is_business_owner(o.business_id) then
    raise exception 'Only the farm can record a pickup as the weekly one.';
  end if;
  if o.status <> 'reserved' then
    raise exception 'That order has already been collected or cancelled.';
  end if;
  select * into s from schedules where id = p_schedule_id for update;
  if not found or s.business_id is distinct from o.business_id
     or s.customer_id <> o.customer_id or s.product_id <> o.product_id then
    raise exception 'That weekly order isn''t this customer''s, for this product.';
  end if;
  if s.cancelled_at is not null then
    raise exception 'That weekly order was stopped.';
  end if;

  v_target := array_position(array['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'], s.day) - 1;
  for d in select g::date from generate_series(v_today - 6, v_today + 6, interval '1 day') g
             order by abs(g::date - v_today), g loop
    if extract(dow from d)::int = v_target
       and (s.start_date is null or d >= s.start_date)
       and not coalesce(s.skipped_dates, '[]'::jsonb) ? to_char(d, 'YYYY-MM-DD')
       and not coalesce(s.fulfilled_dates, '[]'::jsonb) ? to_char(d, 'YYYY-MM-DD') then
      v_week := d;
      exit;
    end if;
  end loop;
  if v_week is null then
    raise exception 'No week of that weekly order is due this week.';
  end if;

  update orders set schedule_id = p_schedule_id where id = p_order_id;
  perform public.complete_pickup(p_order_id, p_final_quantity, p_payment_method, p_amount_paid);
  update orders set fulfilled_week = v_week where id = p_order_id;
  update schedules
     set fulfilled_dates = coalesce(fulfilled_dates, '[]'::jsonb) || to_jsonb(to_char(v_week, 'YYYY-MM-DD'))
   where id = p_schedule_id;
  return v_week;
end $function$;

-- ── undo_pickup ─────────────────────────────────────────────────────────

create or replace function public.undo_pickup(p_order_id bigint)
returns text
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $function$
declare
  o          orders%rowtype;
  v_walk_up  boolean;
  v_week     date;
  v_picked   date;
  v_draw     record;
  v_batch    record;
begin
  select * into o from orders where id = p_order_id for update;
  if not found or not public.is_business_owner(o.business_id) then
    raise exception 'Only the farm can undo a pickup.';
  end if;
  if o.status <> 'completed' then
    raise exception 'That order isn''t picked up, so there''s nothing to undo.';
  end if;

  -- A weekly pickup with no reservation behind it: complete_scheduled_pickup
  -- writes the order at the moment of pickup, reserved and picked up at once.
  v_walk_up := o.schedule_id is not null and o.reserved_date = o.picked_up_date;
  v_picked := (o.picked_up_date at time zone 'America/Chicago')::date;

  -- The stock, back on the days it came from. Held for the order again,
  -- unless there was no order before the pickup.
  for v_draw in
    select produced_date, quantity from order_draws where order_id = o.id
    union all
    -- Picked up before 092: no draws on file, so the first day it drew from.
    select coalesce(o.added_from, v_picked), o.quantity
     where not exists (select 1 from order_draws where order_id = o.id)
  loop
    select * into v_batch from inventory_batches
     where product_id = o.product_id and produced_date = v_draw.produced_date
     order by id desc limit 1 for update;
    if found then
      update inventory_batches
         set quantity = quantity + v_draw.quantity,
             reserved = reserved + case when v_walk_up then 0 else v_draw.quantity end
       where id = v_batch.id;
    else
      insert into inventory_batches (product_id, produced_date, quantity, reserved, business_id)
      values (o.product_id, v_draw.produced_date, v_draw.quantity,
              case when v_walk_up then 0 else v_draw.quantity end, o.business_id);
    end if;
  end loop;
  delete from order_draws where order_id = o.id;

  -- The week it counted for is due again.
  if o.schedule_id is not null then
    v_week := o.fulfilled_week;
    if v_week is null then
      -- Picked up before 092: the fulfilled week nearest the pickup.
      select f::date into v_week
        from schedules s, jsonb_array_elements_text(coalesce(s.fulfilled_dates, '[]'::jsonb)) f
       where s.id = o.schedule_id and abs(f::date - v_picked) <= 6
       order by abs(f::date - v_picked), f::date desc
       limit 1;
    end if;
    if v_week is not null then
      update schedules
         set fulfilled_dates = coalesce(fulfilled_dates, '[]'::jsonb) - to_char(v_week, 'YYYY-MM-DD')
       where id = o.schedule_id;
    end if;
  end if;

  -- The cow's credit for it.
  update herd.meat_sales set deleted_at = now()
   where order_id = o.id and deleted_at is null;
  update herd.revenue_entries set deleted_at = now()
   where deleted_at is null and category in ('milk_attributed', 'packaged_meat')
     and note like 'Order #' || o.id || ' —%';

  -- The jars it counted out. Removed rather than offset: one pickup line per
  -- order (jar_ledger_one_per_order), so a real pickup later counts them.
  delete from jar_ledger where order_id = o.id and kind = 'pickup';

  -- The order itself. Its books line follows the status (084).
  if v_walk_up then
    update orders
       set status = 'cancelled', cancelled_date = now(), picked_up_date = null,
           amount_paid = null, payment_method = null, fulfilled_week = null
     where id = o.id;
    return 'cancelled';
  end if;

  update orders
     set status = 'reserved', picked_up_date = null,
         amount_paid = null, payment_method = null, unit_price = null, total_cost = null,
         added_from = null, added_to = null, fulfilled_week = null,
         -- Collected as a weekly pickup: untied, as it was before.
         schedule_id = case when v_week is not null or o.fulfilled_week is not null then null else o.schedule_id end
   where id = o.id;
  return 'reserved';
end $function$;

revoke all on function public.undo_pickup(bigint) from public, anon;
grant execute on function public.undo_pickup(bigint) to authenticated;

-- ── missed by 090 and 091 ───────────────────────────────────────────────

update herd.meat_sales set deleted_at = now()
 where order_id in (4788, 4791) and deleted_at is null
   and id in ('bb105f11-fdc7-4a37-bf64-294f854b07bf', '2ca6e156-a521-4f70-90c4-d936c38b9ed2');
