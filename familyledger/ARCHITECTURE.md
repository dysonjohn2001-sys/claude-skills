# Architecture

```
 iPhone / iPad / Android (Expo)                     Supabase
┌───────────────────────────────┐        ┌─────────────────────────────────────────────┐
│ Expo Router screens           │        │ Auth (email, Apple, Google, TOTP MFA)       │
│ TanStack Query snapshot       │  anon  │ Postgres + RLS  ◄── reporting views / RPCs  │
│ @familyledger/core engine ────┼──key──►│ Storage: private `receipts` bucket          │
│ LedgerRepo: DemoRepo│LiveRepo │  + JWT │ Edge Functions (Deno, service role inside): │
└───────────────────────────────┘        │  receipt-scan ─┐                            │
                                         │  ledger-ai ────┼──► Anthropic Claude        │
                                         │  email-sync ───┘──► Gmail API / MS Graph    │
                                         │  email-oauth  (OAuth code exchange)         │
                                         │  scheduled-jobs (recurring, bills, alerts)  │
                                         │  account (export, deletion)                 │
                                         │ pg_cron → email-sync (30 min), jobs (daily) │
                                         └─────────────────────────────────────────────┘
```

## Principles

1. **One finance engine.** `packages/core` is pure TypeScript with no I/O: money, dates, reports, budgets, projections, dedupe, refunds, allocations, recurring detection, categorization and the Ledger AI tool layer. The app imports it directly. `supabase/scripts/sync-core.mjs` copies it into the Edge Functions, so the server computes exactly what the phone shows. Its 74 tests are the source of truth for accounting rules.
2. **Integer cents, explicit dates.** `Cents` is a branded integer. Splitting uses largest-remainder allocation, so rounding never loses a cent. Periods are `ISODate` ranges in America/New_York. "Compare to last period" uses the *same number of elapsed days*.
3. **The database enforces it.** Privacy, roles and allocation totals live in Postgres (RLS, triggers, RPCs). The UI hides what you can't do, but never decides permissions.
4. **AI proposes, people decide.** Claude returns structured JSON that's validated with zod. Receipts and uncertain imports always land in a review step. Ledger AI answers through a fixed set of deterministic tools (`packages/core/src/assistant.ts`), never with free SQL. Any change it suggests needs a confirmation tap.
5. **Untrusted input stays data.** Email bodies, attachments and OCR text are wrapped and labeled as untrusted in prompts. Tool outputs are schema-checked, and only extracted fields are stored, never bodies.
6. **Demo is a separate repo, not a flag.** `DemoRepo` keeps fictional data in AsyncStorage and never calls the network. `LiveRepo` talks to Supabase. Screens only see the `LedgerRepo` interface.

## Mobile app (`apps/mobile`)

- `src/app/` holds the Expo Router routes. Tabs: Home, Transactions, **Scan** (center), Budgets, More. Household routes sit behind `Stack.Protected` until a session or demo is loaded.
- `src/state/` holds the app mode/session (`app.tsx`), the shared period selection (`period.tsx`) and the biometric app lock (`lock.tsx`).
- `src/data/` holds the `LedgerRepo` interface, `DemoRepo`, `LiveRepo`, and derivations (recurring, subscriptions, bills).
- `src/ui/` holds theme-aware primitives, finance widgets (PeriodBar, TxnRow, CategoryPicker) and charts (react-native-gifted-charts).
- `src/lib/` holds the xlsx/csv writer (no dependencies; CSV is formula-injection safe), PDF/file sharing, push opt-in and labels.

Data flow: one query (`['snapshot', mode, householdId]`) loads the household snapshot. `useLedger()` wraps it in a `Reporter` from core, and every screen computes from that, so all screens agree. Writes go through `useLedgerMutation`, which calls an RPC and then invalidates the snapshot.

## Edge Functions (`supabase/functions`)

| Function | Auth | Does |
|---|---|---|
| `receipt-scan` | user JWT | Takes uploaded receipt paths, calls Claude vision, validates, categorizes (household rules first), reconciles, finds match candidates, returns a draft. Nothing is saved until the user confirms |
| `email-oauth` | signed state | Starts OAuth for the *signed-in* user's own mailbox; exchanges the code; stores the encrypted refresh token |
| `email-sync` | cron secret or user JWT | Incremental, paginated sync per connection; classifies, extracts, dedupes, imports or queues for review; idempotent on message ID + attachment hash; retries with backoff; marks `needs_reauth` on revoked tokens |
| `ledger-ai` | user JWT | Claude with tool use over the deterministic query layer; answers cite transaction IDs |
| `scheduled-jobs` | cron secret | Recurring detection, bill calendar (upcoming/paid/missed + reminders), budget threshold alerts, price-increase alerts, weekly/monthly summaries. Uses shared transactions only |
| `account` | user JWT | Data export, account deletion |

Each external dependency has a clearly labeled simulated adapter (`simulated.ts`, `simulatedReceipt`). Tests and keyless environments still exercise the full pipeline, and the UI always shows when data is simulated.

## Testing

| Layer | Tool | Count |
|---|---|---|
| Core engine | vitest | 74 |
| Mobile units | vitest | 7 |
| Database / RLS / RPC | node:test on real Postgres | 31 |
| Edge Functions end-to-end | Deno + PostgREST + Postgres | 3 suites |
| UI smoke | Playwright against the web export (every screen, light + dark, add-expense flow) | manual script |
