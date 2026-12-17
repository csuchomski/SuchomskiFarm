-- 090 — Tim Suchomski's pickup, reversed
--
-- STATUS: run 2026-12-17
--
-- Order 4788: Tim reserved 1.14 gallons of milk on 16 December at 4:31 pm,
-- nine minutes after signing up, and marked 1 gallon picked up at 4:34 pm,
-- paid $10 cash. The farm says it never happened — no milk left, no money
-- changed hands, no jars went out — and Tim keeps his account.
--
-- What the pickup did, and how each is put back:
--
--   orders 4788            completed, $10 Cash      → cancelled, nothing paid
--   ledger_transactions    $10 Milk sales (Cash)    → removed by
--                                                     post_order_to_books when
--                                                     the order stops being a
--                                                     completed, paid sale (084)
--   herd.revenue_entries   $10 credited to the cow  → soft-deleted (deleted_at)
--   jar_ledger 9           +2 jars to Tim           → a -2 correction beside it,
--                                                     so his count is 0 and the
--                                                     ledger keeps its history
--   inventory              1 gallon out of Dec 5–6  → put back where it came
--                                                     from: 0.86 Dec 5, 0.14 Dec 6
--
-- Where the gallon came from, worked out from the records: Dec 5 and Dec 6
-- each put 2.5 gallons on the shelf (2.9 milked less 0.4 left short of a
-- jar). Order 4786 (6 gal, Dec 3–5) took 1.5 of Dec 5, leaving 1.0. Tim
-- reserved 1.14: 1.0 of Dec 5 and 0.14 of Dec 6. Picking up 1.0 released
-- 0.14 of Dec 5 first, then took 0.86 of Dec 5 and 0.14 of Dec 6. Andrew's
-- order 4789 later took the last 0.14 of Dec 5 and 0.86 of Dec 6, leaving
-- the 1.5 that batch 3449 holds now — which checks out.
--
-- The Dec 5 batch was emptied and deleted, so it comes back as a new batch.
-- Store events 44 and 45 (Tim reserved, Tim picked up) are left: they are
-- the record of what he pressed.

do $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = 4788 for update;
  if v_order.status <> 'completed' or v_order.customer_id <> 'a3af0a36-6b7d-4ebd-997b-e5cbd62d3a03' then
    raise exception 'Order 4788 is not the completed pickup this was written for';
  end if;

  update public.orders
     set status = 'cancelled',
         cancelled_date = now(),
         picked_up_date = null,
         amount_paid = null,
         payment_method = null,
         added_from = null,
         added_to = null
   where id = 4788;

  update herd.revenue_entries
     set deleted_at = now(), updated_at = now(), updated_by = 'c3bec7a2-9b0d-4ec6-8994-accd67660e1f'
   where id = '24608bc4-fe52-41eb-9855-5d2339ed9850' and deleted_at is null;

  insert into public.jar_ledger (business_id, customer_id, change, kind, order_id, entered_by)
  values (5, 'a3af0a36-6b7d-4ebd-997b-e5cbd62d3a03', -2, 'correction', null, 'c3bec7a2-9b0d-4ec6-8994-accd67660e1f');

  insert into public.inventory_batches (product_id, produced_date, quantity, reserved, business_id)
  values (1, '2026-12-05', 0.86, 0, 5);

  update public.inventory_batches set quantity = quantity + 0.14 where id = 3449 and produced_date = '2026-12-06';
  if not found then raise exception 'The Dec 6 batch (3449) is gone'; end if;
end $$;
