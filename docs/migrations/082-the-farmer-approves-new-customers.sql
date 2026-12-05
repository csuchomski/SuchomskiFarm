-- 082 — the farmer approves new customers
--
-- STATUS: run 2026-12-05 (rehearsed first in a rolled-back transaction as a
-- customer, two farms' owners and anon; one customer carried over, at farm 5)
--
-- Asked for: "I need to approve any new account before they can get into the
-- farm store."
--
-- Approval is per farm: a customer account is one person across every farm
-- with a store, and each farm decides for itself who shops there.
--
--   store_access   one row per customer per farm: pending, approved or
--                  declined, with who decided and when
--
-- How a customer gets a row: the first time they sign in to a farm's store
-- the shop calls request_store_access, which puts them in the farm's queue
-- (pending) and raises an alert, access_requested. The farm's owner then
-- approves or declines with decide_store_access. Nobody writes the table
-- directly.
--
-- What approval guards, in the database and not only on screen: a
-- customer's own reservations and weekly pickups (triggers below). Until a
-- farm approves them they can't order from it, whatever page they use. What
-- the farm records on someone's behalf is unaffected. The farm's own people
-- (business_members) never need approving.
--
-- Pending and declined customers count as the farm's customers
-- (customer_ids_of, current_user_customer_ids), so the owner can see who is
-- asking. delete_customer clears this farm's row and counts another farm's
-- as "known elsewhere"; delete_my_account tells every farm the customer
-- asked to shop at.
--
-- Nobody already shopping is locked out: every customer with a login who
-- has ordered, had a weekly pickup, or been added at a farm is approved
-- there now.

create table public.store_access (
  business_id  bigint      not null references public.businesses(id) on delete cascade,
  customer_id  uuid        not null references public.profiles(id) on delete cascade,
  status       text        not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  requested_at timestamptz not null default now(),
  decided_at   timestamptz,
  decided_by   uuid,
  primary key (business_id, customer_id)
);

alter table public.store_access enable row level security;

create policy store_access_read on public.store_access
  for select to authenticated
  using (customer_id = auth.uid() or public.is_business_owner(business_id));

revoke all on public.store_access from anon;
revoke insert, update, delete, truncate on public.store_access from authenticated;
grant select on public.store_access to authenticated;

-- Carried over: nobody already shopping has to ask.
insert into public.store_access (business_id, customer_id, status, requested_at, decided_at)
select distinct x.business_id, x.customer_id, 'approved', now(), now()
  from (
    select business_id, customer_id from public.orders where business_id is not null and customer_id is not null
    union select business_id, customer_id from public.schedules where business_id is not null and customer_id is not null
    union select business_id, customer_id from public.business_customers
  ) x
  join public.profiles p on p.id = x.customer_id and p.has_login
 where not exists (select 1 from public.business_members m where m.business_id = x.business_id and m.user_id = x.customer_id);

-- May this customer order from this farm? Internal: the triggers and
-- functions below have already decided the caller may ask.
create or replace function public.store_access_ok(p_business_id bigint, p_customer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.business_members where business_id = p_business_id and user_id = p_customer_id)
      or exists (select 1 from public.store_access
                  where business_id = p_business_id and customer_id = p_customer_id and status = 'approved');
$$;

revoke execute on function public.store_access_ok(bigint, uuid) from public, anon, authenticated;

-- The alert.
alter table public.store_events drop constraint store_events_kind_check;
alter table public.store_events add constraint store_events_kind_check
  check (kind in ('reserved', 'scheduled', 'picked_up', 'account_deleted', 'access_requested'));

-- The customer, on first signing in to a farm's store: join its queue.
-- Returns where they stand: member, pending, approved or declined.
create or replace function public.request_store_access(p_business_id bigint)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_me     uuid := auth.uid();
  v_status text;
begin
  if v_me is null then
    raise exception 'Sign in first.';
  end if;
  if p_business_id is null or not public.business_has_module(p_business_id, 'store') then
    raise exception 'That farm has no store.';
  end if;
  if exists (select 1 from public.business_members where business_id = p_business_id and user_id = v_me) then
    return 'member';
  end if;
  if not exists (select 1 from public.profiles where id = v_me) then
    raise exception 'Your account isn''t set up yet. Add your name on the Account tab first.';
  end if;

  insert into public.store_access (business_id, customer_id)
  values (p_business_id, v_me)
  on conflict do nothing;

  if found then
    insert into public.store_events (business_id, kind, customer_id)
    values (p_business_id, 'access_requested', v_me);
  end if;

  select status into v_status from public.store_access where business_id = p_business_id and customer_id = v_me;
  return v_status;
end;
$$;

revoke execute on function public.request_store_access(bigint) from public, anon;
grant  execute on function public.request_store_access(bigint) to authenticated;

-- The farm's owner: approve or decline. Also for someone who hasn't asked
-- yet, so a customer the farm already knows can be let in ahead of time.
create or replace function public.decide_store_access(p_business_id bigint, p_customer_id uuid, p_status text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_business_id is null or not public.is_business_owner(p_business_id) then
    raise exception 'Only the farm''s owner can approve customers.';
  end if;
  if p_status is null or p_status not in ('approved', 'declined') then
    raise exception 'Approve or decline?';
  end if;
  if not exists (select 1 from public.store_access where business_id = p_business_id and customer_id = p_customer_id)
     and not exists (select 1 from public.customer_ids_of(p_business_id) c where c = p_customer_id) then
    raise exception 'That is not one of this farm''s customers.';
  end if;

  insert into public.store_access (business_id, customer_id, status, decided_at, decided_by)
  values (p_business_id, p_customer_id, p_status, now(), auth.uid())
  on conflict (business_id, customer_id)
  do update set status = excluded.status, decided_at = excluded.decided_at, decided_by = excluded.decided_by;
  return p_status;
end;
$$;

revoke execute on function public.decide_store_access(bigint, uuid, text) from public, anon;
grant  execute on function public.decide_store_access(bigint, uuid, text) to authenticated;

-- No orders or weekly pickups of their own until approved.
create or replace function public.refuse_unapproved_order()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_business bigint := new.business_id;
begin
  if new.customer_id is distinct from auth.uid() then
    return new;
  end if;
  if v_business is null then
    select business_id into v_business from public.products where id = new.product_id;
  end if;
  if v_business is not null and not public.store_access_ok(v_business, new.customer_id) then
    raise exception 'The farm hasn''t approved your account yet.';
  end if;
  return new;
end;
$$;

revoke execute on function public.refuse_unapproved_order() from public, anon, authenticated;

create or replace function public.refuse_unapproved_schedule()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.customer_id is distinct from auth.uid() or new.cancelled_at is not null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.cancelled_at is null then
    -- Already running when approved; collecting and editing it carry on.
    return new;
  end if;
  if new.business_id is not null and not public.store_access_ok(new.business_id, new.customer_id) then
    raise exception 'The farm hasn''t approved your account yet.';
  end if;
  return new;
end;
$$;

revoke execute on function public.refuse_unapproved_schedule() from public, anon, authenticated;

create trigger trg_refuse_unapproved
  before insert on public.orders
  for each row execute function public.refuse_unapproved_order();

create trigger trg_refuse_unapproved
  before insert or update on public.schedules
  for each row execute function public.refuse_unapproved_schedule();

-- Someone asking is someone the farm can see.
create or replace function public.customer_ids_of(p_business_id bigint)
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.customer_id
    from public.business_customers c
   where c.business_id = p_business_id
     and public.is_business_owner(p_business_id)
  union
  select o.customer_id
    from public.orders o
   where o.business_id = p_business_id
     and o.customer_id is not null
     and public.is_business_owner(p_business_id)
  union
  select s.customer_id
    from public.schedules s
   where s.business_id = p_business_id
     and s.customer_id is not null
     and public.is_business_owner(p_business_id)
  union
  select a.customer_id
    from public.store_access a
   where a.business_id = p_business_id
     and public.is_business_owner(p_business_id);
$$;

create or replace function public.current_user_customer_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select c.customer_id
    from public.business_customers c
   where c.business_id in (select public.current_user_owned_business_ids())
  union
  select o.customer_id
    from public.orders o
   where o.business_id in (select public.current_user_owned_business_ids())
     and o.customer_id is not null
  union
  select s.customer_id
    from public.schedules s
   where s.business_id in (select public.current_user_owned_business_ids())
     and s.customer_id is not null
  union
  select a.customer_id
    from public.store_access a
   where a.business_id in (select public.current_user_owned_business_ids());
$$;

-- Deleting clears this farm's approval too; another farm's counts as known
-- elsewhere.
create or replace function public.delete_customer(p_id uuid, p_business_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_orders integer; v_who text; v_elsewhere boolean;
begin
  if p_business_id is null
     or not public.is_business_owner(p_business_id) then
    raise exception 'That is not your business';
  end if;
  if p_id = auth.uid() then
    raise exception 'You cannot delete your own account from here';
  end if;
  if p_id not in (select public.customer_ids_of(p_business_id)) then
    raise exception 'That is not one of your customers';
  end if;

  select coalesce(
           nullif(btrim(first_name || ' ' || last_name), ''),
           nullif(btrim(email), ''),
           'That customer')
    into v_who
    from profiles where id = p_id;
  if v_who is null then raise exception 'No such customer'; end if;

  select count(*) into v_orders
    from orders where customer_id = p_id and business_id = p_business_id;
  if v_orders > 0 then
    raise exception '% has % order(s) on file — archive them instead, so the books keep their history',
      v_who, v_orders;
  end if;

  delete from public.business_customers
   where business_id = p_business_id and customer_id = p_id;
  delete from public.store_access
   where business_id = p_business_id and customer_id = p_id;

  select exists (
    select 1 from public.business_customers where customer_id = p_id
    union all
    select 1 from orders where customer_id = p_id
    union all
    select 1 from schedules where customer_id = p_id
    union all
    select 1 from public.business_members where user_id = p_id
    union all
    select 1 from public.store_access where customer_id = p_id
  ) into v_elsewhere;

  -- Known to somebody else, or one of a farm's own people: they keep their
  -- profile, and their login.
  if v_elsewhere then return; end if;

  delete from profiles where id = p_id;
end $$;

-- A customer deleting their account tells every farm they asked to shop at.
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
      union select business_id from public.store_access where customer_id = v_me
    ) farms
   where b is not null;

  update public.profiles set deleted_at = now() where id = v_me;
end;
$$;
