# TASKS

Persistent checklist. `[x]` = built **and** verified by tests or a run. `[~]` = built, but needs credentials or a device to verify. `[ ]` = not started.

_Last updated: 2026-12-15_

## Phase 1 — Foundation
- [x] npm workspaces monorepo (mobile, core, supabase)
- [x] Core engine: money, dates (America/New_York, leap years), periods, elapsed-period comparison
- [x] Theme (navy + emerald, light/dark), primitives, iPad-aware layout
- [x] ESLint + Prettier + TypeScript strict; vitest

## Phase 2 — Database & security
- [x] Schema, enums, constraints, deferred allocation-sum trigger
- [x] RLS on every table; household isolation **tested** across tables, views, RPCs and storage
- [x] Private vs. shared transactions; opt-in private totals
- [x] Roles (Owner/Admin/Adult/Child), invitations, dependents, leave/remove/transfer ownership
- [x] Audit log; atomic write RPCs; service-only `svc_*` functions
- [x] Category templates incl. Children → Jaden/Kamya and Baseball
- [x] Full stack verified on a local Supabase (Postgres 17, Auth, Storage, Edge Runtime): migrations, sign-up + email confirm, household, transactions, receipt upload/scan, email import, Ledger AI, cron jobs, export
- [~] Your hosted Supabase project (needs your account; SETUP.md §4)

## Phase 3 — Manual ledger & dashboard
- [x] Add/edit/delete transactions, splits by category/member/project, refunds (partial/full)
- [x] Dashboard: metrics, donut drill-down, trend vs. previous, 6-month bars, who-spent, unusual, largest
- [x] Shared period selection, month swiping, presets, custom range; projections labeled as estimates
- [x] Transactions list: search, filters, grouped by day
- [x] Categories, merchant rules (run before AI), retroactive recategorize

## Phase 4 — Receipts
- [x] Camera, library, PDF, multi-page; size/count limits; JPEG normalization
- [x] Claude vision extraction → zod validation → categorize → reconcile → match → review screen
- [x] Attach a receipt to an existing (email/card) transaction as extra evidence
- [x] Simulated extractor when no API key (labeled)
- [~] Real extraction quality on your receipts (needs `ANTHROPIC_API_KEY`)

## Phase 5 — Email import
- [x] OAuth (PKCE, hashed single-use state), encrypted refresh tokens
- [x] Gmail + Outlook adapters: pagination, incremental cursors, retry/backoff, idempotency
- [x] Classification: never counts unpaid bills, promos, shipping notices; ambiguous → review
- [x] Disconnect with keep/delete retention; reauth detection + notification
- [x] End-to-end test through PostgREST with the simulated mailbox
- [~] Real Gmail connection (needs Google OAuth client + you as a test user)
- [~] Real Outlook connection (needs Entra app registration)

## Phase 6 — Dedupe, budgets, recurring
- [x] Dedupe scoring: strong IDs auto-link, others → review; merge/unmerge with audit
- [x] Split payments, pending→posted, identical legitimate purchases, refunds
- [x] Budgets: category/member/project/total, rollover, daily allowance, projection, 50/75/90/100/over alerts
- [x] Recurring detection, subscriptions, price increases, bill calendar, reminders
- [x] Projects/events without double counting

## Phase 7 — Ledger AI & reports
- [x] Deterministic query tools; answers cite transactions; privacy respected; confirm before changes
- [x] Simulated keyword router when no API key (labeled)
- [x] Reports: spending vs. cash-flow views, biggest increases
- [x] Export PDF, Excel (.xlsx), CSV (formula-injection safe)
- [x] Weekly/monthly summary notifications (opt-in)
- [~] Real Claude answers (needs `ANTHROPIC_API_KEY`)

## Phase 8 — Hardening & release
- [x] Auth: email/password, reset, TOTP MFA, Face ID app lock
- [~] Apple + Google sign-in (code done; needs Apple Developer + Google OAuth config)
- [x] Data export, account deletion
- [x] Demo household (12 months, fictional, on-device only)
- [x] Web export + Playwright pass over all screens (light/dark) + add-expense flow
- [x] Portable web build (`npm run build:web`) and a hosted demo page; in-app dialogs on web
- [x] Docs: README, SETUP, ARCHITECTURE, DATABASE, SECURITY, DEPLOYMENT, ROADMAP, CHANGELOG, .env.example
- [~] Push notifications (needs EAS project ID + device)
- [ ] Native dev build on your iPhone/iPad (needs your Apple account)
- [ ] Maestro E2E flows on device
- [ ] TestFlight / App Store / Google Play (needs your approval + accounts)
- [ ] Gmail restricted-scope verification / CASA, Microsoft publisher verification (only for users outside the family)

## Credentials needed from you
| What | Unblocks |
|---|---|
| Supabase project (URL, anon key; service role stays server-side) | Real accounts and sync |
| `ANTHROPIC_API_KEY` | Receipt reading, email extraction, Ledger AI |
| Google Cloud OAuth client (Gmail API) | Gmail import |
| Microsoft Entra app (client ID/secret) | Outlook import |
| Apple Developer account + EAS login | Device builds, Sign in with Apple, TestFlight, push |
| Google OAuth client for sign-in | Google sign-in |
