-- 087 — a reservation can be collected as the weekly pickup
--
-- STATUS: run 2026-12-13
--
-- Chris Zignego has a weekly order (schedule 257: 6 gallons every Sunday,
-- his own jars). On Saturday he also reserved 6 gallons in the shop as a
-- one-off (order 4786), and on Sunday that one-off was marked collected on
-- Orders. Nothing tied the two together, so:
--
--   - the one-off had no schedule, so record_jars_out counted 12 of the
--     farm's jars going home with him (6 gallons in half-gallon jars) — the
--     own-jars setting lives on the weekly order and was never consulted;
--   - the weekly order's 13 December pickup stayed open, still holding 6
--     gallons back from the shop for a pickup that had already happened.
--
-- public.collect_as_weekly does what that pickup should have done, in one
-- step: it ties the reservation to the weekly order before handing it over
-- (so own jars applies, and the sale is the week's), collects it through
-- complete_pickup as usual, and marks that week of the weekly order picked
-- up. The week is the one nearest today, not yet collected or skipped,
-- within six days either side — the reservation for this Sunday, made on
-- Saturday or picked up on Monday. Owners only, the way they record pickups.
--
-- And Chris's records are put as they would have been: order 4786 belongs
-- to the weekly order, 13 December is its week, and the jar line that
-- counted 12 of the farm's jars going out is removed — none did.

create or replace function public.collect_as_weekly(
  p_order_id bigint,
  p_schedule_id bigint,
  p_final_quantity numeric default null,
  p_payment_method text default null,
  p_amount_paid numeric default null
)
returns date
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  o orders%rowtype;
  s schedules%rowtype;
  v_today date := (now() at time zone 'America/Chicago')::date;
  v_target int;
  v_week date;
  d date;
begin
  select * into o from orders where id = p_order_id for update;
  if not found or not public.is_business_owner(o.business_id) then
    raise exception 'Only the farm can record a pickup as the weekly one.';
  end if;
  if o.status <> 'reserved' then
    raise exception 'That order has already been collected or cancelled.';
  end if;
  select * into s from schedules where id = p_schedule_id for update;
  if not found or s.business_id is distinct from o.business_id
     or s.customer_id <> o.customer_id or s.product_id <> o.product_id then
    raise exception 'That weekly order isn''t this customer''s, for this product.';
  end if;
  if s.cancelled_at is not null then
    raise exception 'That weekly order was stopped.';
  end if;

  -- The week this pickup is: the nearest occurrence to today that isn't
  -- already collected or skipped, earlier on a tie.
  v_target := array_position(array['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'], s.day) - 1;
  for d in select g::date from generate_series(v_today - 6, v_today + 6, interval '1 day') g
             order by abs(g::date - v_today), g loop
    if extract(dow from d)::int = v_target
       and (s.start_date is null or d >= s.start_date)
       and not coalesce(s.skipped_dates, '[]'::jsonb) ? to_char(d, 'YYYY-MM-DD')
       and not coalesce(s.fulfilled_dates, '[]'::jsonb) ? to_char(d, 'YYYY-MM-DD') then
      v_week := d;
      exit;
    end if;
  end loop;
  if v_week is null then
    raise exception 'No week of that weekly order is due this week.';
  end if;

  -- Tied first, so the jar count at hand-over sees the weekly order.
  update orders set schedule_id = p_schedule_id where id = p_order_id;
  perform public.complete_pickup(p_order_id, p_final_quantity, p_payment_method, p_amount_paid);
  update schedules
     set fulfilled_dates = coalesce(fulfilled_dates, '[]'::jsonb) || to_jsonb(to_char(v_week, 'YYYY-MM-DD'))
   where id = p_schedule_id;
  return v_week;
end $$;

revoke all on function public.collect_as_weekly(bigint, bigint, numeric, text, numeric) from public, anon;
grant execute on function public.collect_as_weekly(bigint, bigint, numeric, text, numeric) to authenticated;

-- ── Chris Zignego's 13 December pickup ──────────────────────────────────

update public.orders set schedule_id = 257
 where id = 4786 and schedule_id is null and customer_id = 'be46ce1f-c6c7-4461-8481-d5fea9cfda70';

update public.schedules
   set fulfilled_dates = coalesce(fulfilled_dates, '[]'::jsonb) || '["2026-12-13"]'::jsonb
 where id = 257 and not coalesce(fulfilled_dates, '[]'::jsonb) ? '2026-12-13';

delete from public.jar_ledger
 where id = 7 and order_id = 4786 and kind = 'pickup' and change = 12;
