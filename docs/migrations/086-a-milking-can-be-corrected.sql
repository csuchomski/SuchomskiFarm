-- 086 — a milking can be corrected, or taken back
--
-- STATUS: run 2026-12-11
--
-- A milking could be recorded and never changed. The row itself is
-- updatable under RLS, but changing its quantity or date there leaves the
-- stock behind: the day's batch is only ever added to by record_milkings, so
-- 1.5 corrected to 1.0 would keep selling half a gallon that was never in
-- the tank. Every past correction was done by hand in SQL.
--
-- herd.edit_milking changes any of a milking's own fields — which cow, how
-- much, which day, what time, the note — and moves the milk with it:
--
--   more milk     → added to the day's batch (a new one if that batch is gone)
--   less milk     → taken out of the day's batch
--   another day   → out of the old day's batch, into the new day's
--
-- It refuses only what the stock can't cover: milk already sold or reserved
-- isn't in the tank to take back out. The personal-use trigger on
-- production_records (075) then re-balances the jar remainder on each day
-- touched, as it does for a new milking.
--
-- herd.remove_milking takes one back: the milk comes out of the batch by the
-- same rule, and the row is soft-deleted (deleted_at), like every other
-- herd record, so it can be found again.
--
-- Which lactation a milking counts toward isn't a field: it follows from the
-- cow and the date, so changing either moves it.

-- Take milk back out of a day's batch. What's on hand includes the day's
-- personal-use set-aside: that's milk taken out of this same batch for the
-- jar remainder, and it goes back first if the batch alone is short. The
-- personal-use trigger sets the right remainder again afterwards.
create or replace function herd.take_milk_from_batch(p_batch_id bigint, p_quantity numeric, p_date date)
returns void
language plpgsql
security definer
set search_path to 'herd', 'public', 'pg_temp'
as $$
declare
  v_qty numeric;
  v_reserved numeric;
  v_product bigint;
  v_set_aside numeric;
  v_back numeric;
begin
  if p_quantity <= 0 then return; end if;
  select quantity, reserved, product_id into v_qty, v_reserved, v_product
    from public.inventory_batches where id = p_batch_id for update;
  if not found then
    raise exception 'The milk from % has all been sold, so there''s none left to take back.',
      to_char(p_date, 'Mon FMDD');
  end if;

  if v_qty - v_reserved < p_quantity then
    select coalesce(sum(quantity), 0) into v_set_aside from public.discards
     where product_id = v_product and batch_produced_date = p_date and auto_remainder;
    if v_qty - v_reserved + v_set_aside < p_quantity then
      raise exception 'Only % of the milk from % is still on hand; the rest is sold or reserved.',
        trim_scale(greatest(v_qty - v_reserved + v_set_aside, 0)), to_char(p_date, 'Mon FMDD');
    end if;
    v_back := p_quantity - (v_qty - v_reserved);
    update public.discards set quantity = round(quantity - v_back, 3)
     where product_id = v_product and batch_produced_date = p_date and auto_remainder;
    delete from public.discards
     where product_id = v_product and batch_produced_date = p_date and auto_remainder and quantity <= 0;
    update public.inventory_batches set quantity = round(quantity + v_back, 3) where id = p_batch_id;
  end if;

  update public.inventory_batches set quantity = round(quantity - p_quantity, 3) where id = p_batch_id;
  delete from public.inventory_batches where id = p_batch_id and quantity = 0 and reserved = 0;
end $$;

revoke all on function herd.take_milk_from_batch(bigint, numeric, date) from public, anon, authenticated;

-- The day's batch for a farm's product: the one that day's milkings point
-- at, if it still exists, else a new one. Same rule as record_milkings.
create or replace function herd.milk_batch_for_day(
  p_farm_id uuid, p_product_id bigint, p_business_id bigint, p_date date, p_except uuid
)
returns bigint
language plpgsql
security definer
set search_path to 'herd', 'public', 'pg_temp'
as $$
declare
  v_batch bigint;
begin
  select pr.batch_id into v_batch
    from herd.production_records pr
    join public.inventory_batches b on b.id = pr.batch_id
   where pr.farm_id = p_farm_id and pr.product_id = p_product_id
     and pr.produced_date = p_date and pr.deleted_at is null and pr.id <> p_except
   limit 1;
  if v_batch is null then
    insert into public.inventory_batches (business_id, product_id, produced_date, quantity, reserved)
    values (p_business_id, p_product_id, p_date, 0, 0)
    returning id into v_batch;
  end if;
  return v_batch;
