-- Edit a transaction and its split in one statement (the allocation-total constraint is deferred to commit,
-- so header and split must change together).
create or replace function public.update_transaction(p_id uuid, payload jsonb) returns void
language plpgsql security invoker set search_path = public as $$
declare
  hid uuid;
  li jsonb;
  i int := 0;
begin
  if not public.can_edit_transaction_id(p_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select household_id into hid from public.transactions where id = p_id;
  update public.transactions set
    kind = coalesce(payload->>'kind', kind::text)::txn_kind,
    status = coalesce(payload->>'status', status::text)::txn_status,
    amount_cents = coalesce((payload->>'amount_cents')::bigint, amount_cents),
    txn_date = coalesce((payload->>'txn_date')::date, txn_date),
    merchant_name = case when payload ? 'merchant_name' then payload->>'merchant_name' else merchant_name end,
    description = case when payload ? 'description' then payload->>'description' else description end,
    notes = case when payload ? 'notes' then payload->>'notes' else notes end,
    paid_by_member_id = case when payload ? 'paid_by_member_id' then nullif(payload->>'paid_by_member_id', '')::uuid else paid_by_member_id end,
    visibility = coalesce(payload->>'visibility', visibility::text)::visibility,
    payment_account_type = coalesce(payload->>'payment_account_type', payment_account_type::text)::payment_account_type,
    payment_last4 = case when payload ? 'payment_last4' then nullif(payload->>'payment_last4', '') else payment_last4 end,
    needs_review = false
  where id = p_id;
  if payload ? 'allocations' then
    perform public.set_allocations(p_id, payload->'allocations');
  end if;
  -- Attach a reviewed receipt to an existing transaction (e.g. one imported from email) instead of
  -- creating a duplicate: itemize it, record the receipt as a source and confirm the receipt.
  if payload ? 'receipt_id' then
    if not exists (select 1 from public.receipts r where r.id = (payload->>'receipt_id')::uuid and r.household_id = hid) then
      raise exception 'receipt not found' using errcode = '42501';
    end if;
    if payload ? 'line_items' then
      delete from public.transaction_line_items where transaction_id = p_id;
      for li in select * from jsonb_array_elements(payload->'line_items') loop
        insert into public.transaction_line_items (transaction_id, household_id, receipt_id, description, quantity, unit_price_cents, amount_cents, discount_cents, category_id, for_member_id, sort_order)
        values (p_id, hid, (payload->>'receipt_id')::uuid, li->>'description', coalesce((li->>'quantity')::numeric, 1), (li->>'unit_price_cents')::bigint,
          (li->>'amount_cents')::bigint, coalesce((li->>'discount_cents')::bigint, 0), nullif(li->>'category_id', '')::uuid, nullif(li->>'for_member_id', '')::uuid, i);
        i := i + 1;
      end loop;
    end if;
    insert into public.transaction_sources (transaction_id, household_id, source_type, receipt_id, amount_cents, source_date, merchant_name, linked_by)
    select p_id, hid, 'receipt_scan', (payload->>'receipt_id')::uuid, t.amount_cents, t.txn_date, t.merchant_name, 'user' from public.transactions t where t.id = p_id;
    update public.receipts set transaction_id = p_id, status = 'confirmed' where id = (payload->>'receipt_id')::uuid;
  end if;
end $$;
grant execute on function public.update_transaction(uuid, jsonb) to authenticated;
