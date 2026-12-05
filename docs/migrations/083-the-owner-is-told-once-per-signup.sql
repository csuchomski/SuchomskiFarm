-- 083 — the owner is told once per sign-up
--
-- STATUS: run 2026-12-05
--
-- The request-store-access function emails the farm's owners when a customer
-- joins the queue. The shop can ask twice at the same moment (the waiting
-- screen is rebuilt while the page loads), and two requests that both saw
-- "no row yet" would both have sent. So the function now claims the email
-- first, atomically:
--
--   update store_access set owner_notified_at = now()
--    where business_id = … and customer_id = … and owner_notified_at is null
--
-- and only the request that gets the row back sends. A failed send clears it
-- again, so a later visit tries once more. Written only by the service role;
-- customers and owners can read it with the rest of the row, which says
-- nothing they don't know.

alter table public.store_access add column if not exists owner_notified_at timestamptz;

comment on column public.store_access.owner_notified_at is
  'When the farm''s owners were emailed that this customer is waiting (083). Null: not yet.';