end $$;

revoke all on function herd.milk_batch_for_day(uuid, bigint, bigint, date, uuid) from public, anon, authenticated;

create or replace function herd.edit_milking(
  p_id uuid,
  p_animal_id uuid,
  p_quantity numeric,
  p_produced_date date,
  p_milked_at timestamptz,
  p_note text
)
returns jsonb
language plpgsql
security definer
set search_path to 'herd', 'public', 'pg_temp'
as $$
declare
  r herd.production_records%rowtype;
  v_business bigint;
  v_batch bigint;
  v_out jsonb;
begin
  select * into r from herd.production_records where id = p_id and deleted_at is null for update;
  if not found or not can_write_farm(r.farm_id) then
    raise exception 'That milking isn''t one you can change.';
  end if;
  select business_id into v_business from herd.farms where id = r.farm_id;

  if p_quantity is null or p_quantity <= 0 then
    raise exception 'A milking needs a quantity above zero.';
  end if;
  if p_produced_date is null then
    raise exception 'A date is required.';
  end if;
  if p_produced_date > (now() at time zone 'America/Chicago')::date then
    raise exception 'Can''t record a milking in the future.';
  end if;
  if p_milked_at is not null then
    if p_milked_at > now() + interval '5 minutes' then
      raise exception 'Can''t record a milking in the future.';
    end if;
    if (p_milked_at at time zone 'America/Chicago')::date <> p_produced_date then
      raise exception 'The time has to be on %.', to_char(p_produced_date, 'Mon FMDD');
    end if;
  end if;
  if not exists (select 1 from herd.animals where id = p_animal_id and farm_id = r.farm_id) then
    raise exception 'That animal is not on this farm.';
  end if;

  p_quantity := round(p_quantity, 3);
  v_batch := r.batch_id;

  if p_produced_date <> r.produced_date then
    -- Out of the old day, into the new one.
    if r.batch_id is not null then
      perform take_milk_from_batch(r.batch_id, r.quantity, r.produced_date);
    end if;
    v_batch := milk_batch_for_day(r.farm_id, r.product_id, v_business, p_produced_date, r.id);
    update public.inventory_batches set quantity = round(quantity + p_quantity, 3) where id = v_batch;
  elsif p_quantity < r.quantity then
    if r.batch_id is not null then
      perform take_milk_from_batch(r.batch_id, r.quantity - p_quantity, r.produced_date);
    end if;
  elsif p_quantity > r.quantity then
    if r.batch_id is null or not exists (select 1 from public.inventory_batches where id = r.batch_id) then
      v_batch := milk_batch_for_day(r.farm_id, r.product_id, v_business, p_produced_date, r.id);
    end if;
    update public.inventory_batches set quantity = round(quantity + (p_quantity - r.quantity), 3) where id = v_batch;
  end if;

  update herd.production_records
     set animal_id = p_animal_id,
         quantity = p_quantity,
         produced_date = p_produced_date,
         milked_at = p_milked_at,
         note = coalesce(btrim(p_note), ''),
         batch_id = v_batch
   where id = p_id
  returning to_jsonb(production_records.*) - 'created_by' - 'updated_by' into v_out;

  return v_out;
end $$;

revoke all on function herd.edit_milking(uuid, uuid, numeric, date, timestamptz, text) from public, anon;
grant execute on function herd.edit_milking(uuid, uuid, numeric, date, timestamptz, text) to authenticated;

create or replace function herd.remove_milking(p_id uuid)
returns void
language plpgsql
security definer
set search_path to 'herd', 'public', 'pg_temp'
as $$
declare
  r herd.production_records%rowtype;
begin
  select * into r from herd.production_records where id = p_id and deleted_at is null for update;
  if not found or not can_write_farm(r.farm_id) then
    raise exception 'That milking isn''t one you can change.';
  end if;
  if r.batch_id is not null then
    perform take_milk_from_batch(r.batch_id, r.quantity, r.produced_date);
  end if;
  update herd.production_records set deleted_at = now() where id = p_id;
end $$;

revoke all on function herd.remove_milking(uuid) from public, anon;
grant execute on function herd.remove_milking(uuid) to authenticated;
