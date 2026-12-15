# Changelog

## 0.1.1 — 2026-12-15

### Verified
- Ran the whole backend on a local Supabase stack: all 7 migrations, sign-up with email confirmation using the new publishable key, household creation, transactions, receipt upload to private Storage + scan, simulated Gmail import, Ledger AI, scheduled jobs (and 401 without the cron secret), data export.

### Fixed
- `supabase/config.toml`: Postgres 17 (current CLI rejects 16), current auth keys, web redirect URLs.
- Docs said `seed.sql` was "categories only" and told you to run it in production. It's a local-only demo seed with fictional logins: docs now say never to run it on a real project.
- Web: browser `confirm`/`alert` replaced by an in-app dialog; storage falls back to memory when the browser refuses it; no stray network probe.
- Friendlier errors when a server function isn't deployed or doesn't respond.

### Added
- `npm run web`, `npm run build:web` and `scripts/portable-web.mjs` (runs from any folder; optional inlined fonts). Web build is now one bundle.
- SETUP.md §4 rewritten as a tested two-part walkthrough (database + sign-in, then functions).

## 0.1.0 — 2026-12-13

First complete build. Not yet deployed or connected to real accounts.

### Added
- **Core engine** (`packages/core`): integer-cent money, America/New_York dates, periods and elapsed-period comparison, reports and projections, budgets with rollover, dedupe scoring, refunds, allocations, recurring/subscription/price-increase detection, merchant rules + categorization, email classification, receipt reconciliation, and the Ledger AI tool layer.
- **Database**: 7 migrations covering the schema, RLS on every table, private receipts bucket, reporting views, atomic RPCs, service-only functions and audit logging.
- **Edge Functions**: `receipt-scan`, `email-oauth`, `email-sync`, `ledger-ai`, `scheduled-jobs`, `account`. Claude `claude-opus-5-5` with server-side refusal fallback. Labeled simulated adapters when keys are missing.
- **Mobile app**: every screen in the spec, with tabs Home, Transactions, Scan, Budgets, More; dark/light themes; iPad layouts; demo household.
- **Tests**: 74 core, 7 mobile, 31 database (incl. cross-household isolation), Edge Function integration suites.
- **Docs**: README, SETUP, ARCHITECTURE, DATABASE, SECURITY, DEPLOYMENT, ROADMAP, TASKS, CLAUDE.md, `.env.example`.

### Fixed during verification
- Deep links rendered household screens before the session loaded; they're now guarded with `Stack.Protected`.
- Subscriptions with a price increase weren't flagged as subscriptions.
- Price-increase percentage units were inconsistent (the server notification read "+0%").
- Category icons, the two-column stat grid on phones, bill calendar filler cells, and upcoming-bill totals that disagreed between Home and the bill calendar.
- The parent repo's `.gitignore` excluded `tests/`, so FamilyLedger's test suites hadn't been committed.
- Two server error logs now pass through `redactLog`.
