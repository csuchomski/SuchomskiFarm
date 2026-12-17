-- 089 — a way to pay can carry a link
--
-- STATUS: run 2026-12-17
--
-- A customer who says they paid by Venmo then has to go and find the farm
-- on Venmo. payment_methods gains pay_link: where to send the money, shown
-- to the customer when they pick that method at pickup. Optional, and only
-- an https address — it ends up as a link on the customer's screen, so
-- nothing else (javascript:, http:, a bare word) is let in.
--
-- Read access is unchanged: payment_methods is readable by anyone, which is
-- the point — what a farm takes, and where to pay it, is the sign on its own
-- gate. Only the farm's owner can write it (payment_methods_write).
--
-- Suchomski Family Farm (business 5) takes Venmo at
-- https://venmo.com/u/Chris-Suchomski.

alter table public.payment_methods
  add column if not exists pay_link text;

alter table public.payment_methods
  drop constraint if exists payment_methods_pay_link_https;
alter table public.payment_methods
  add constraint payment_methods_pay_link_https
  check (pay_link is null or (pay_link ~ '^https://[^[:space:]]+$' and length(pay_link) <= 300));

update public.payment_methods
   set pay_link = 'https://venmo.com/u/Chris-Suchomski'
 where business_id = 5 and code = 'Venmo';
