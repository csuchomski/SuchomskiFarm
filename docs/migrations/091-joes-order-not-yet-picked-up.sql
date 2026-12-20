-- 091 — Joe Suchomski's order put back to "not yet picked up"
--
-- STATUS: run 2026-12-20
--
-- Order 4791 (1 gallon of milk, reserved 16 December) was marked picked up
-- by the farm on 20 December at 10:35 am, paid $10 by Venmo. Joe hasn't
-- picked it up. It goes back to exactly where it stood before:
--
--   orders 4791            completed, $10 Venmo     → reserved, nothing paid
--   ledger_transactions    $10 Milk sales (bank)    → removed by
--                                                     post_order_to_books (084)
--   herd.revenue_entries   $10 credited to the cow  → soft-deleted
--   jar_ledger 14          +2 jars to Joe           → removed: one pickup line
--                                                     per order is allowed
--                                                     (jar_ledger_one_per_order),
--                                                     so leaving it would stop
--                                                     his real pickup counting
--   inventory              1 gallon out of Dec 6–7  → back, and held for him
--
-- Where the gallon came from: after 088's bottle-calf entry (2 gallons,
-- Dec 5–7) and Thomas's pickup on the 17th (1 gallon of Dec 6), what held
-- Joe's reservation was 0.5 of Dec 6 and 0.5 of Dec 7, both reserved. This
-- pickup took both and the batches were deleted, so they come back as new
-- batches, reserved: Dec 6 0.5/0.5 and Dec 7 0.5/0.5.
--
-- When Joe does pick up, collecting the order as usual posts the sale,
-- credits the cow and counts his jars again.

do $$
declare
  v_order public.orders%rowtype;
begin
  select * into v_order from public.orders where id = 4791 for update;
  if v_order.status <> 'completed' or v_order.customer_id <> '78f454f5-e888-495c-ad88-18e0b18a8fd8' then
    raise exception 'Order 4791 is not the completed pickup this was written for';
  end if;

  update public.orders
     set status = 'reserved',
         picked_up_date = null,
         amount_paid = null,
         payment_method = null,
         unit_price = null,
         total_cost = null,
         added_from = null,
         added_to = null
   where id = 4791;

  update herd.revenue_entries
     set deleted_at = now(), updated_at = now(), updated_by = 'c3bec7a2-9b0d-4ec6-8994-accd67660e1f'
   where id = '52e51975-df39-4621-ac24-bc40c7693bfd' and deleted_at is null;

  delete from public.jar_ledger where id = 14 and order_id = 4791 and kind = 'pickup';

  insert into public.inventory_batches (product_id, produced_date, quantity, reserved, business_id)
  values (1, '2026-12-06', 0.5, 0.5, 5),
         (1, '2026-12-07', 0.5, 0.5, 5);
end $$;
