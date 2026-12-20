-- 093 — an order placed sends email
--
-- STATUS: run 2026-12-20
--
-- When a reservation is placed, the farm's owner gets an email about it and
-- the customer gets a confirmation (edge function notify-order). The shop
-- calls the function straight after reserve_product succeeds; a reservation
-- the owner places for a customer ("Reserve for someone") confirms to the
-- customer only.
--
-- Each email is claimed before it's sent — the stamp is set only if it was
-- still empty — so two calls for the same order can't both send, and a
-- failed send releases its claim. Written by the function with the service
-- role; nothing in the app writes them.

alter table public.orders
  add column if not exists owner_notified_at timestamptz,
  add column if not exists customer_notified_at timestamptz;

comment on column public.orders.owner_notified_at is
  'When the farm''s owner was emailed about this order being placed (093, notify-order). Null: not sent.';
comment on column public.orders.customer_notified_at is
  'When the customer was emailed a confirmation of this order (093, notify-order). Null: not sent.';
