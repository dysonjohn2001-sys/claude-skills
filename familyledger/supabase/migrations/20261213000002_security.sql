-- Authorization helpers, integrity triggers, Row Level Security, household RPCs.

-- ---------- helpers (security definer so they can read membership without recursion) ----------
create or replace function public.my_member_id(hid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.household_members
  where household_id = hid and user_id = auth.uid() and status = 'active'
$$;

create or replace function public.household_role(hid uuid) returns public.member_role
language sql stable security definer set search_path = public as $$
  select role from public.household_members
  where household_id = hid and user_id = auth.uid() and status = 'active'
$$;

create or replace function public.is_household_member(hid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.household_members
    where household_id = hid and user_id = auth.uid() and status = 'active')
$$;

create or replace function public.can_manage_household(hid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.household_role(hid) in ('owner','admin'), false)
$$;

create or replace function public.can_write_expenses(hid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.household_role(hid) in ('owner','admin','adult'), false)
$$;

-- A private transaction is visible only to the member who paid/created it.
create or replace function public.can_see_transaction(t public.transactions) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_household_member(t.household_id)
    and (t.visibility = 'shared'
         or t.created_by = auth.uid()
         or t.paid_by_member_id = public.my_member_id(t.household_id))
$$;

create or replace function public.can_see_transaction_id(tid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select public.can_see_transaction(t) from public.transactions t where t.id = tid), false)
$$;

create or replace function public.can_edit_transaction_id(tid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select public.can_write_expenses(t.household_id) and public.can_see_transaction(t)
      and (t.visibility = 'private' and (t.created_by = auth.uid() or t.paid_by_member_id = public.my_member_id(t.household_id))
           or t.visibility = 'shared' and (public.can_manage_household(t.household_id) or t.created_by = auth.uid()
                                          or t.paid_by_member_id = public.my_member_id(t.household_id)))
    from public.transactions t where t.id = tid), false)
$$;

-- ---------- integrity triggers ----------
create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger t_touch before update on public.transactions for each row execute function public.touch_updated_at();
create trigger t_touch before update on public.households for each row execute function public.touch_updated_at();
create trigger t_touch before update on public.receipts for each row execute function public.touch_updated_at();

-- Allocations must sum exactly to the transaction amount (checked at commit, so a client can
-- replace a split inside one transaction). Zero allocations is allowed only for non-expense kinds.
create or replace function public.check_allocation_total() returns trigger
language plpgsql security definer set search_path = public as $$
declare tid uuid; total bigint; amt bigint; n int; k public.txn_kind; del timestamptz;
begin
  if tg_table_name = 'transactions' then
    tid := coalesce(new.id, old.id);
  elsif tg_op = 'DELETE' then
    tid := old.transaction_id;
  else
    tid := new.transaction_id;
  end if;
  select amount_cents, kind, deleted_at into amt, k, del from public.transactions where id = tid;
  if amt is null or del is not null then return null; end if;
  select coalesce(sum(amount_cents), 0), count(*) into total, n from public.transaction_allocations where transaction_id = tid;
  if n = 0 and k in ('purchase','refund','interest') then
    raise exception 'Transaction % needs at least one allocation', tid using errcode = '23514';
  end if;
  if n > 0 and total <> amt then
    raise exception 'Allocations (%) do not equal transaction amount (%) for %', total, amt, tid using errcode = '23514';
  end if;
  return null;
end $$;
create constraint trigger allocations_reconcile after insert or update or delete on public.transaction_allocations
  deferrable initially deferred for each row execute function public.check_allocation_total();
create constraint trigger transaction_amount_reconcile after insert or update of amount_cents, kind on public.transactions
  deferrable initially deferred for each row execute function public.check_allocation_total();

-- Child rows must belong to the same household as their transaction (prevents cross-household linking).
create or replace function public.enforce_same_household() returns trigger
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  select household_id into h from public.transactions where id = new.transaction_id;
  if h is distinct from new.household_id then
    raise exception 'household mismatch' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger same_household before insert or update on public.transaction_allocations for each row execute function public.enforce_same_household();
