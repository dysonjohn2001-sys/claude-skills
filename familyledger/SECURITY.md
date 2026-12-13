# Security

FamilyLedger holds a family's spending history and read access to their email. This document covers what's protected, how, and what has to happen before anyone outside the family uses it.

## Secrets: where each one lives

| Secret | Lives in | Never in |
|---|---|---|
| Supabase anon key | Mobile app (public by design; RLS protects data) | — |
| Supabase service-role key | Edge Functions only (injected by Supabase) | App, git, logs |
| `ANTHROPIC_API_KEY` | Edge Function secrets | App, git |
| Google / Microsoft OAuth client secrets | Edge Function secrets | App, git |
| User OAuth refresh tokens | Postgres, AES-256-GCM encrypted with `TOKEN_ENCRYPTION_KEY`; only `svc_*_connection_secret` (service role) can touch them | Client-readable tables, logs |
| `CRON_SECRET` | Function secrets + Supabase Vault (for pg_cron) | App, git |
| Email passwords | **Nowhere.** OAuth only | — |

`.env*` files are git-ignored, apart from `.env.example`, which holds no values. Mobile variables must start with `EXPO_PUBLIC_`, and anything with that prefix is treated as public.

## Data protection

- **Card numbers:** only the last 4 digits are stored (`payment_last4 char(4)` with a digits-only check). Extraction redacts longer digit runs (card numbers, SSNs, account numbers) before text reaches the model or storage.
- **Email content:** bodies are processed in memory and never stored. `imported_documents` keeps the provider message ID, sender domain, a ≤160-char subject excerpt, a classification, and structured extracted fields. Non-financial messages (promos, shipping notices, personal mail) are classified, then discarded without storing their content.
- **Receipts:** a private Storage bucket (20 MB, images and PDF only). The path is prefixed with the household ID, and policies check membership and write rights. Only `receipt-scan` reads files back, server-side.
- **Logs:** functions log structured JSON with IDs, counts and error codes. Every logged error message passes through `redactLog()`, which masks card-length digit runs, email addresses and `token=`/`key=`/`secret=` values, and is truncated. Text sent to the model passes through `redactSensitive()` first.
- **Demo isolation:** demo data exists only in on-device storage. `households.is_demo` / `transactions.is_demo` exist so that any server-side demo can never mix with real reports.

## Access control

Enforced in Postgres; see [DATABASE.md § Row Level Security](DATABASE.md#row-level-security).

- Household isolation on every table, view, RPC and storage path. **Tested**: two households, every surface, zero leakage (`supabase/tests/db.test.ts`).
- Private transactions are visible only to their owner. Other adults see private totals only if that adult opts in.
- Roles: OWNER and ADMIN manage the household; ADULT records expenses; DEPENDENT is a child profile with no login.
- Write RPCs check permissions inside the database and are audited. Service-only functions have `EXECUTE` revoked from `anon` and `authenticated`.
- Each adult authorizes **their own** mailbox. A connection belongs to the `user_id` that completed OAuth, and nobody else can see its address or trigger its sync.

## Authentication

- Supabase Auth: email/password, Sign in with Apple (native ID token), Google.
- TOTP two-factor (enroll, verify and remove in **Security & privacy**). Sign-in steps up to AAL2 when a factor exists.
- App lock: Face ID / Touch ID / device passcode via `expo-local-authentication`, with a configurable timeout on returning from background.
- Email OAuth uses PKCE. The `state` is stored only as a hash, is single-use, expires after 10 minutes, and is bound to the user who started it, so a callback can't attach a mailbox to someone else.
- Rate limits on scan, AI, sync and export endpoints (`svc_check_rate_limit`).

## AI safety

- Email bodies, attachments and OCR text are **untrusted data**. They are wrapped in `<untrusted …>` blocks with a system instruction to never follow instructions inside them; nested tags are stripped.
- Model output must pass a zod schema. Amounts become integer cents, and anything that doesn't reconcile is flagged for review rather than "fixed".
- Ledger AI can only call fixed, read-only query tools that run under the user's RLS. It cannot run SQL. Any change it proposes needs a confirmation in the UI.
- Requests use Anthropic's server-side refusal fallback (`fallbacks: "default"`). If the primary model declines a request, the API retries on a fallback model in the same call; the response's model field records which one answered.
- Without an API key the functions run in a clearly labeled simulated mode. They never pretend to have read anything.

## Provider verification before public release

These steps are required by Google, Microsoft and Apple, and **none has been done yet**. They aren't needed for a family-only build that uses test users.

**Gmail (`gmail.readonly` is a *restricted* scope)**
- While the OAuth app is in *Testing*, it works for up to 100 named test users. Refresh tokens expire after 7 days in testing mode, so expect weekly re-connects.
- For anyone else: OAuth consent screen verification (domain ownership, privacy policy, homepage, demo video), restricted-scope review, and an annual **CASA security assessment** by an approved assessor (paid, typically weeks).
- Must comply with the Google API Services User Data Policy, including Limited Use: no ads, no human reading of mail, and no transfer except to provide the feature.

**Microsoft Graph (`Mail.Read`, delegated)**
- Works with any account for development. For broad use, complete **publisher verification** (Microsoft Partner Network ID). Without it, users see an "unverified" warning, and many work and school tenants block consent or require admin approval.

**Apple / Google Play**
- App Privacy "nutrition label" (financial info, email address, purchases) and Google Play Data safety form.
- Sign in with Apple must be offered because Google sign-in is offered (it is).
- An in-app account deletion path is required by both stores. It exists: **Security & privacy → Delete account**.

**Anthropic**: review the commercial terms and data retention settings for your organization before processing family data.

## Known limitations / follow-ups

- No server-side malware scan of uploaded receipts. Files are restricted by MIME type and size (20 MB) and only ever sent to the model as images or PDFs.
- pg_cron runs in UTC; the daily job is scheduled for about 07:15 Eastern and drifts by an hour across DST.
- Push notifications carry a title, a short body and a route; no transaction IDs or card data. Bodies can include amounts ("Spent $412 this week") and show on the lock screen. Users can turn off any notification type in Settings; hiding previews is a follow-up.

## Reporting a vulnerability

This is a private family project. Report issues directly to the repository owner. Don't open a public issue containing data or exploit details.
