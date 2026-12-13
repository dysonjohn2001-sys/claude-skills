-- Atomic write RPCs (SECURITY INVOKER: RLS applies to every statement inside),
-- OAuth state storage, and push tokens.

create table private.oauth_states (
  state_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  provider public.email_provider not null,
  code_verifier text not null,
  import_from date not null,
  expires_at timestamptz not null default now() + interval '10 minutes'
);
grant all on private.oauth_states to service_role;

create table public.push_tokens (
  token text primary key check (token ~ '^(ExponentPushToken|ExpoPushToken)\[.+\]$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text check (platform in ('ios','android')),
  updated_at timestamptz not null default now()
);
alter table public.push_tokens enable row level security;
create policy push_tokens_self on public.push_tokens for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.push_tokens to authenticated;

create policy matches_insert on public.transaction_matches for insert
  with check (public.can_edit_transaction_id(transaction_id) and public.can_edit_transaction_id(candidate_transaction_id));

/*
  create_transaction(payload) — one call creates the transaction, its allocations, line items,
  tags and source evidence. payload:
  { household_id, kind, status, amount_cents, txn_date, merchant_name, description, notes,
    paid_by_member_id, visibility, payment_account_type, payment_last4, refund_of_id, source,
    needs_review, receipt_id,
    allocations: [{amount_cents, category_id, for_member_id, project_id, is_reimbursable, is_business, note}],
    line_items: [{description, quantity, unit_price_cents, amount_cents, discount_cents, category_id, for_member_id}],
    tag_ids: [uuid], source_ids: {order_number, invoice_number, receipt_number, attachment_sha256} }
*/
create or replace function public.create_transaction(payload jsonb) returns uuid
language plpgsql security invoker set search_path = public as $$
declare tid uuid; hid uuid := (payload->>'household_id')::uuid; a jsonb; li jsonb; i int := 0; total bigint;
begin
  if jsonb_typeof(payload->'allocations') is distinct from 'array' or jsonb_array_length(payload->'allocations') = 0 then
    payload := jsonb_set(payload, '{allocations}', jsonb_build_array(jsonb_build_object('amount_cents', payload->'amount_cents')));
  end if;
  select sum((x->>'amount_cents')::bigint) into total from jsonb_array_elements(payload->'allocations') x;
  if total <> (payload->>'amount_cents')::bigint then
    raise exception 'Split total % does not match amount %', total, payload->>'amount_cents' using errcode = '23514';
  end if;
  insert into public.transactions (household_id, kind, status, amount_cents, txn_date, merchant_name, description, notes, paid_by_member_id,
    created_by, visibility, payment_account_type, payment_last4, refund_of_id, primary_source, needs_review)
  values (hid, coalesce(payload->>'kind', 'purchase')::txn_kind, coalesce(payload->>'status', 'posted')::txn_status,
    (payload->>'amount_cents')::bigint, (payload->>'txn_date')::date, payload->>'merchant_name', payload->>'description', payload->>'notes',
    nullif(payload->>'paid_by_member_id', '')::uuid, auth.uid(), coalesce(payload->>'visibility', 'shared')::visibility,
    coalesce(payload->>'payment_account_type', 'unknown')::payment_account_type, nullif(payload->>'payment_last4', ''),
    nullif(payload->>'refund_of_id', '')::uuid, coalesce(payload->>'source', 'manual')::source_type, coalesce((payload->>'needs_review')::boolean, false))
  returning id into tid;
  for a in select * from jsonb_array_elements(payload->'allocations') loop
    insert into public.transaction_allocations (transaction_id, household_id, amount_cents, category_id, for_member_id, project_id, is_reimbursable, is_business, note)
    values (tid, hid, (a->>'amount_cents')::bigint, nullif(a->>'category_id', '')::uuid, nullif(a->>'for_member_id', '')::uuid,
      nullif(a->>'project_id', '')::uuid, coalesce((a->>'is_reimbursable')::boolean, false), coalesce((a->>'is_business')::boolean, false), a->>'note');
  end loop;
  for li in select * from jsonb_array_elements(coalesce(payload->'line_items', '[]')) loop
    insert into public.transaction_line_items (transaction_id, household_id, receipt_id, description, quantity, unit_price_cents, amount_cents, discount_cents, category_id, for_member_id, sort_order)
    values (tid, hid, nullif(payload->>'receipt_id', '')::uuid, li->>'description', coalesce((li->>'quantity')::numeric, 1), (li->>'unit_price_cents')::bigint,
      (li->>'amount_cents')::bigint, coalesce((li->>'discount_cents')::bigint, 0), nullif(li->>'category_id', '')::uuid, nullif(li->>'for_member_id', '')::uuid, i);
    i := i + 1;
  end loop;
  insert into public.transaction_tags (transaction_id, tag_id) select tid, value::uuid from jsonb_array_elements_text(coalesce(payload->'tag_ids', '[]'));
  insert into public.transaction_sources (transaction_id, household_id, source_type, receipt_id, amount_cents, source_date, merchant_name, order_number, invoice_number, receipt_number, attachment_sha256, payment_last4, linked_by)
  values (tid, hid, coalesce(payload->>'source', 'manual')::source_type, nullif(payload->>'receipt_id', '')::uuid, (payload->>'amount_cents')::bigint, (payload->>'txn_date')::date,
    payload->>'merchant_name', payload->'source_ids'->>'order_number', payload->'source_ids'->>'invoice_number', payload->'source_ids'->>'receipt_number',
    payload->'source_ids'->>'attachment_sha256', nullif(payload->>'payment_last4', ''), 'user');
  if payload ? 'receipt_id' then
    update public.receipts set transaction_id = tid, status = 'confirmed' where id = (payload->>'receipt_id')::uuid;
  end if;
  return tid;
end $$;

/* Replace a transaction's split atomically. */
create or replace function public.set_allocations(p_transaction uuid, p_allocations jsonb) returns void
language plpgsql security invoker set search_path = public as $$
declare hid uuid; a jsonb;
begin
  select household_id into hid from public.transactions where id = p_transaction;
  if hid is null or not public.can_edit_transaction_id(p_transaction) then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.transaction_allocations where transaction_id = p_transaction;
  for a in select * from jsonb_array_elements(p_allocations) loop
    insert into public.transaction_allocations (transaction_id, household_id, amount_cents, category_id, for_member_id, project_id, is_reimbursable, is_business, note)
    values (p_transaction, hid, (a->>'amount_cents')::bigint, nullif(a->>'category_id', '')::uuid, nullif(a->>'for_member_id', '')::uuid,
      nullif(a->>'project_id', '')::uuid, coalesce((a->>'is_reimbursable')::boolean, false), coalesce((a->>'is_business')::boolean, false), a->>'note');
  end loop;
  set constraints public.allocations_reconcile immediate;
end $$;

/* Merge duplicates into one canonical expense: sources move over, the duplicate is soft-deleted. */
create or replace function public.merge_transactions(p_keep uuid, p_duplicate uuid, p_reason text default 'Same purchase') returns void
language plpgsql security invoker set search_path = public as $$
begin
  if p_keep = p_duplicate then raise exception 'cannot merge a transaction into itself'; end if;
  if not (public.can_edit_transaction_id(p_keep) and public.can_edit_transaction_id(p_duplicate)) then raise exception 'not allowed' using errcode = '42501'; end if;
  if (select household_id from public.transactions where id = p_keep) <> (select household_id from public.transactions where id = p_duplicate) then
    raise exception 'household mismatch' using errcode = '42501';
  end if;
  update public.transaction_sources set transaction_id = p_keep, linked_by = 'user' where transaction_id = p_duplicate;
  update public.transactions set deleted_at = now(), needs_review = false, notes = concat_ws(E'\n', notes, 'Merged into ' || p_keep || ': ' || p_reason) where id = p_duplicate;
  update public.transactions set needs_review = false where id = p_keep;
  update public.transaction_matches set status = 'merged', resolved_by = auth.uid(), resolved_at = now()
    where (transaction_id, candidate_transaction_id) in ((p_keep, p_duplicate), (p_duplicate, p_keep));
  insert into public.transaction_matches (household_id, transaction_id, candidate_transaction_id, score, decision, reasons, status, resolved_by, resolved_at)
    select household_id, p_keep, p_duplicate, 1, 'review', array[p_reason], 'merged', auth.uid(), now() from public.transactions where id = p_keep
    and not exists (select 1 from public.transaction_matches where transaction_id = p_keep and candidate_transaction_id = p_duplicate);
  update public.review_queue set status = 'resolved', resolved_by = auth.uid(), resolved_at = now() where item_id in (p_keep, p_duplicate) and status = 'open';
end $$;

/* Undo a merge: restore the duplicate and move back the sources that originally belonged to it. */
create or replace function public.unmerge_transaction(p_keep uuid, p_duplicate uuid) returns void
language plpgsql security invoker set search_path = public as $$
begin
  if not public.can_edit_transaction_id(p_keep) then raise exception 'not allowed' using errcode = '42501'; end if;
  update public.transactions set deleted_at = null where id = p_duplicate;
  update public.transaction_sources s set transaction_id = p_duplicate
    where s.transaction_id = p_keep and s.id in (
      select (e->>'id')::uuid from public.audit_logs l, jsonb_array_elements(jsonb_build_array(l.before)) e
      where l.entity_type = 'transaction_sources' and (l.before->>'transaction_id')::uuid = p_duplicate);
  update public.transaction_matches set status = 'unmerged', resolved_by = auth.uid(), resolved_at = now()
    where transaction_id = p_keep and candidate_transaction_id = p_duplicate;
end $$;
-- Source moves are audited so unmerge can restore them exactly.
create trigger audit after update on public.transaction_sources for each row execute function public.audit_row();

create or replace function public.resolve_review(p_item uuid, p_status text default 'resolved') returns void
language plpgsql security invoker set search_path = public as $$
begin
  if p_status not in ('resolved','dismissed') then raise exception 'invalid status'; end if;
  update public.review_queue set status = p_status, resolved_by = auth.uid(), resolved_at = now() where id = p_item;
  update public.transactions set needs_review = false where id = (select item_id from public.review_queue where id = p_item) and needs_review;
end $$;

/* Apply a categorization correction to past transactions and save it as a rule. */
create or replace function public.recategorize_merchant(p_household uuid, p_merchant text, p_category uuid, p_apply_to_past boolean default true) returns int
language plpgsql security invoker set search_path = public as $$
declare n int := 0;
begin
  if not public.can_write_expenses(p_household) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.merchant_rules (household_id, match_type, field, pattern, category_id, created_by, priority)
  values (p_household, 'exact', 'merchant', lower(p_merchant), p_category, auth.uid(), 50);
  if p_apply_to_past then
    update public.transaction_allocations a set category_id = p_category
    from public.transactions t
    where a.transaction_id = t.id and t.household_id = p_household and lower(t.merchant_name) = lower(p_merchant)
      and (select count(*) from public.transaction_allocations x where x.transaction_id = t.id) = 1;
    get diagnostics n = row_count;
  end if;
  return n;
end $$;

grant execute on function public.create_transaction(jsonb), public.set_allocations(uuid, jsonb), public.merge_transactions(uuid, uuid, text),
  public.unmerge_transaction(uuid, uuid), public.resolve_review(uuid, text), public.recategorize_merchant(uuid, text, uuid, boolean) to authenticated;