create trigger same_household before insert or update on public.transaction_line_items for each row execute function public.enforce_same_household();
create trigger same_household before insert or update on public.transaction_sources for each row execute function public.enforce_same_household();

-- Referenced categories/members/projects must be from the same household.
create or replace function public.enforce_allocation_refs() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.category_id is not null and not exists (select 1 from public.categories where id = new.category_id and household_id = new.household_id) then
    raise exception 'category belongs to another household' using errcode = '42501';
  end if;
  if new.for_member_id is not null and not exists (select 1 from public.household_members where id = new.for_member_id and household_id = new.household_id) then
    raise exception 'member belongs to another household' using errcode = '42501';
  end if;
  if new.project_id is not null and not exists (select 1 from public.projects where id = new.project_id and household_id = new.household_id) then
    raise exception 'project belongs to another household' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger allocation_refs before insert or update on public.transaction_allocations for each row execute function public.enforce_allocation_refs();

-- Refunds: link must be a purchase in the same household and total refunds cannot exceed it.
create or replace function public.check_refund() returns trigger
language plpgsql security definer set search_path = public as $$
declare orig public.transactions; refunded bigint;
begin
  if new.refund_of_id is null or new.status = 'canceled' then return new; end if;
  select * into orig from public.transactions where id = new.refund_of_id;
  if orig.household_id is distinct from new.household_id or orig.kind <> 'purchase' then
    raise exception 'refund must reference a purchase in the same household' using errcode = '23514';
  end if;
  select coalesce(sum(amount_cents), 0) into refunded from public.transactions
    where refund_of_id = new.refund_of_id and id <> new.id and status <> 'canceled' and deleted_at is null;
  if refunded + new.amount_cents > orig.amount_cents then
    raise exception 'refunds (%) exceed original purchase (%)', refunded + new.amount_cents, orig.amount_cents using errcode = '23514';
  end if;
  return new;
end $$;
create trigger refund_check before insert or update on public.transactions for each row execute function public.check_refund();

create or replace function public.sync_refund_link() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.transaction_refunds where refund_transaction_id = new.id;
  if new.refund_of_id is not null and new.deleted_at is null then
    insert into public.transaction_refunds (household_id, refund_transaction_id, original_transaction_id, amount_cents)
    values (new.household_id, new.id, new.refund_of_id, new.amount_cents);
  end if;
  return null;
end $$;
create trigger refund_link after insert or update on public.transactions for each row execute function public.sync_refund_link();

