# Database

Postgres on Supabase. Everything a client can touch is protected by Row Level Security. Every money column is `bigint` **cents**. Dates are `date` in the household's timezone (America/New_York by default).

## Migrations

Applied in filename order by `supabase db push`. The test runner applies them the same way.

| File | Contents |
|---|---|
| `…0001_schema.sql` | Enums, all tables, indexes, constraints (incl. the deferred allocation-sum check) |
| `…0002_security.sql` | Security-definer helpers, RLS policies on every table, private `receipts` storage bucket + policies, audit triggers |
| `…0003_reporting.sql` | Reporting views and functions (`household_summary`, `spending_by_category`, `spending_by_member`, `monthly_trend`, `project_summary`, `private_spending_totals`) |
| `…0004_category_templates.sql` | Default category tree; `seed_default_categories()` runs on household creation |
| `…0005_rpc.sql` | User-facing write RPCs (atomic, permission-checked) |
| `…0006_service_rpc.sql` | `svc_*` functions callable **only** by the service role (Edge Functions) |
| `…0007_update_rpc.sql` | `update_transaction`, incl. attaching a receipt to an existing transaction |

`seed.sql` is a **local development seed only**: the fictional Dyson Household with two demo logins (password in the file header), loaded automatically by `supabase start` / `supabase db reset`. **Never run it against a real project.** Real households get their default categories from `seed_default_categories()` (migration 0004) when they are created. The app's demo mode doesn't use this seed; it is entirely on-device.

## ERD (core tables)

```mermaid
erDiagram
  households ||--o{ household_members : has
  households ||--o{ household_invitations : has
  household_members ||--o| dependent_profiles : "child profile"
  households ||--o{ categories : has
  categories ||--o{ categories : parent
  households ||--o{ merchant_rules : has
  households ||--o{ projects : has
  households ||--o{ transactions : has
  transactions ||--|{ transaction_allocations : "split into (sum = amount)"
  transactions ||--o{ transaction_line_items : itemized
  transactions ||--o{ transaction_sources : "evidence"
  transactions ||--o{ transaction_matches : "dedupe candidates"
  transactions ||--o{ transaction_refunds : "refunded by"
  transaction_allocations }o--o| categories : category
  transaction_allocations }o--o| household_members : "for member"
  transaction_allocations }o--o| projects : project
  receipts ||--o{ receipt_files : pages
  receipts }o--o| transactions : "confirmed as"
  email_connections ||--o{ imported_documents : imports
  imported_documents }o--o| transactions : "became"
  households ||--o{ budgets : has
  households ||--o{ recurring_expenses : detects
  recurring_expenses ||--o{ bills : schedules
  households ||--o{ review_queue : "needs decision"
  households ||--o{ notifications : sends
  households ||--o{ audit_logs : records

  transactions {
    uuid id PK
    txn_kind kind "purchase|refund|income|transfer|…"
    txn_status status "pending|posted|canceled"
    bigint amount_cents "always > 0"
    date txn_date
    visibility visibility "shared|private"
    uuid paid_by_member_id
    char4 payment_last4 "never a full card number"
    uuid refund_of_id
    bool needs_review
    timestamptz deleted_at "soft delete"
  }
  transaction_allocations {
    bigint amount_cents
    uuid category_id
    uuid for_member_id
    uuid project_id
  }
  transaction_sources {
    source_type source_type
    text order_number
    text email_message_id
    char64 attachment_sha256
    text bank_transaction_id
    text linked_by
  }
  email_connections {
    email_provider provider
    uuid user_id "mailbox owner only"
    text retention "keep|delete on disconnect"
  }
```

Other tables: `profiles`, `user_preferences`, `push_tokens`, `merchants`, `financial_accounts` (with reserved `plaid_account_id`), `tags`, `transaction_tags`, `project_members`, `budget_periods`, `subscriptions`, `income_records`, `savings_goals`, `email_sync_jobs`, `ai_processing_jobs`, `category_templates`. OAuth refresh tokens are **not** in a client-visible table. They are encrypted, and only the `svc_*_connection_secret` functions can read or write them.

## Accounting model

- **One transaction, many allocations.** A Target receipt can be $40 Groceries, $25 Children › Jaden and $15 Baseball › Equipment for the *Spring season* project. A deferred constraint trigger (`check_allocation_total`) guarantees the allocations sum exactly to the transaction amount at commit.
- **Kinds decide what counts.** Only `purchase` (minus `refund`) is spending. `transfer`, `credit_card_payment`, `savings_contribution`, `investment_contribution` and `loan_principal` appear in the cash-flow view only. Category `classification` gives the same separation (expense/income/transfer/savings/investment/debt_principal).
- **Projects don't double count.** A project is a tag on allocations. The category keeps the money, and the project view filters it.
- **Refunds** link to the original purchase (`transaction_refunds`). `check_refund` prevents refunding more than was paid, across partial refunds.
- **Evidence, not duplicates.** An email receipt, a scanned receipt and a card charge for the same purchase become *one* transaction with several `transaction_sources`. Strong identifiers (order number, message ID, attachment hash, bank ID) link automatically. Everything else becomes a `transaction_matches` row with `decision = 'review'`. Merge and unmerge are RPCs, and both are audited.
- **Scheduled bills are not transactions.** `bills` rows are predictions. A bill is marked paid when a real transaction matches it.

## Row Level Security

Helpers (all `security definer`, `stable`, with search_path pinned): `is_household_member`, `household_role`, `can_write_expenses`, `can_manage_household`, `can_see_transaction`, `can_edit_transaction_id`, `my_member_id`.

| Rule | Where |
|---|---|
| You only see households you're an active member of | every table, via `household_id` |
| Private transactions (and their allocations, items, sources, receipts) are visible only to their creator/payer | `can_see_transaction` |
| Others see private spending only as totals, and only if that adult opted in | `private_spending_totals()` |
| Child profiles (DEPENDENT) can't sign in or write | role checks in helpers |
| Only OWNER/ADMIN manage members, invitations, rules | `can_manage_household` |
| Email connections are visible to their owner only | `user_id = auth.uid()` |
| Receipt files: path is `{household_id}/{receipt_id}/…`; read and write need membership and write rights | storage policies |
| `svc_*` functions: `revoke execute … from public, anon, authenticated` | 0006 |

The test suite (`supabase/tests/db.test.ts`) creates two households and checks that no table, view, RPC or storage path leaks across them. It also checks that private rows stay private within a household.

## Write RPCs

`create_household`, `create_transaction`, `update_transaction`, `set_allocations`, `merge_transactions`, `unmerge_transaction`, `resolve_review`, `recategorize_merchant`, `create_invitation`, `accept_invitation`, `add_dependent`, `remove_member`, `leave_household`, `transfer_ownership`, `export_my_data`, `prepare_account_deletion`. Each one checks permissions itself, validates input, runs in one transaction, and writes `audit_logs`.
