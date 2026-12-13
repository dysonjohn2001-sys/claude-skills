-- Reporting views and dashboard functions. All are SECURITY INVOKER so RLS applies;
-- the only definer function is private_spending_totals, which returns aggregates only.

create or replace function public.consumption_sign(k public.txn_kind) returns int
language sql immutable as $$
  select case k when 'purchase' then 1 when 'interest' then 1 when 'refund' then -1 else 0 end
$$;

-- Root category for any category (rolls subcategories up).
create or replace function public.root_category(cid uuid) returns uuid
language sql stable as $$
  with recursive up as (
    select id, parent_id from public.categories where id = cid
    union all
    select c.id, c.parent_id from public.categories c join up on c.id = up.parent_id
  ) select id from up where parent_id is null limit 1
$$;

-- One row per allocation with signed consumption; RLS of the caller applies.
create or replace view public.v_allocation_spend with (security_invoker = true) as
select a.id as allocation_id, t.id as transaction_id, t.household_id, t.txn_date, t.kind, t.status,
       t.merchant_name, t.paid_by_member_id, a.for_member_id, a.category_id, a.project_id,
       public.consumption_sign(t.kind) * a.amount_cents as spend_cents
from public.transactions t
join public.transaction_allocations a on a.transaction_id = t.id
where t.deleted_at is null and t.status <> 'canceled';

create or replace view public.project_transactions with (security_invoker = true) as
select distinct project_id, transaction_id, household_id from public.v_allocation_spend where project_id is not null;

-- Aggregated private spending of OTHER members who opted in. Returns no transaction details.
create or replace function public.private_spending_totals(p_household uuid, p_start date, p_end date)
returns table (member_id uuid, month text, covered_start date, covered_end date, amount_cents bigint)
language sql stable security definer set search_path = public as $$
  select t.paid_by_member_id, to_char(t.txn_date, 'YYYY-MM'),
         greatest(date_trunc('month', min(t.txn_date))::date, p_start),
         least((date_trunc('month', min(t.txn_date)) + interval '1 month - 1 day')::date, p_end),
         sum(public.consumption_sign(t.kind) * t.amount_cents)::bigint
  from public.transactions t
  join public.household_members m on m.id = t.paid_by_member_id
  where public.is_household_member(p_household)
    and t.household_id = p_household and t.visibility = 'private' and t.deleted_at is null and t.status <> 'canceled'
    and t.txn_date between p_start and p_end
    and m.contributes_private_totals and m.user_id is distinct from auth.uid()
  group by t.paid_by_member_id, to_char(t.txn_date, 'YYYY-MM')
$$;

create or replace function public.household_summary(p_household uuid, p_start date, p_end date)
returns table (income_cents bigint, expense_cents bigint, cash_outflow_cents bigint, savings_cents bigint,
               private_contributed_cents bigint, transaction_count bigint, pending_count bigint, review_count bigint)
language sql stable security invoker set search_path = public as $$
  with t as (
    select * from public.transactions
    where household_id = p_household and deleted_at is null and txn_date between p_start and p_end
  ), p as (
    select coalesce(sum(amount_cents), 0)::bigint as amt from public.private_spending_totals(p_household, p_start, p_end)
  )
  select
    coalesce(sum(amount_cents) filter (where kind = 'income' and status <> 'canceled'), 0)::bigint,
    (coalesce(sum(public.consumption_sign(kind) * amount_cents) filter (where status <> 'canceled'), 0) + (select amt from p))::bigint,
    coalesce(sum(case when status = 'canceled' then 0
                      when kind = 'purchase' and payment_account_type <> 'credit_card' then amount_cents
                      when kind = 'refund' and payment_account_type <> 'credit_card' then -amount_cents
                      when kind in ('credit_card_payment','loan_principal','interest') then amount_cents else 0 end), 0)::bigint,
    coalesce(sum(amount_cents) filter (where kind in ('savings_contribution','investment_contribution') and status <> 'canceled'), 0)::bigint,
    (select amt from p),
    count(*),
    count(*) filter (where status = 'pending'),
    count(*) filter (where needs_review)
  from t
$$;

create or replace function public.spending_by_category(p_household uuid, p_start date, p_end date)
returns table (category_id uuid, category_name text, color text, spend_cents bigint, transaction_count bigint)
language sql stable security invoker set search_path = public as $$
  select r.id, coalesce(c.name, 'Uncategorized'), c.color, sum(v.spend_cents)::bigint, count(distinct v.transaction_id)
  from public.v_allocation_spend v
  left join lateral (select public.root_category(v.category_id) as id) r on true
  left join public.categories c on c.id = r.id
  where v.household_id = p_household and v.txn_date between p_start and p_end and v.spend_cents <> 0
  group by r.id, c.name, c.color
  order by 4 desc
$$;

create or replace function public.spending_by_member(p_household uuid, p_start date, p_end date)
returns table (member_id uuid, display_name text, spend_cents bigint)
language sql stable security invoker set search_path = public as $$
  select m.id, coalesce(m.display_name, 'Household'), sum(v.spend_cents)::bigint
  from public.v_allocation_spend v
  left join public.household_members m on m.id = coalesce(v.for_member_id, v.paid_by_member_id)
  where v.household_id = p_household and v.txn_date between p_start and p_end and v.spend_cents <> 0
  group by m.id, m.display_name
  order by 3 desc
