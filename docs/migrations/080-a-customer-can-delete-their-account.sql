-- 080 — a customer can delete their account
--
-- STATUS: run 2026-12-05 (rehearsed first in a rolled-back transaction as a
-- customer, the farmer and anon)
--
-- Asked for: customers able to edit their name and phone, and to delete their
-- account, without it actually being deleted from the database. "I want to
-- keep history of any account created unless I delete it."
--
-- Editing needs nothing new: "update own profile" and the column grants from
-- 024 already let a customer change their own first_name, last_name and phone.
--
-- Deleting is a mark, profiles.deleted_at, and nothing is removed. Orders,
-- payments, jars, the herd's revenue and the profile itself all stay as they
-- were. What changes:
--
--   - their open reservations are cancelled, through cancel_my_order, so the
--     stock they were holding goes back on the shelf
--   - their weekly pickups are stopped, so the farm stops setting milk aside
--     for someone who has gone
--   - each farm they bought from gets an alert, account_deleted, because
--     those pickups stopping is something the farmer needs to know
--   - they can't reserve or start a weekly pickup again until they restore
--     the account (the trigger below, so it holds whatever calls it)
--
-- Their login is untouched: removing an auth user needs the service_role
-- key, which the app never has. Signing in to a deleted account shows them
-- that it was deleted and offers to restore it, which is also the only way
-- back in, since signing up again with the same email does nothing.
--
-- deleted_at is not granted to anyone. It is set and cleared only by the two
-- functions here, so a customer can't hide from, or undo, what the farm sees.
--
-- Someone who belongs to a farm in Grazerbook can't delete themselves from
-- the store: the account is the farm's too.
--
-- The farmer still removes an account for good with delete_customer (024),
-- which keeps refusing anyone with orders on file.

alter table public.profiles add column if not exists deleted_at timestamptz;

comment on column public.profiles.deleted_at is
  'Set when the customer deleted their own account in the store (080). '
  'Nothing is removed; their history stays. Null means active.';

-- The new alert.
alter table public.store_events drop constraint store_events_kind_check;
alter table public.store_events add constraint store_events_kind_check
  check (kind in ('reserved', 'scheduled', 'picked_up', 'account_deleted'));

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me    uuid := auth.uid();
  v_order bigint;
begin
  if v_me is null then
    raise exception 'Sign in first.';
  end if;
  if not exists (select 1 from public.profiles where id = v_me and deleted_at is null) then
    raise exception 'This account is already deleted.';
  end if;
  if exists (select 1 from public.business_members where user_id = v_me) then
    raise exception 'This account belongs to a farm in Grazerbook, so it can''t be deleted from the store.';
  end if;

  -- Reservations: cancelled the way the customer would cancel each one, so
  -- the held stock is released by the one function that knows how.
  for v_order in
    select id from public.orders
     where customer_id = v_me and picked_up_date is null and cancelled_date is null
  loop
    perform public.cancel_my_order(v_order);
  end loop;

  update public.schedules set cancelled_at = now()
   where customer_id = v_me and cancelled_at is null;

  insert into public.store_events (business_id, kind, customer_id)
  select distinct b, 'account_deleted', v_me
    from (
      select business_id as b from public.business_customers where customer_id = v_me
      union select business_id from public.orders where customer_id = v_me
      union select business_id from public.schedules where customer_id = v_me
    ) farms
   where b is not null;

  update public.profiles set deleted_at = now() where id = v_me;
end;
$$;

revoke execute on function public.delete_my_account() from public, anon;
grant  execute on function public.delete_my_account() to authenticated;

-- Back again. Cancelled pickups stay cancelled; they start new ones.
create or replace function public.restore_my_account()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first.';
  end if;
  update public.profiles set deleted_at = null
   where id = auth.uid() and deleted_at is not null;
  if not found then
    raise exception 'This account isn''t deleted.';
  end if;
end;
$$;

revoke execute on function public.restore_my_account() from public, anon;
grant  execute on function public.restore_my_account() to authenticated;

-- A deleted account doesn't order. Only the customer's own writes: the farm
-- can still record something for them if it chooses to.
create or replace function public.refuse_deleted_account()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.customer_id = auth.uid()
     and (tg_op = 'INSERT' or new.cancelled_at is null)
     and exists (select 1 from public.profiles where id = new.customer_id and deleted_at is not null) then
    raise exception 'This account was deleted. Restore it to order again.';
  end if;
  return new;
end;
$$;

revoke execute on function public.refuse_deleted_account() from public, anon, authenticated;

-- Orders: inserts only. (An order has no cancelled_at, and the customer can't
-- update orders at all.)
create or replace function public.refuse_deleted_account_orders()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.customer_id = auth.uid()
     and exists (select 1 from public.profiles where id = new.customer_id and deleted_at is not null) then
    raise exception 'This account was deleted. Restore it to order again.';
  end if;
  return new;
end;
$$;

revoke execute on function public.refuse_deleted_account_orders() from public, anon, authenticated;

create trigger trg_refuse_deleted_account
  before insert on public.orders
  for each row execute function public.refuse_deleted_account_orders();

-- Schedules: a new one, or bringing a stopped one back.
create trigger trg_refuse_deleted_account
  before insert or update on public.schedules
  for each row execute function public.refuse_deleted_account();
