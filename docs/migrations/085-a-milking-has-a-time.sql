-- 085 — a milking has a time
--
-- STATUS: run 2026-12-09
--
-- A milking was a day and nothing more, so catching up after a few days
-- couldn't say which was the morning and which the evening one, and the only
-- clock on the row was created_at: when it was typed in, not when the cow
-- was milked. Each record now carries milked_at, chosen on the Milkings page
-- (it starts at the current time, and can be set back to when it happened).
--
-- record_milkings takes it as p_milked_at, and holds two rules:
--   - not in the future (a few minutes' grace for a phone clock that runs
--     ahead);
--   - on the day being recorded, on the farm's clock (America/Chicago):
--     produced_date is what the store and the lactations count by, and a
--     time on another day would file the milk under one day and say another.
--
-- Records from before this have no time and keep none: there is nothing to
-- recover it from, and a guess would read as a record.

alter table herd.production_records add column if not exists milked_at timestamptz;

comment on column herd.production_records.milked_at is
  'When the cow was milked (085), as entered. Null on records from before 085. Its local date (America/Chicago) is produced_date.';

drop function if exists herd.record_milkings(uuid, bigint, date, jsonb, text);

create function herd.record_milkings(
  p_farm_id uuid,
  p_product_id bigint,
  p_produced_date date,
  p_entries jsonb,
  p_note text default '',
  p_milked_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'herd', 'public', 'pg_temp'
as $function$
declare
  v_business bigint;
  v_name     text;
  v_unit     text;
  v_added    numeric := 0;
  v_batch    bigint;
  v_qty      numeric;
  v_entry    jsonb;
  v_q        numeric;
  v_records  jsonb;
begin
  if p_farm_id is null or not can_write_farm(p_farm_id) then
    raise exception 'That is not a farm you can write to.';
  end if;

  select business_id into v_business from herd.farms where id = p_farm_id;
  select name, unit into v_name, v_unit
    from public.products where id = p_product_id and business_id = v_business;
  if v_name is null then
    raise exception 'That product is not this farm''s.';
  end if;

  if p_produced_date is null then
    raise exception 'A date is required.';
  end if;
  if p_milked_at is not null then
    if p_milked_at > now() + interval '5 minutes' then
      raise exception 'Can''t record a milking in the future.';
    end if;
    if (p_milked_at at time zone 'America/Chicago')::date <> p_produced_date then
      raise exception 'The time has to be on %.', to_char(p_produced_date, 'Mon FMDD');
    end if;
  end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) = 0 then
    raise exception 'Enter a quantity for at least one animal.';
  end if;

  for v_entry in select * from jsonb_array_elements(p_entries) loop
    v_q := (v_entry ->> 'quantity')::numeric;
    if v_q is null or v_q < 0 then
      raise exception 'A quantity can''t be negative.';
    end if;
    if not exists (
      select 1 from herd.animals where id = (v_entry ->> 'animal_id')::uuid and farm_id = p_farm_id
    ) then
      raise exception 'That animal is not on this farm.';
    end if;
    v_added := v_added + v_q;
  end loop;
  v_added := round(v_added, 3);

  -- The day's batch, found through the milkings that already point at it —
  -- never by searching batches for a matching date, which could pick one
  -- entered by hand.
  select pr.batch_id into v_batch
    from herd.production_records pr
   where pr.farm_id = p_farm_id and pr.product_id = p_product_id
     and pr.produced_date = p_produced_date
     and pr.batch_id is not null and pr.deleted_at is null
   limit 1;

  -- Added to, never recomputed: the batch may hold stock entered by hand.
  if v_batch is not null then
    update public.inventory_batches
       set quantity = round(quantity + v_added, 3)
     where id = v_batch and business_id = v_business
    returning quantity into v_qty;
    if not found then v_batch := null; end if;
  end if;

  if v_batch is null then
    insert into public.inventory_batches (business_id, product_id, produced_date, quantity, reserved)
    values (v_business, p_product_id, p_produced_date, v_added, 0)
    returning id, quantity into v_batch, v_qty;
  end if;

  with ins as (
    insert into herd.production_records
      (farm_id, animal_id, product_id, product_name, quantity, unit, produced_date, batch_id, note, milked_at)
    select p_farm_id, (e ->> 'animal_id')::uuid, p_product_id, v_name,
           (e ->> 'quantity')::numeric, coalesce(v_unit, ''), p_produced_date, v_batch,
           coalesce(p_note, ''), p_milked_at
      from jsonb_array_elements(p_entries) e
    returning id, animal_id, product_id, product_name, quantity, unit, produced_date, batch_id, note, milked_at
  )
  select coalesce(jsonb_agg(to_jsonb(ins)), '[]'::jsonb) into v_records from ins;

  return jsonb_build_object('batch_id', v_batch, 'batch_quantity', v_qty, 'records', v_records);
end;
$function$;

revoke all on function herd.record_milkings(uuid, bigint, date, jsonb, text, timestamptz) from public, anon;
grant execute on function herd.record_milkings(uuid, bigint, date, jsonb, text, timestamptz) to authenticated;
