-- 084 — a paid store order posts to the books
--
-- STATUS: not yet run (waiting on approval)
--
-- Collecting an order wrote the payment onto the order and credited the cow
-- (herd.revenue_entries), and never touched public.ledger_transactions. The
-- store and the books were two records of the same money that never met: a
-- $60 cash pickup on Dec 6 was nowhere in the books.
--
-- Now a trigger on orders keeps one ledger line per paid order:
--
--   completed and amount_paid > 0  → an income line exists, matching it
--   anything else (reserved, cancelled, unpaid, paid 0) → no line
--
-- so collecting posts it, changing the amount or the method moves it, and
-- undoing or cancelling takes it off. The line says where it came from
-- (ledger_transactions.order_id), and the books can't change its amount,
-- date or type, or delete it, while the order is there: the order is where
-- it's changed, or the two drift apart again. If the order itself is ever
-- deleted the money was still received, so the line stays and becomes an
-- ordinary entry (on delete set null).
--
-- Which account: payment_methods.ledger_account_id says, per method, where
-- that money goes ("Cash" → the Cash account, Venmo → the bank). With none
-- set: an account of the business named like the method, else the business's
-- only account, else its first by name.
--
-- Category: "Milk sales" for milk, otherwise the product's name ("Eggs").
-- Date: the day it was picked up, on the farm's clock (America/Chicago — the
-- businesses table has no time zone yet).

-- ── the link ────────────────────────────────────────────────────────────

alter table public.ledger_transactions
  add column if not exists order_id bigint unique references public.orders(id) on delete set null;

comment on column public.ledger_transactions.order_id is
  'The store order this income line was posted from (084). Kept in step by post_order_to_books; null for entries made in the books.';

alter table public.payment_methods
  add column if not exists ledger_account_id bigint references public.ledger_accounts(id) on delete set null;

comment on column public.payment_methods.ledger_account_id is
  'Which books account money paid this way goes into (084). Null: an account named like the method, else the business''s only or first account.';

-- ── where a payment lands ───────────────────────────────────────────────

create or replace function public.order_ledger_account(p_business_id bigint, p_method text)
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce(
    (select a.name from payment_methods m join ledger_accounts a on a.id = m.ledger_account_id
      where m.business_id = p_business_id and m.code = p_method),
    (select a.name from ledger_accounts a
      where a.business_id = p_business_id
        and lower(a.name) = lower(coalesce((select label from payment_methods
                                              where business_id = p_business_id and code = p_method), p_method))),
    (select a.name from ledger_accounts a where a.business_id = p_business_id order by a.name limit 1),
    coalesce(p_method, 'Store sales')
  )
$$;

revoke all on function public.order_ledger_account(bigint, text) from public, anon, authenticated;

-- ── keeping the line in step with the order ─────────────────────────────

create or replace function public.post_order_to_books()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_product products%rowtype;
  v_payer text;
  v_category text;
