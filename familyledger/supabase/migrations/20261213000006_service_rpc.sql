-- Service-only RPCs. The private schema is never exposed through the Data API; Edge Functions running with the
-- service role reach OAuth state, encrypted mailbox tokens and rate limits only through these wrappers.
-- EXECUTE is revoked from public/anon/authenticated so a signed-in app user cannot call them.

create or replace function public.svc_check_rate_limit(p_key text, p_max int, p_window_seconds int) returns boolean
language sql security definer set search_path = private as $$ select private.check_rate_limit(p_key, p_max, p_window_seconds) $$;

alter table private.oauth_states
  add column default_visibility public.visibility not null default 'private',
  add column retention text not null default 'keep_extracted' check (retention in ('keep_extracted','delete_on_disconnect'));

create or replace function public.svc_save_oauth_state(p_state_hash text, p_user uuid, p_household uuid, p_provider public.email_provider, p_verifier text, p_import_from date,
  p_visibility public.visibility default 'private', p_retention text default 'keep_extracted')
returns void language sql security definer set search_path = private as $$
  delete from private.oauth_states where expires_at < now();
  insert into private.oauth_states (state_hash, user_id, household_id, provider, code_verifier, import_from, default_visibility, retention)
  values (p_state_hash, p_user, p_household, p_provider, p_verifier, p_import_from, p_visibility, p_retention);
$$;

-- One-time use: the row is deleted as it is read, and expired states are never returned.
create or replace function public.svc_take_oauth_state(p_state_hash text)
returns table (user_id uuid, household_id uuid, provider public.email_provider, code_verifier text, import_from date, default_visibility public.visibility, retention text)
language sql security definer set search_path = private as $$
  delete from private.oauth_states s where s.state_hash = p_state_hash and s.expires_at > now()
  returning s.user_id, s.household_id, s.provider, s.code_verifier, s.import_from, s.default_visibility, s.retention;
$$;

create or replace function public.svc_get_connection_secret(p_connection uuid)
returns table (refresh_hex text, access_hex text, access_token_expires_at timestamptz, sync_cursor text)
language sql security definer set search_path = private as $$
  select encode(encrypted_refresh_token, 'hex'), encode(encrypted_access_token, 'hex'), access_token_expires_at, sync_cursor
  from private.email_connection_secrets where connection_id = p_connection;
$$;

-- Null arguments leave the stored value unchanged.
create or replace function public.svc_put_connection_secret(p_connection uuid, p_refresh_hex text, p_access_hex text, p_expires timestamptz, p_cursor text, p_clear_cursor boolean default false)
returns void language plpgsql security definer set search_path = private as $$
begin
  insert into private.email_connection_secrets (connection_id, encrypted_refresh_token, encrypted_access_token, access_token_expires_at, sync_cursor)
  values (p_connection, decode(coalesce(p_refresh_hex, ''), 'hex'), decode(p_access_hex, 'hex'), p_expires, p_cursor)
  on conflict (connection_id) do update set
    encrypted_refresh_token = coalesce(decode(p_refresh_hex, 'hex'), email_connection_secrets.encrypted_refresh_token),
    encrypted_access_token = coalesce(decode(p_access_hex, 'hex'), email_connection_secrets.encrypted_access_token),
    access_token_expires_at = coalesce(p_expires, email_connection_secrets.access_token_expires_at),
    sync_cursor = case when p_clear_cursor then null else coalesce(p_cursor, email_connection_secrets.sync_cursor) end,
    updated_at = now();
end $$;

create or replace function public.svc_delete_connection_secret(p_connection uuid) returns void
language sql security definer set search_path = private as $$ delete from private.email_connection_secrets where connection_id = p_connection $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.svc_check_rate_limit(text,int,int)',
    'public.svc_save_oauth_state(text,uuid,uuid,public.email_provider,text,date,public.visibility,text)',
    'public.svc_take_oauth_state(text)',
    'public.svc_get_connection_secret(uuid)',
    'public.svc_put_connection_secret(uuid,text,text,timestamptz,text,boolean)',
    'public.svc_delete_connection_secret(uuid)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- One subscription row per detected recurring series (scheduled-jobs upserts on it).
create unique index subscriptions_recurring_uidx on public.subscriptions (recurring_expense_id);

-- Atomic insert used by the email importer (service role, no user session): the transaction, its allocations
-- and line items land in one statement so the deferred allocation-total constraint sees the complete split.
create or replace function public.svc_import_transaction(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare tid uuid; hid uuid := (p->>'household_id')::uuid; a jsonb; li jsonb; i int := 0;
begin
  insert into public.transactions (household_id, kind, status, amount_cents, txn_date, merchant_name, description, paid_by_member_id, created_by,
    visibility, payment_account_type, payment_last4, refund_of_id, primary_source, needs_review)
  values (hid, (p->>'kind')::txn_kind, (p->>'status')::txn_status, (p->>'amount_cents')::bigint, (p->>'txn_date')::date, p->>'merchant_name', p->>'description',
    (p->>'paid_by_member_id')::uuid, (p->>'created_by')::uuid, (p->>'visibility')::visibility, coalesce(p->>'payment_account_type', 'unknown')::payment_account_type,
    nullif(p->>'payment_last4', ''), nullif(p->>'refund_of_id', '')::uuid, coalesce(p->>'primary_source', 'email')::source_type, coalesce((p->>'needs_review')::boolean, false))
  returning id into tid;
  for a in select * from jsonb_array_elements(p->'allocations') loop
    insert into public.transaction_allocations (transaction_id, household_id, amount_cents, category_id, for_member_id)
    values (tid, hid, (a->>'amount_cents')::bigint, nullif(a->>'category_id', '')::uuid, nullif(a->>'for_member_id', '')::uuid);
  end loop;
  for li in select * from jsonb_array_elements(coalesce(p->'line_items', '[]')) loop
    insert into public.transaction_line_items (transaction_id, household_id, description, quantity, unit_price_cents, amount_cents, discount_cents, category_id, sort_order)
    values (tid, hid, li->>'description', coalesce((li->>'quantity')::numeric, 1), (li->>'unit_price_cents')::bigint, (li->>'amount_cents')::bigint,
      coalesce((li->>'discount_cents')::bigint, 0), nullif(li->>'category_id', '')::uuid, i);
    i := i + 1;
  end loop;
  return tid;
end $$;
revoke all on function public.svc_import_transaction(jsonb) from public, anon, authenticated;
grant execute on function public.svc_import_transaction(jsonb) to service_role;
