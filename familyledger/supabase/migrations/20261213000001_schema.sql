-- FamilyLedger core schema. Money is always bigint minor units (cents). Never float.
create extension if not exists pgcrypto;
create extension if not exists citext;

create schema if not exists private;  -- never exposed through the API
revoke all on schema private from public;

-- ---------- enums ----------
create type public.member_role as enum ('owner', 'admin', 'adult', 'dependent');
create type public.member_status as enum ('active', 'removed', 'left');
create type public.txn_kind as enum ('purchase','refund','income','transfer','reimbursement','loan_principal','interest','savings_contribution','investment_contribution','credit_card_payment');
create type public.txn_status as enum ('pending', 'posted', 'canceled');
create type public.visibility as enum ('shared', 'private');
create type public.source_type as enum ('manual','receipt_scan','email','bank','card','import');
create type public.payment_account_type as enum ('credit_card','debit_card','bank_account','cash','other','unknown');
create type public.category_class as enum ('expense','income','transfer','savings','investment','debt_principal');
create type public.frequency as enum ('weekly','biweekly','monthly','quarterly','semiannual','annual');
create type public.email_provider as enum ('gmail','outlook');

-- ---------- identity & households ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 80),
  email citext,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  timezone text not null default 'America/New_York',
  currency char(3) not null default 'USD',
  week_starts_on smallint not null default 0 check (week_starts_on in (0, 1)),
  is_demo boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.household_members (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade, -- null for dependent profiles
  role public.member_role not null,
  display_name text not null check (char_length(display_name) between 1 and 60),
  color text check (color ~ '^#[0-9A-Fa-f]{6}$'),
  status public.member_status not null default 'active',
  contributes_private_totals boolean not null default false,
  joined_at timestamptz not null default now(),
  constraint dependent_has_no_login check ((role = 'dependent') = (user_id is null)),
  unique (household_id, user_id)
);
create index on public.household_members (user_id) where status = 'active';

create table public.dependent_profiles (
  member_id uuid primary key references public.household_members(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  birth_year smallint check (birth_year between 1900 and 2100),
  managed_by_member_id uuid references public.household_members(id) on delete set null,
  notes text check (char_length(notes) <= 500)
);

create table public.household_invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  email citext not null,
  role public.member_role not null check (role <> 'dependent' and role <> 'owner'),
  token_hash text not null unique,  -- sha256 of the invite token; the token itself is never stored
  invited_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.household_invitations (household_id);

create table public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  current_household_id uuid references public.households(id) on delete set null,
  theme text not null default 'system' check (theme in ('system','light','dark')),
  app_lock_enabled boolean not null default false,
  app_lock_timeout_seconds int not null default 300 check (app_lock_timeout_seconds between 0 and 86400),
  notification_settings jsonb not null default '{"budget_alerts":true,"bills":true,"weekly_summary":false,"monthly_summary":true,"price_increases":true}',
  email_retention_days int not null default 0 check (email_retention_days >= 0), -- 0 = keep extracted data, discard bodies
  updated_at timestamptz not null default now()
);

-- ---------- reference data ----------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  parent_id uuid references public.categories(id) on delete cascade,
  key text, -- stable key for seeded defaults (e.g. 'baseball.equipment')
  name text not null check (char_length(name) between 1 and 60),
  icon text,
  color text check (color ~ '^#[0-9A-Fa-f]{6}$'),
  classification public.category_class not null default 'expense',
  is_archived boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (household_id, key)
);
create index on public.categories (household_id, parent_id);
-- Subcategories are categories with a parent; exposed as a view for convenience.
create view public.subcategories with (security_invoker = true) as
  select * from public.categories where parent_id is not null;

create table public.category_templates (
  key text primary key,
  parent_key text references public.category_templates(key),
  name text not null,
  icon text,
  color text,
  classification public.category_class not null,
  sort_order int not null
);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  color text,
  unique (household_id, name)
);

create table public.merchants (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  normalized_name text not null,
  default_category_id uuid references public.categories(id) on delete set null,
  unique (household_id, normalized_name)
);

