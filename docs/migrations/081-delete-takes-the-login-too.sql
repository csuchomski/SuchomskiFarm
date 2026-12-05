-- 081 — the farm's Delete takes the login too
--
-- STATUS: run 2026-12-05 (rehearsed first in a rolled-back transaction: the
-- old delete_customer removed a farm helper's profile, the new one keeps it;
-- login_still_referenced answers the service role and refuses everyone else)
--
-- Asked for: "Make Delete remove the login too." Deleting a customer with
-- no orders removed their profile and left their login, so the address could
-- never sign up again (a second signup is treated as a repeat and sends
-- nothing). The delete-customer Edge Function now removes the login after
-- delete_customer succeeds. Two things it needs from the database:
--
-- 1. login_still_referenced(user) — the first table whose rows still point
--    at a login in a way that would stop it being deleted (a foreign key to
--    auth.users that neither cascades nor nulls), or null. The function asks
--    before deleting anything, so a customer whose name is on farm records —
--    the created_by of a sale written when they confirmed a pickup — is
--    refused whole, rather than losing their profile and keeping a login
--    nobody can remove. This is what "Database error deleting user" in the
--    Supabase dashboard was. Service role only: it reads every table.
--
-- 2. delete_customer keeps the profile of anyone who belongs to a farm. It
--    counted orders, schedules and other farms' customer lists as "known
--    elsewhere", but not membership, so a farm member who had been added as
--    a customer would have lost their profile. Their login is their farm's
--    too; neither should go.

create or replace function public.login_still_referenced(p_user uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  n bigint;
begin
  for r in
    select c.conrelid::regclass::text as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
     where c.contype = 'f'
       and c.confrelid = 'auth.users'::regclass
       and c.confdeltype not in ('c', 'n')
       and c.conrelid::regclass::text not like 'auth.%'
  loop
    execute format('select count(*) from %s where %I = $1', r.tbl, r.col) into n using p_user;
    if n > 0 then
      return r.tbl;
    end if;
  end loop;
  return null;
end;
$$;

revoke execute on function public.login_still_referenced(uuid) from public, anon, authenticated;
grant  execute on function public.login_still_referenced(uuid) to service_role;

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

  select exists (
    select 1 from public.business_customers where customer_id = p_id
    union all
    select 1 from orders where customer_id = p_id
    union all
    select 1 from schedules where customer_id = p_id
    union all
    select 1 from public.business_members where user_id = p_id
  ) into v_elsewhere;

  -- Known to somebody else, or one of a farm's own people: they keep their
  -- profile, and their login.
  if v_elsewhere then return; end if;

  delete from profiles where id = p_id;
end $$;
