-- 088 — milk taken out of stock for the bottle calf or the house
--
-- STATUS: run 2026-12-16
--
-- discard_inventory only took two reasons, 'Fed to Pigs' and 'Poured out'.
-- Milk fed to the bottle calf or kept for the house came off the shelf the
-- same way, but had to be recorded as one of those. Two reasons are added:
-- 'Fed to bottle calf' and 'Kept for the house'. Nothing else changes —
-- unreserved stock only, oldest batch first, owners only.
--
-- The automatic 'Personal use' rows (the part of a day's milk that doesn't
-- fill a jar, see 086) are untouched: they are written by
-- herd.rebalance_personal_use and found by auto_remainder, not by reason.

create or replace function public.discard_inventory(
  p_product_id bigint,
  p_quantity numeric,
  p_reason text,
  p_batch_id bigint default null
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_remaining numeric; v_batch record; v_take numeric; v_name text;
        v_added_from date; v_added_to date; v_business bigint;
begin
  if not public.is_business_owner((select business_id from public.products where id = p_product_id)) then raise exception 'Only the farm''s owner can take stock out'; end if;
  if p_reason not in ('Fed to bottle calf', 'Kept for the house', 'Fed to Pigs', 'Poured out') then raise exception 'A valid reason is required'; end if;
  p_quantity := round(p_quantity, 3);
  if p_quantity is null or p_quantity <= 0 then raise exception 'Invalid quantity'; end if;

  if p_batch_id is not null then
    select * into v_batch from inventory_batches where id = p_batch_id and inventory_batches.product_id = p_product_id for update;
    if not found then raise exception 'Batch not found'; end if;
    if p_quantity > v_batch.quantity - v_batch.reserved then raise exception 'Not enough unreserved inventory in that batch'; end if;
    update inventory_batches set quantity = quantity - p_quantity where id = p_batch_id;
    v_added_from := v_batch.produced_date; v_added_to := v_batch.produced_date;
  else
    v_remaining := p_quantity;
    for v_batch in
      select * from inventory_batches where inventory_batches.product_id = p_product_id and quantity > reserved
      order by produced_date for update
    loop
      exit when v_remaining <= 0;
      v_take := least(v_batch.quantity - v_batch.reserved, v_remaining);
      if v_take > 0 then
        v_added_from := least(coalesce(v_added_from, v_batch.produced_date), v_batch.produced_date);
        v_added_to   := greatest(coalesce(v_added_to, v_batch.produced_date), v_batch.produced_date);
      end if;
      update inventory_batches set quantity = quantity - v_take where id = v_batch.id;
      v_remaining := v_remaining - v_take;
    end loop;
    if v_remaining > 0 then raise exception 'Not enough unreserved inventory'; end if;
  end if;

  delete from inventory_batches where inventory_batches.product_id = p_product_id and quantity = 0;

  select name, business_id into v_name, v_business from products where id = p_product_id;

  insert into discards (product_id, product_name, quantity, reason, batch_produced_date, added_from, added_to, business_id)
  values (p_product_id, v_name, p_quantity, p_reason, v_added_from, v_added_from, v_added_to, v_business);
end $function$;
