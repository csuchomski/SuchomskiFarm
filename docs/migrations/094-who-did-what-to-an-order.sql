-- 094 — who did what to an order
--
-- STATUS: run 2026-12-20
--
-- An order recorded when it was placed, picked up and cancelled, but not by
-- whom. The only trace was store_events, which logs a customer's own
-- actions and nothing the farm does — so "the farm did it" was an absence,
-- not a record. Now:
--
--   orders.placed_by     who placed it
--   orders.picked_up_by  who marked it picked up
--   orders.cancelled_by  who cancelled it
--
-- set by a trigger from whoever is signed in (auth.uid()), so every path —
-- the shop, Orders, weekly pickups, collect_as_weekly, undo_pickup — is
-- covered without changing any of them. A signed-in user can't change them
-- afterwards (the trigger puts the old values back); only the server, with
-- no user, can, which is how the backfill below writes.
--
-- Backfill, where it can be known:
--   placed_by     the customer, if store_events logged them reserving it (it
--                 logs only a customer's own actions); otherwise, if the
--                 farm has exactly one owner, that owner — only an owner can
--                 reserve for someone else (reserve_product). A weekly pickup
--                 handed over with no reservation was placed by whoever
--                 handed it over.
--   picked_up_by  the same way, from store_events' picked_up.
--   cancelled_by  not logged anywhere, so left empty — except order 4788,
--                 cancelled by 090 on the owner's instruction.
-- Only for orders placed after the farm's first store event: before it,
-- nothing was logged, and an empty log proves nothing.
--
-- Also: owners can read order_draws (092), for the order details page.

alter table public.orders
  add column if not exists placed_by uuid,
  add column if not exists picked_up_by uuid,
  add column if not exists cancelled_by uuid;

comment on column public.orders.placed_by is 'Who placed this order (094). Set from auth.uid() by stamp_order_actors.';
comment on column public.orders.picked_up_by is 'Who marked this order picked up (094). Cleared when the pickup is undone.';
comment on column public.orders.cancelled_by is 'Who cancelled this order (094).';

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
  return new;
end $$;

drop trigger if exists trg_stamp_order_actors on public.orders;
create trigger trg_stamp_order_actors
  before insert or update on public.orders
  for each row execute function public.stamp_order_actors();

-- ── backfill ────────────────────────────────────────────────────────────

with log_start as (
  select business_id, min(at) as since from public.store_events group by business_id
),
sole_owner as (
  select business_id, (array_agg(user_id))[1] as owner_id
    from public.business_members where role = 'owner'
   group by business_id having count(*) = 1
),
known as (
  select o.id,
         exists (select 1 from public.store_events e
                  where e.order_id = o.id and e.kind = 'reserved' and e.customer_id = o.customer_id) as customer_reserved,
         exists (select 1 from public.store_events e
                  where e.order_id = o.id and e.kind = 'picked_up' and e.customer_id = o.customer_id) as customer_picked,
         s.owner_id,
         (o.schedule_id is not null and o.reserved_date = o.picked_up_date) as walk_up
    from public.orders o
    join log_start l on l.business_id = o.business_id and o.reserved_date >= l.since
    left join sole_owner s on s.business_id = o.business_id
)
update public.orders o
   set placed_by = case
         when k.customer_reserved then o.customer_id
         when k.walk_up and k.customer_picked then o.customer_id
         else k.owner_id end,
       picked_up_by = case
         when o.status <> 'completed' then null
         when k.customer_picked then o.customer_id
         else k.owner_id end
  from known k
 where k.id = o.id and o.placed_by is null;

update public.orders
   set cancelled_by = 'c3bec7a2-9b0d-4ec6-8994-accd67660e1f'
 where id = 4788 and status = 'cancelled' and cancelled_by is null;

-- ── order details may show where the milk came from ─────────────────────

drop policy if exists order_draws_owner_read on public.order_draws;
create policy order_draws_owner_read on public.order_draws
  for select to authenticated
  using (exists (select 1 from public.orders o
                  where o.id = order_draws.order_id and public.is_business_owner(o.business_id)));

grant select on public.order_draws to authenticated;
