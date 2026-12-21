-- 096 — a batch can be corrected
--
-- STATUS: run 2026-12-21
--
-- Stock could be added and taken out, but a batch entered wrong — the
-- wrong day, 12 dozen instead of 2 — could only be taken out with a reason
-- that wasn't true. edit_inventory_batch(batch, date, quantity) puts it
-- right.
--
-- Owners only. Not below what's reserved from it: that's promised to an
-- order. And not a batch made from milkings: its quantity is the sum of
-- those milkings, each credited to a cow, so it's corrected on the Milking
-- page (herd.edit_milking), which moves the milk with the record.

create or replace function public.edit_inventory_batch(p_batch_id bigint, p_produced_date date, p_quantity numeric)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_batch inventory_batches%rowtype;
begin
  p_quantity := round(p_quantity, 3);
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'Invalid quantity — to remove it, take it out';
  end if;
  if p_produced_date is null then raise exception 'A date is required'; end if;
  if p_produced_date > current_date then raise exception 'The date can''t be in the future'; end if;

  select * into v_batch from inventory_batches where id = p_batch_id for update;
  if not found then raise exception 'Batch not found'; end if;
  if not public.is_business_owner(v_batch.business_id) then raise exception 'Not allowed'; end if;

  if exists (select 1 from herd.production_records where batch_id = p_batch_id and deleted_at is null) then
    raise exception 'This batch is made from milkings — change it on the Milking page';
  end if;

  if p_quantity < v_batch.reserved then
    raise exception 'Can''t go below the % reserved for orders', v_batch.reserved;
  end if;

  update inventory_batches
     set produced_date = p_produced_date, quantity = p_quantity
   where id = p_batch_id;
end $$;

revoke all on function public.edit_inventory_batch(bigint, date, numeric) from public, anon;
grant execute on function public.edit_inventory_batch(bigint, date, numeric) to authenticated;