$$;

create or replace function public.monthly_trend(p_household uuid, p_start date, p_end date)
returns table (month text, income_cents bigint, expense_cents bigint)
language sql stable security invoker set search_path = public as $$
  select to_char(gs, 'YYYY-MM'), s.income_cents, s.expense_cents
  from generate_series(date_trunc('month', p_start), date_trunc('month', p_end), interval '1 month') gs
  cross join lateral public.household_summary(p_household, gs::date, (gs + interval '1 month - 1 day')::date) s
  order by 1
$$;

create or replace function public.budget_status(p_household uuid, p_month date)
returns table (budget_id uuid, name text, amount_cents bigint, spent_cents bigint, utilization numeric)
language sql stable security invoker set search_path = public as $$
  with b as (select * from public.budgets where household_id = p_household and is_active and not is_template),
  rng as (
    select b.id, case when b.period = 'monthly' then date_trunc('month', p_month)::date else date_trunc('year', p_month)::date end as s,
           case when b.period = 'monthly' then (date_trunc('month', p_month) + interval '1 month - 1 day')::date
                else (date_trunc('year', p_month) + interval '1 year - 1 day')::date end as e
    from b)
  select b.id, b.name, b.amount_cents,
    coalesce((select sum(v.spend_cents) from public.v_allocation_spend v, rng
      where rng.id = b.id and v.household_id = p_household and v.txn_date between rng.s and rng.e
        and (b.category_id is null or public.root_category(v.category_id) = b.category_id or v.category_id = b.category_id)
        and (b.member_id is null or coalesce(v.for_member_id, v.paid_by_member_id) = b.member_id)
        and (b.project_id is null or v.project_id = b.project_id)), 0)::bigint,
    round(coalesce((select sum(v.spend_cents) from public.v_allocation_spend v, rng
      where rng.id = b.id and v.household_id = p_household and v.txn_date between rng.s and rng.e
        and (b.category_id is null or public.root_category(v.category_id) = b.category_id or v.category_id = b.category_id)
        and (b.member_id is null or coalesce(v.for_member_id, v.paid_by_member_id) = b.member_id)
        and (b.project_id is null or v.project_id = b.project_id)), 0)::numeric / nullif(b.amount_cents, 0), 4)
  from b
$$;

create or replace function public.project_summary(p_project uuid)
returns table (project_id uuid, actual_cents bigint, budget_cents bigint, remaining_cents bigint, transaction_count bigint)
language sql stable security invoker set search_path = public as $$
  select p.id, coalesce(sum(v.spend_cents), 0)::bigint, p.budget_cents,
         case when p.budget_cents is null then null else p.budget_cents - coalesce(sum(v.spend_cents), 0) end::bigint,
         count(distinct v.transaction_id)
  from public.projects p left join public.v_allocation_spend v on v.project_id = p.id
  where p.id = p_project
  group by p.id, p.budget_cents
$$;

-- Personal data export (everything the caller created or that is about them).
create or replace function public.export_my_data() returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'exported_at', now(),
    'profile', (select to_jsonb(p) from public.profiles p where p.id = auth.uid()),
    'preferences', (select to_jsonb(u) from public.user_preferences u where u.user_id = auth.uid()),
    'memberships', coalesce((select jsonb_agg(to_jsonb(m)) from public.household_members m where m.user_id = auth.uid()), '[]'),
    'transactions', coalesce((select jsonb_agg(to_jsonb(t) || jsonb_build_object('allocations',
        (select jsonb_agg(to_jsonb(a)) from public.transaction_allocations a where a.transaction_id = t.id)))
      from public.transactions t
      where t.created_by = auth.uid() or t.paid_by_member_id in (select id from public.household_members where user_id = auth.uid())), '[]'),
    'receipts', coalesce((select jsonb_agg(to_jsonb(r)) from public.receipts r where r.uploaded_by = auth.uid()), '[]'),
    'email_connections', coalesce((select jsonb_agg(jsonb_build_object('provider', provider, 'email', email_address, 'connected', created_at, 'last_synced_at', last_synced_at))
      from public.email_connections where user_id = auth.uid()), '[]')
  )
$$;

-- Called by the delete-account Edge Function before removing the auth user.
create or replace function public.prepare_account_deletion() returns void
language plpgsql security definer set search_path = public as $$
declare h record;
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  for h in select household_id from public.household_members where user_id = auth.uid() and role = 'owner' and status = 'active' loop
    if exists (select 1 from public.household_members where household_id = h.household_id and status = 'active' and user_id is not null and user_id <> auth.uid()) then
      raise exception 'transfer ownership of your household before deleting your account' using errcode = '42501';
    end if;
    delete from public.households where id = h.household_id;
  end loop;
  delete from public.transactions where created_by = auth.uid() and visibility = 'private';
  delete from public.email_connections where user_id = auth.uid();
end $$;

grant execute on all functions in schema public to authenticated;
revoke execute on function public.seed_default_categories(uuid) from authenticated;

grant select on public.v_allocation_spend, public.project_transactions, public.subcategories to authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