create table public.merchant_rules (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  match_type text not null check (match_type in ('exact','contains','starts_with')),
  field text not null default 'merchant' check (field in ('merchant','description')),
  pattern text not null check (char_length(pattern) between 1 and 120),
  category_id uuid not null references public.categories(id) on delete cascade,
  for_member_id uuid references public.household_members(id) on delete set null,
  priority int not null default 100,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.financial_accounts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  owner_member_id uuid references public.household_members(id) on delete set null,
  name text not null,
  account_type public.payment_account_type not null,
  institution text,
  last4 char(4) check (last4 ~ '^\d{4}$'),
  is_shared boolean not null default true,
  plaid_account_id text, -- optional future integration
  created_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  start_date date,
  end_date date,
  budget_cents bigint check (budget_cents >= 0),
  notes text,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);
create table public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  member_id uuid not null references public.household_members(id) on delete cascade,
  primary key (project_id, member_id)
);

-- ---------- transactions ----------
create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  kind public.txn_kind not null default 'purchase',
  status public.txn_status not null default 'posted',
  amount_cents bigint not null check (amount_cents > 0),
  currency char(3) not null default 'USD',
  txn_date date not null,
  merchant_id uuid references public.merchants(id) on delete set null,
  merchant_name text check (char_length(merchant_name) <= 200),
  description text check (char_length(description) <= 500),
  notes text check (char_length(notes) <= 2000),
  paid_by_member_id uuid references public.household_members(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  visibility public.visibility not null default 'shared',
  payment_account_id uuid references public.financial_accounts(id) on delete set null,
  payment_account_type public.payment_account_type not null default 'unknown',
  payment_last4 char(4) check (payment_last4 ~ '^\d{4}$'),
  refund_of_id uuid references public.transactions(id) on delete set null,
  primary_source public.source_type not null default 'manual',
  needs_review boolean not null default false,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (refund_of_id is null or kind = 'refund')
);
create index transactions_household_date on public.transactions (household_id, txn_date desc) where deleted_at is null;
create index on public.transactions (household_id, merchant_name);
create index on public.transactions (refund_of_id);
create index on public.transactions (household_id) where needs_review;