-- Audit trail for financial records (append-only).
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare hid uuid; eid uuid;
begin
  hid := coalesce((to_jsonb(new)->>'household_id')::uuid, (to_jsonb(old)->>'household_id')::uuid);
  eid := coalesce((to_jsonb(new)->>'id')::uuid, (to_jsonb(old)->>'id')::uuid);
  insert into public.audit_logs (household_id, actor_user_id, action, entity_type, entity_id, before, after)
  values (hid, auth.uid(), lower(tg_op), tg_table_name, eid,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return null;
end $$;
create trigger audit after insert or update or delete on public.transactions for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.budgets for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.household_members for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.transaction_matches for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.email_connections for each row execute function public.audit_row();

-- ---------- Row Level Security ----------
do $$
declare t text;
begin
  foreach t in array array['profiles','households','household_members','dependent_profiles','household_invitations','user_preferences',
    'categories','category_templates','tags','merchants','merchant_rules','financial_accounts','projects','project_members','transactions',
    'transaction_allocations','transaction_tags','receipts','receipt_files','transaction_line_items','email_connections','email_sync_jobs',
    'imported_documents','transaction_sources','transaction_matches','transaction_refunds','budgets','budget_periods','recurring_expenses',
    'bills','subscriptions','income_records','savings_goals','notifications','ai_processing_jobs','review_queue','audit_logs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
  end loop;
end $$;

-- profiles: yourself, plus people you share a household with (name only via join)
create policy profiles_self on public.profiles for all using (id = auth.uid()) with check (id = auth.uid());
create policy profiles_household on public.profiles for select using (
  exists (select 1 from public.household_members a join public.household_members b on a.household_id = b.household_id
          where a.user_id = auth.uid() and a.status = 'active' and b.user_id = profiles.id and b.status = 'active'));

create policy households_select on public.households for select using (public.is_household_member(id));
create policy households_update on public.households for update using (public.household_role(id) = 'owner') with check (public.household_role(id) = 'owner');
create policy households_delete on public.households for delete using (public.household_role(id) = 'owner');
-- inserts go through create_household()

create policy members_select on public.household_members for select using (public.is_household_member(household_id));
create policy members_insert on public.household_members for insert with check (public.can_manage_household(household_id) and role = 'dependent');
create policy members_update on public.household_members for update
  using (public.can_manage_household(household_id) or user_id = auth.uid())
  with check (public.can_manage_household(household_id) or (user_id = auth.uid() and role = public.household_role(household_id)));

create policy dependents_select on public.dependent_profiles for select using (public.is_household_member(household_id));
create policy dependents_write on public.dependent_profiles for all using (public.can_write_expenses(household_id)) with check (public.can_write_expenses(household_id));

create policy invitations_manage on public.household_invitations for select using (public.can_manage_household(household_id));
create policy invitations_revoke on public.household_invitations for update using (public.can_manage_household(household_id)) with check (public.can_manage_household(household_id));

create policy prefs_self on public.user_preferences for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy category_templates_read on public.category_templates for select using (auth.uid() is not null);

-- Household-scoped reference tables: members read; owners/admins/adults write.
do $$
declare t text;
begin
  foreach t in array array['categories','tags','merchants','merchant_rules','financial_accounts','projects']
  loop
    execute format('create policy %1$s_select on public.%1$I for select using (public.is_household_member(household_id))', t);
    execute format('create policy %1$s_write on public.%1$I for insert with check (public.can_write_expenses(household_id))', t);
    execute format('create policy %1$s_update on public.%1$I for update using (public.can_write_expenses(household_id)) with check (public.can_write_expenses(household_id))', t);
    execute format('create policy %1$s_delete on public.%1$I for delete using (public.can_manage_household(household_id))', t);
  end loop;
  -- Planning tables: members read; owners/admins manage (adults manage their own member budgets below).
  foreach t in array array['budgets','budget_periods','recurring_expenses','bills','subscriptions','income_records','savings_goals']
  loop
    execute format('create policy %1$s_select on public.%1$I for select using (public.is_household_member(household_id))', t);
    execute format('create policy %1$s_manage on public.%1$I for all using (public.can_manage_household(household_id)) with check (public.can_manage_household(household_id))', t);
  end loop;
end $$;
create policy recurring_confirm_adult on public.recurring_expenses for update using (public.can_write_expenses(household_id)) with check (public.can_write_expenses(household_id));
create policy bills_adult on public.bills for update using (public.can_write_expenses(household_id)) with check (public.can_write_expenses(household_id));

create policy project_members_select on public.project_members for select using (exists (select 1 from public.projects p where p.id = project_id and public.is_household_member(p.household_id)));
create policy project_members_write on public.project_members for all using (exists (select 1 from public.projects p where p.id = project_id and public.can_write_expenses(p.household_id)))
  with check (exists (select 1 from public.projects p where p.id = project_id and public.can_write_expenses(p.household_id)));

-- Transactions: shared rows to all members; private rows only to their owner.
create policy txn_select on public.transactions for select using (public.can_see_transaction(transactions));
create policy txn_insert on public.transactions for insert with check (
  public.can_write_expenses(household_id) and created_by = auth.uid()
  and (paid_by_member_id is null or exists (select 1 from public.household_members m where m.id = paid_by_member_id and m.household_id = transactions.household_id))
  and (visibility = 'shared' or paid_by_member_id is null or paid_by_member_id = public.my_member_id(household_id)));
create policy txn_update on public.transactions for update using (public.can_edit_transaction_id(id)) with check (public.can_write_expenses(household_id));
create policy txn_delete on public.transactions for delete using (public.can_edit_transaction_id(id));

do $$
declare t text;
begin
  foreach t in array array['transaction_allocations','transaction_line_items','transaction_sources']
  loop
    execute format('create policy %1$s_select on public.%1$I for select using (public.can_see_transaction_id(transaction_id))', t);
    execute format('create policy %1$s_write on public.%1$I for all using (public.can_edit_transaction_id(transaction_id)) with check (public.can_edit_transaction_id(transaction_id))', t);
  end loop;
end $$;
create policy txn_tags_select on public.transaction_tags for select using (public.can_see_transaction_id(transaction_id));
create policy txn_tags_write on public.transaction_tags for all using (public.can_edit_transaction_id(transaction_id)) with check (public.can_edit_transaction_id(transaction_id));
create policy refunds_select on public.transaction_refunds for select using (public.can_see_transaction_id(refund_transaction_id));
create policy matches_select on public.transaction_matches for select using (public.can_see_transaction_id(transaction_id) and public.can_see_transaction_id(candidate_transaction_id));
create policy matches_resolve on public.transaction_matches for update using (public.can_edit_transaction_id(transaction_id) and public.can_edit_transaction_id(candidate_transaction_id))
  with check (public.can_write_expenses(household_id));

create policy receipts_select on public.receipts for select using (public.is_household_member(household_id) and (visibility = 'shared' or uploaded_by = auth.uid()));
create policy receipts_insert on public.receipts for insert with check (public.can_write_expenses(household_id) and uploaded_by = auth.uid());
create policy receipts_update on public.receipts for update using (public.can_write_expenses(household_id) and (uploaded_by = auth.uid() or (visibility = 'shared' and public.can_manage_household(household_id))))
  with check (public.can_write_expenses(household_id));
create policy receipts_delete on public.receipts for delete using (uploaded_by = auth.uid() or (visibility = 'shared' and public.can_manage_household(household_id)));
create policy receipt_files_select on public.receipt_files for select using (exists (select 1 from public.receipts r where r.id = receipt_id));
create policy receipt_files_insert on public.receipt_files for insert with check (exists (select 1 from public.receipts r where r.id = receipt_id and r.uploaded_by = auth.uid() and r.household_id = receipt_files.household_id));

-- Email: only the mailbox owner sees their connection, jobs and imported documents.
create policy email_conn_owner on public.email_connections for select using (user_id = auth.uid());
create policy email_conn_update on public.email_connections for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy email_conn_delete on public.email_connections for delete using (user_id = auth.uid());
create policy email_jobs_owner on public.email_sync_jobs for select using (exists (select 1 from public.email_connections c where c.id = connection_id and c.user_id = auth.uid()));
create policy imported_docs_owner on public.imported_documents for select using (exists (select 1 from public.email_connections c where c.id = connection_id and c.user_id = auth.uid()));

create policy notifications_self on public.notifications for select using (user_id = auth.uid());
create policy notifications_read on public.notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notifications_delete on public.notifications for delete using (user_id = auth.uid());
create policy ai_jobs_select on public.ai_processing_jobs for select using (requested_by = auth.uid() or public.can_manage_household(household_id));
create policy review_select on public.review_queue for select using (public.is_household_member(household_id) and (visibility_user_id is null or visibility_user_id = auth.uid()));
create policy review_resolve on public.review_queue for update using (public.can_write_expenses(household_id) and (visibility_user_id is null or visibility_user_id = auth.uid()))
  with check (public.can_write_expenses(household_id));
create policy audit_select on public.audit_logs for select using (public.can_manage_household(household_id) or actor_user_id = auth.uid());

-- ---------- grants ----------
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
revoke insert, update, delete on public.audit_logs from authenticated;
revoke insert on public.households from authenticated;
revoke all on all tables in schema private from anon, authenticated;
grant usage on schema private to service_role;
grant all on all tables in schema private to service_role;
-- anon gets nothing beyond what policies allow (no table grants)

-- ---------- household RPCs ----------
create or replace function public.seed_default_categories(hid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.categories (household_id, key, name, icon, color, classification, sort_order)
  select hid, key, name, icon, color, classification, sort_order from public.category_templates where parent_key is null
  on conflict (household_id, key) do nothing;
  insert into public.categories (household_id, parent_id, key, name, icon, color, classification, sort_order)
  select hid, p.id, t.key, t.name, t.icon, t.color, t.classification, t.sort_order
  from public.category_templates t join public.categories p on p.household_id = hid and p.key = t.parent_key
  where t.parent_key is not null
  on conflict (household_id, key) do nothing;
end $$;
revoke execute on function public.seed_default_categories(uuid) from public, anon, authenticated;

create or replace function public.create_household(p_name text, p_timezone text default 'America/New_York', p_display_name text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare hid uuid; uname text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_timezone not in (select name from pg_timezone_names) then raise exception 'invalid timezone'; end if;
  select coalesce(p_display_name, nullif(display_name, ''), split_part(email::text, '@', 1), 'Me') into uname from public.profiles where id = auth.uid();
  insert into public.households (name, timezone, created_by) values (p_name, p_timezone, auth.uid()) returning id into hid;
  insert into public.household_members (household_id, user_id, role, display_name) values (hid, auth.uid(), 'owner', coalesce(uname, 'Me'));
  perform public.seed_default_categories(hid);
  insert into public.user_preferences (user_id, current_household_id) values (auth.uid(), hid)
    on conflict (user_id) do update set current_household_id = excluded.current_household_id;
  return hid;
end $$;

create or replace function public.add_dependent(p_household uuid, p_name text, p_birth_year smallint default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare mid uuid;
begin
  if not public.can_write_expenses(p_household) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.household_members (household_id, user_id, role, display_name) values (p_household, null, 'dependent', p_name) returning id into mid;
  insert into public.dependent_profiles (member_id, household_id, birth_year, managed_by_member_id) values (mid, p_household, p_birth_year, public.my_member_id(p_household));
  return mid;
end $$;

-- Returns the raw token once; only its hash is stored. The Edge Function emails the link.
create or replace function public.create_invitation(p_household uuid, p_email citext, p_role public.member_role default 'adult')
returns text language plpgsql security definer set search_path = public as $$
declare token text;
begin
  if not public.can_manage_household(p_household) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_role in ('owner','dependent') then raise exception 'invalid role'; end if;
  if p_role = 'admin' and public.household_role(p_household) <> 'owner' then raise exception 'only owners can invite admins' using errcode = '42501'; end if;
  token := encode(gen_random_bytes(24), 'hex');
  insert into public.household_invitations (household_id, email, role, token_hash, invited_by)
  values (p_household, lower(p_email), p_role, encode(digest(token, 'sha256'), 'hex'), auth.uid());
  return token;
end $$;

create or replace function public.accept_invitation(p_token text) returns uuid
language plpgsql security definer set search_path = public as $$
declare inv public.household_invitations; uname text;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into inv from public.household_invitations where token_hash = encode(digest(p_token, 'sha256'), 'hex') for update;
  if inv.id is null or inv.accepted_at is not null or inv.revoked_at is not null or inv.expires_at < now() then
    raise exception 'invitation is invalid or expired' using errcode = '22023';
  end if;
  if lower(inv.email) <> lower(coalesce(auth.jwt()->>'email', '')) then
    raise exception 'invitation was sent to a different email address' using errcode = '42501';
  end if;
  select coalesce(nullif(display_name, ''), split_part(email::text, '@', 1)) into uname from public.profiles where id = auth.uid();
  insert into public.household_members (household_id, user_id, role, display_name)
  values (inv.household_id, auth.uid(), inv.role, coalesce(uname, 'Member'))
  on conflict (household_id, user_id) do update set status = 'active', role = excluded.role;
  update public.household_invitations set accepted_at = now() where id = inv.id;
  insert into public.user_preferences (user_id, current_household_id) values (auth.uid(), inv.household_id)
    on conflict (user_id) do update set current_household_id = excluded.current_household_id;
  return inv.household_id;
end $$;

create or replace function public.remove_member(p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m public.household_members;
begin
  select * into m from public.household_members where id = p_member;
  if m.id is null or not public.can_manage_household(m.household_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if m.role = 'owner' then raise exception 'the owner cannot be removed' using errcode = '42501'; end if;
  if m.role = 'admin' and public.household_role(m.household_id) <> 'owner' then raise exception 'only owners can remove admins' using errcode = '42501'; end if;
  update public.household_members set status = 'removed' where id = p_member;
end $$;

create or replace function public.leave_household(p_household uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.member_role; others int;
begin
  r := public.household_role(p_household);
  if r is null then raise exception 'not a member'; end if;
  select count(*) into others from public.household_members where household_id = p_household and status = 'active' and user_id is not null and user_id <> auth.uid();
  if r = 'owner' and others > 0 then raise exception 'transfer ownership before leaving' using errcode = '42501'; end if;
  update public.household_members set status = 'left' where household_id = p_household and user_id = auth.uid();
  -- Private transactions follow the person, not the household: they are deleted on leave.
  delete from public.transactions where household_id = p_household and visibility = 'private' and created_by = auth.uid();
  if r = 'owner' then delete from public.households where id = p_household; end if;
end $$;

create or replace function public.transfer_ownership(p_household uuid, p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.household_role(p_household) <> 'owner' then raise exception 'not allowed' using errcode = '42501'; end if;
  if not exists (select 1 from public.household_members where id = p_member and household_id = p_household and status = 'active' and role in ('admin','adult')) then
    raise exception 'new owner must be an active adult member';
  end if;
  update public.household_members set role = 'admin' where household_id = p_household and user_id = auth.uid();
  update public.household_members set role = 'owner' where id = p_member;
end $$;

-- Rate limiting for Edge Functions (service role only).
create or replace function private.check_rate_limit(p_key text, p_max int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = private as $$
declare ws timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds); c int;
begin
  insert into private.rate_limits (key, window_start, count) values (p_key, ws, 1)
  on conflict (key, window_start) do update set count = rate_limits.count + 1 returning count into c;
  delete from private.rate_limits where window_start < now() - interval '1 day';
  return c <= p_max;
end $$;
revoke all on function private.check_rate_limit(text, int, int) from public;
grant execute on function private.check_rate_limit(text, int, int) to service_role;

-- New auth users get a profile row.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------- storage: private receipts bucket, path = {household_id}/{receipt_id}/{file} ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 20971520, array['image/jpeg','image/png','image/heic','image/webp','application/pdf'])
on conflict (id) do nothing;

create policy receipts_read on storage.objects for select to authenticated using (
  bucket_id = 'receipts' and exists (
    select 1 from public.receipts r
    where r.id::text = (storage.foldername(name))[2] and r.household_id::text = (storage.foldername(name))[1]));
create policy receipts_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'receipts' and public.can_write_expenses(((storage.foldername(name))[1])::uuid)
  and exists (select 1 from public.receipts r where r.id::text = (storage.foldername(name))[2] and r.uploaded_by = auth.uid()));
create policy receipts_remove on storage.objects for delete to authenticated using (
  bucket_id = 'receipts' and exists (
    select 1 from public.receipts r where r.id::text = (storage.foldername(name))[2] and r.uploaded_by = auth.uid()));
