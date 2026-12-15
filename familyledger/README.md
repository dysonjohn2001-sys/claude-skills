# FamilyLedger

A family finance app for iPhone, iPad and Android. It tracks household spending from manual entry, scanned receipts and imported Gmail/Outlook email. It keeps budgets, bills, subscriptions, projects and per-child spending honest, and answers questions about your money from your actual transactions.

> **Status (Dec 2026):** the app, database, Edge Functions and tests are built and verified locally. Nothing is deployed, and no real email account, AI key or bank has been connected yet. See [TASKS.md](TASKS.md) for exactly what's done and what still needs your credentials.

## What's in here

```
familyledger/
├── apps/mobile/          Expo (SDK 58) + Expo Router app — iOS, iPadOS, Android (and web for testing)
├── packages/core/        Pure TypeScript finance engine: money (integer cents), reports, budgets,
│                         dedupe, refunds, allocations, recurring detection, categorization, AI tools
├── supabase/
│   ├── migrations/       Postgres schema, RLS, reporting views, RPCs (7 files, applied in order)
│   ├── seed.sql          LOCAL-ONLY demo seed (fictional users) — never run on a real project
│   ├── functions/        Edge Functions: receipt-scan, email-oauth, email-sync, ledger-ai,
│   │                     scheduled-jobs, account (Deno)
│   ├── cron.sql          pg_cron schedule (run once after deploying functions)
│   └── tests/            Database + RLS isolation tests, function integration tests
└── *.md                  Docs (this file, SETUP, ARCHITECTURE, DATABASE, SECURITY, DEPLOYMENT, …)
```

## Try it in two minutes (demo mode)

```bash
cd familyledger
npm install
npm run mobile          # then press i (iOS simulator), a (Android), or w (web)
```

Tap **Explore the demo household**. It opens the fictional *Dyson Household* (John, Kayla, Jaden, Kamya) with 12 months of made-up data, stored only on the device and clearly badged **DEMO DATA**. Demo mode never talks to a server.

To use real data, set up Supabase first: [SETUP.md](SETUP.md).

## Features

| Area | What it does |
|---|---|
| Accounts & household | Email/password, Apple, Google sign-in; password reset; TOTP two-factor; Face ID / biometric app lock; invitations; child profiles; roles (Owner/Admin/Adult/Child); leave, remove, transfer ownership; data export; account deletion |
| Privacy | Every transaction is *shared* or *private*. Private items are invisible to others; an adult can opt in to sharing private **totals only**. Enforced by Postgres RLS, not just the UI |
| Dashboard | Spending, income, net cash flow, savings rate, average daily spend, upcoming bills, cash outflow; donut by category (drill-down), cumulative trend vs. last period, 6-month bars, who-spent, unusual and largest charges. Month swipe and preset/custom periods shared by every screen; comparisons use the *same elapsed days*; projections are labeled estimates |
| Receipts | Camera, photo library, PDF, multi-page. Claude reads merchant, totals and line items. Items are categorized and split by category, family member and project, reconciled against the total, matched to existing email/card transactions, and **reviewed before saving**. Files are stored privately |
| Email import | Gmail and Outlook via OAuth (read-only, minimum scopes). Classifies receipts, orders, refunds, bill reminders, promos and shipping notices; only real purchases become spending; uncertain items go to the review inbox. Incremental background sync with retry and idempotency; on disconnect you choose to keep or delete the imported data |
| Duplicates | Strong identifiers auto-link; anything uncertain goes to review. Never merges on merchant + amount + date alone. Handles split payments, refunds, pending→posted and legitimate repeat purchases. Merge and unmerge are audited |
| Categories | Prepopulated list incl. Children → Jaden / Kamya and a Baseball tree. Income, transfers, savings, investments and debt principal are kept out of spending. Custom categories, merchant rules (run before AI), retroactive recategorize |
| Projects | Trips, holidays and seasons. Spending keeps its category, so nothing is counted twice |
| Budgets | Category, member, project or total; monthly or annual; rollover; daily allowance; projection; alerts at 50/75/90/100% and when over; status shown as color + icon + text |
| Bills & subscriptions | Recurring detection, price-increase alerts, bill calendar, reminders. Scheduled bills are never counted as spending |
| Ledger AI | Ask questions in plain English. Answers come from deterministic queries over your ledger, with links to the supporting transactions. No invented numbers, no arbitrary SQL, respects privacy, and asks before changing anything |
| Reports | Consumption (spending) and cash-flow views, category breakdown, biggest increases; export PDF, Excel (.xlsx) and CSV; weekly/monthly summaries |
| Accounting | Integer cents throughout; USD; America/New_York; card payments and transfers are not spending; allocations must sum exactly (enforced in the database) |

## Commands

| Command | What |
|---|---|
| `npm run mobile` | Start the Expo dev server |
| `npm test` | Core engine tests + database tests |
| `npm run test:core` | Core engine (vitest) |
| `npm run test:db` | Applies all migrations to a throwaway Postgres and runs RLS/RPC tests |
| `npm run typecheck` | TypeScript (core + mobile) |
| `npm run lint` | ESLint (mobile) |
| `cd apps/mobile && npm test` | Mobile unit tests (exports, recurring derivation) |

See [SETUP.md](SETUP.md) for the Edge Function tests, which need Deno and PostgREST.

## Docs

- [SETUP.md](SETUP.md): local development, Supabase, Gmail/Outlook/Anthropic, testing on iPhone/iPad
- [ARCHITECTURE.md](ARCHITECTURE.md): how the pieces fit together
- [DATABASE.md](DATABASE.md): schema, ERD, RLS model, RPCs
- [SECURITY.md](SECURITY.md): threat model, controls, provider verification requirements
- [DEPLOYMENT.md](DEPLOYMENT.md): EAS builds, TestFlight, App Store, Google Play, production Supabase
- [ROADMAP.md](ROADMAP.md) · [TASKS.md](TASKS.md) · [CHANGELOG.md](CHANGELOG.md)