begin
  perform set_config('grazerbook.syncing_order', 'on', true);

  if new.status = 'completed' and coalesce(new.amount_paid, 0) > 0 and new.business_id is not null then
    select * into v_product from products where id = new.product_id;
    select coalesce(nullif(btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')), ''),
                    nullif(p.email, ''), 'Store customer')
      into v_payer from profiles p where p.id = new.customer_id;
    v_category := case
      when v_product.name ilike '%milk%' then 'Milk sales'
      else coalesce(nullif(btrim(v_product.name), ''), 'Farm store')
    end;

    insert into ledger_transactions (business_id, date, type, category, amount, note, payer, account, order_id)
    values (
      new.business_id,
      (coalesce(new.picked_up_date, now()) at time zone 'America/Chicago')::date,
      'income',
      v_category,
      round(new.amount_paid, 2),
      'Store order #' || new.id || ' · ' || trim_scale(new.quantity) || ' ' || coalesce(v_product.unit, '')
        || ' ' || coalesce(v_product.name, ''),
      coalesce(v_payer, 'Store customer'),
      order_ledger_account(new.business_id, new.payment_method),
      new.id
    )
    on conflict (order_id) do update set
      business_id = excluded.business_id,
      date = excluded.date,
      type = excluded.type,
      category = excluded.category,
      amount = excluded.amount,
      note = excluded.note,
      payer = excluded.payer,
      account = excluded.account;
  else
    delete from ledger_transactions where order_id = new.id;
  end if;

  perform set_config('grazerbook.syncing_order', '', true);
  return null;
end $$;

revoke all on function public.post_order_to_books() from public, anon, authenticated;

drop trigger if exists trg_post_order_to_books on public.orders;
create trigger trg_post_order_to_books
  after insert or update of status, amount_paid, payment_method, picked_up_date, quantity, customer_id, product_id
  on public.orders
  for each row execute function public.post_order_to_books();

-- ── the books leave it alone ────────────────────────────────────────────
--
-- Renaming or removing an account moves its entries (rename_ledger_account,
-- delete_ledger_account), and that has to keep working for these lines too,
-- so only what the order decides is held: amount, date, type, business, the
-- link itself, and the line's existence.

create or replace function public.guard_order_ledger_line()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if old.order_id is null
     or current_setting('grazerbook.syncing_order', true) = 'on'
     or not exists (select 1 from orders where id = old.order_id)
     or not exists (select 1 from businesses where id = old.business_id) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'DELETE'
     or new.amount is distinct from old.amount
     or new.date is distinct from old.date
     or new.type is distinct from old.type
     or new.business_id is distinct from old.business_id
     or new.order_id is distinct from old.order_id then
    raise exception 'This came from store order #%. Change it on the order and the books follow.', old.order_id;
  end if;
  return new;
end $$;

drop trigger if exists trg_guard_order_ledger_line on public.ledger_transactions;
create trigger trg_guard_order_ledger_line
  before update or delete on public.ledger_transactions
  for each row execute function public.guard_order_ledger_line();

-- ── a customer can't write a sale into the books ────────────────────────
--
-- The insert policy lets a customer add an order of their own, and nothing
-- stopped that order arriving already collected and paid — rehearsed: a
-- customer inserted "completed, $999 cash". Harmless-ish while it only sat
-- in their order list; with the trigger above it would be $999 of income in
-- the farm's books. The shop never inserts directly (reserve_product,
-- complete_pickup and complete_scheduled_pickup do, as their owner), so a
-- direct insert by someone who isn't the farm's owner can only be a plain
-- reservation. Invoker on purpose: inside those functions current_user is
-- their owner, not 'authenticated', and they pass.

create or replace function public.refuse_customer_written_sale()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if current_user in ('authenticated', 'anon')
     and not public.is_business_owner(new.business_id)
     and (new.status <> 'reserved'
          or new.picked_up_date is not null
          or new.cancelled_date is not null
          or new.amount_paid is not null
          or new.payment_method is not null) then
    raise exception 'An order starts as a reservation. The farm records the pickup.';
  end if;
  return new;
end $$;

drop trigger if exists trg_refuse_customer_written_sale on public.orders;
create trigger trg_refuse_customer_written_sale
  before insert on public.orders
  for each row execute function public.refuse_customer_written_sale();

-- ── Suchomski Family Farm: the Cash account, and where each method goes ──
--
-- Cash was already used as an account name in the books (the $20 on Jul 16)
-- without an account row, so the balance page listed it as "unlisted". It
-- gets a row, opening at zero. Venmo and Check go to the farm's bank.

insert into public.ledger_accounts (name, opening_balance, business_id)
select 'Cash', 0, 5
where not exists (select 1 from public.ledger_accounts where name = 'Cash');

update public.payment_methods m
   set ledger_account_id = a.id
  from public.ledger_accounts a
 where m.business_id = 5
   and a.name = case m.code when 'Cash' then 'Cash' else 'Landmark CU - Farm' end
   and a.business_id = 5;

-- ── what was already collected ──────────────────────────────────────────
--
-- Suchomski Family Farm only: one order, #4780, $60 cash on Dec 6. The two
-- demo farms' orders stay out of their books; their ledgers were seeded
-- separately and already carry store income, so posting them would count it
-- twice.

update public.orders set payment_method = payment_method
 where business_id = 5 and status = 'completed' and coalesce(amount_paid, 0) > 0;