create table public.transaction_allocations (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  amount_cents bigint not null check (amount_cents >= 0),
  category_id uuid references public.categories(id) on delete set null,
  for_member_id uuid references public.household_members(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  is_reimbursable boolean not null default false,
  is_business boolean not null default false,
  note text check (char_length(note) <= 300)
);
create index on public.transaction_allocations (transaction_id);
create index on public.transaction_allocations (household_id, category_id);
create index on public.transaction_allocations (project_id) where project_id is not null;

create table public.transaction_tags (
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  primary key (transaction_id, tag_id)
);

create table public.receipts (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  uploaded_by uuid references auth.users(id) on delete set null,
  status text not null default 'uploaded' check (status in ('uploaded','processing','needs_review','confirmed','failed')),
  merchant_name text,
  purchase_date date,
  total_cents bigint check (total_cents >= 0),
  extraction jsonb,       -- validated structured output only
  reconciliation jsonb,
  transaction_id uuid references public.transactions(id) on delete set null,
  visibility public.visibility not null default 'shared',
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.receipts (household_id, created_at desc);

create table public.receipt_files (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  storage_path text not null unique, -- receipts/{household_id}/{receipt_id}/{n}.{ext}
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/heic','image/webp','application/pdf')),
  page_number smallint not null default 1,
  sha256 char(64) not null,
  byte_size int not null check (byte_size between 1 and 20971520),
  created_at timestamptz not null default now()
);
create index on public.receipt_files (household_id, sha256);

create table public.transaction_line_items (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  receipt_id uuid references public.receipts(id) on delete set null,
  description text not null check (char_length(description) <= 300),
  quantity numeric(12,3) not null default 1 check (quantity > 0),
  unit_price_cents bigint,
  amount_cents bigint not null,
  discount_cents bigint not null default 0 check (discount_cents >= 0),
  category_id uuid references public.categories(id) on delete set null,
  for_member_id uuid references public.household_members(id) on delete set null,
  sort_order int not null default 0
);
create index on public.transaction_line_items (transaction_id);

-- ---------- email import ----------
create table public.email_connections (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  member_id uuid not null references public.household_members(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade, -- only the mailbox owner
  provider public.email_provider not null,
  email_address citext not null,
  status text not null default 'active' check (status in ('active','needs_reauth','paused','disconnected')),
  scopes text[] not null default '{}',
  import_from date not null,
  last_synced_at timestamptz,
  last_error text,
  retention text not null default 'keep_extracted' check (retention in ('keep_extracted','delete_on_disconnect')),
  default_visibility public.visibility not null default 'private', -- imported expenses stay private until shared
  is_simulated boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, provider, email_address)
);

-- OAuth tokens: encrypted at the application layer (AES-GCM, key in Edge Function secrets) and
-- stored where no API role can read them.
create table private.email_connection_secrets (
  connection_id uuid primary key references public.email_connections(id) on delete cascade,
  encrypted_refresh_token bytea not null,
  encrypted_access_token bytea,
  access_token_expires_at timestamptz,
  sync_cursor text, -- Gmail historyId or Graph deltaLink
  updated_at timestamptz not null default now()
);

create table public.email_sync_jobs (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.email_connections(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  trigger text not null check (trigger in ('scheduled','manual','initial')),
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed','partial')),
  started_at timestamptz,
  finished_at timestamptz,
  messages_scanned int not null default 0,
  documents_imported int not null default 0,
  transactions_created int not null default 0,
  attempt int not null default 1,
  error text,
  created_at timestamptz not null default now()
);
create index on public.email_sync_jobs (connection_id, created_at desc);

create table public.imported_documents (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  connection_id uuid references public.email_connections(id) on delete set null,
  provider_message_id text not null,
  internet_message_id text,
  received_at timestamptz,
  from_domain text,
  subject_excerpt text check (char_length(subject_excerpt) <= 160),
  doc_type text not null,
  action text not null,
  classification_confidence numeric(4,3),
  attachment_sha256 char(64),
  status text not null default 'imported' check (status in ('imported','ignored','needs_review','linked','failed')),
  extraction jsonb, -- structured fields only; bodies are never stored
  transaction_id uuid references public.transactions(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (connection_id, provider_message_id) -- idempotent re-sync
);

create table public.transaction_sources (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  source_type public.source_type not null,
  imported_document_id uuid references public.imported_documents(id) on delete set null,
  receipt_id uuid references public.receipts(id) on delete set null,
  amount_cents bigint not null,
  source_date date not null,
  merchant_name text,
  order_number text,
  invoice_number text,
  receipt_number text,
  email_message_id text,
  attachment_sha256 char(64),
  bank_transaction_id text,
  pending_transaction_id text,
  payment_last4 char(4),
  linked_by text not null default 'system' check (linked_by in ('system','user')),
  link_confidence numeric(4,3),
  created_at timestamptz not null default now()
);
create index on public.transaction_sources (transaction_id);
create index on public.transaction_sources (household_id, order_number) where order_number is not null;
create index on public.transaction_sources (household_id, attachment_sha256) where attachment_sha256 is not null;
create unique index transaction_sources_bank_unique on public.transaction_sources (household_id, bank_transaction_id) where bank_transaction_id is not null;
create unique index transaction_sources_email_unique on public.transaction_sources (household_id, email_message_id) where email_message_id is not null;

create table public.transaction_matches (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  candidate_transaction_id uuid not null references public.transactions(id) on delete cascade,
  score numeric(4,3) not null,
  decision text not null check (decision in ('auto_link','review')),
  reasons text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','merged','rejected','unmerged')),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  check (transaction_id <> candidate_transaction_id)
);

create table public.transaction_refunds (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  refund_transaction_id uuid not null unique references public.transactions(id) on delete cascade,
  original_transaction_id uuid not null references public.transactions(id) on delete cascade,
  amount_cents bigint not null check (amount_cents > 0)
);

-- ---------- planning ----------
create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  period text not null check (period in ('monthly','annual')),
  amount_cents bigint not null check (amount_cents >= 0),
  category_id uuid references public.categories(id) on delete cascade,
  member_id uuid references public.household_members(id) on delete cascade,
  project_id uuid references public.projects(id) on delete cascade,
  rollover boolean not null default false,
  alert_thresholds numeric[] not null default '{0.5,0.75,0.9,1.0}',
  is_template boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.budget_periods (
  id uuid primary key default gen_random_uuid(),
  budget_id uuid not null references public.budgets(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  amount_cents bigint not null,
  rollover_in_cents bigint not null default 0,
  alerts_sent numeric[] not null default '{}',
  unique (budget_id, period_start)
);

create table public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  merchant_name text not null,
  merchant_key text not null,
  frequency public.frequency not null,
  expected_amount_cents bigint not null check (expected_amount_cents >= 0),
  last_amount_cents bigint,
  previous_amount_cents bigint,
  last_date date,
  next_expected_date date,
  payment_account_type public.payment_account_type,
  member_id uuid references public.household_members(id) on delete set null,
  category_id uuid references public.categories(id) on delete set null,
  is_subscription boolean not null default false,
  status text not null default 'predicted' check (status in ('predicted','confirmed','dismissed','ended')),
  confidence numeric(4,3),
  created_at timestamptz not null default now(),
  unique (household_id, merchant_key, frequency)
);

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  recurring_expense_id uuid references public.recurring_expenses(id) on delete set null,
  payee text not null,
  amount_due_cents bigint not null check (amount_due_cents >= 0),
  due_date date not null,
  status text not null default 'upcoming' check (status in ('upcoming','paid','missed','canceled')),
  paid_transaction_id uuid references public.transactions(id) on delete set null,
  source_document_id uuid references public.imported_documents(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.bills (household_id, due_date);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  recurring_expense_id uuid references public.recurring_expenses(id) on delete set null,
  service_name text not null,
  plan_name text,
  frequency public.frequency not null,
  amount_cents bigint not null check (amount_cents >= 0),
  next_renewal_date date,
  member_id uuid references public.household_members(id) on delete set null,
  status text not null default 'active' check (status in ('active','canceled','paused')),
  created_at timestamptz not null default now()
);

create table public.income_records (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  member_id uuid references public.household_members(id) on delete set null,
  source_name text not null,
  amount_cents bigint not null check (amount_cents > 0),
  frequency public.frequency not null,
  next_date date,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.savings_goals (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  member_id uuid references public.household_members(id) on delete set null,
  name text not null,
  target_cents bigint not null check (target_cents > 0),
  saved_cents bigint not null default 0 check (saved_cents >= 0),
  target_date date,
  created_at timestamptz not null default now()
);

-- ---------- operations ----------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  household_id uuid references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  title text not null,
  body text,
  data jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications (user_id, created_at desc);

create table public.ai_processing_jobs (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  requested_by uuid references auth.users(id) on delete set null,
  job_type text not null check (job_type in ('receipt_extraction','email_extraction','assistant','categorization')),
  status text not null default 'queued' check (status in ('queued','running','succeeded','failed')),
  target_id uuid,
  model text,
  input_tokens int,
  output_tokens int,
  attempts int not null default 0,
  error text,
  is_simulated boolean not null default false,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.review_queue (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  item_type text not null check (item_type in ('transaction','match','receipt','document','recurring','refund')),
  item_id uuid not null,
  reason text not null,
  details jsonb not null default '{}',
  visibility_user_id uuid references auth.users(id) on delete cascade, -- set for items about private data
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.review_queue (household_id, status);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  household_id uuid references public.households(id) on delete cascade,
  actor_user_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);
create index on public.audit_logs (household_id, created_at desc);

create table private.rate_limits (
  key text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (key, window_start)
);
