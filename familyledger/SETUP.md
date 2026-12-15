# Setup

Covers local development, connecting a Supabase project, the three external integrations (Anthropic, Gmail, Outlook), and testing on a real iPhone/iPad. For store builds see [DEPLOYMENT.md](DEPLOYMENT.md).

## 1. Prerequisites

- Node 22+ and npm 10+
- Xcode 26+ with an iOS simulator (Mac only), and/or Android Studio with an emulator
- For the database tests: PostgreSQL 15+ running locally
- For the Edge Function tests: [Deno 2](https://deno.com) and [PostgREST 12+](https://postgrest.org)
- For a real backend: a [Supabase](https://supabase.com) account and the Supabase CLI (`npm i -g supabase`)

## 2. Run locally (demo mode)

Quickest look, in a browser: `npm install`, then `npm run web` (opens http://localhost:8081).

`npm run build:web` makes a static copy in `apps/mobile/dist` that runs from any folder or static host (it uses whatever `apps/mobile/.env` points at; with no `.env` it is demo-only). Add `--inline-fonts` to the `portable-web.mjs` step for hosts that block font files.

```bash
cd familyledger
npm install
npm run mobile
```

Press `i`, `a` or `w`, or scan the QR code with a **development build**; see section 7. Tap **Explore the demo household**. Demo data lives only in on-device storage and is never sent anywhere.

## 3. Run the tests

```bash
npm run test:core                       # engine: money, reports, dedupe, refunds, budgets, AI tools…
(cd apps/mobile && npm test)            # mobile: xlsx/csv export, recurring derivation
npm run typecheck && npm run lint

# Database: rebuilds a scratch DB from migrations, then tests RLS isolation, RPCs, constraints
DATABASE_ADMIN_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres npm run test:db

# Edge Functions (Deno unit tests + end-to-end through PostgREST)
cd supabase/functions && deno test -A tests/importer.test.ts && cd ../..
POSTGREST_BIN=$(which postgrest) DENO_BIN=$(which deno) node supabase/tests/run-function-integration.mjs
```

The database tests use a stub of Supabase's `auth`/`storage` schemas (`supabase/tests/local-supabase-stubs.sql`), so plain Postgres is enough.

## 4. Create the Supabase project

Tested end to end on 2026-12-15 against a local copy of the Supabase stack (Postgres 17, Auth, Storage, Edge Runtime): all migrations apply, and sign-up → email confirmation → household → transaction → receipt scan → email import → Ledger AI → scheduled jobs → export all worked. Run every command below from the `familyledger/` folder. `npx supabase` downloads the CLI on first use, so there's nothing to install.

**Part A — database and sign-in (about 15 minutes).** This is enough to use the app with real data.

1. **Create the project.** At supabase.com → New project. Pick a US East region. Save the **database password** in your password manager; step 3 asks for it.
2. **Log the CLI in and link the project.** The project ref is the random word in your project URL (`https://<project-ref>.supabase.co`).
   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>
   ```
3. **Create the tables, security rules and functions.**
   ```bash
   npx supabase db push
   ```
   It lists the 7 migrations and asks to apply them. Answer `Y`. Do **not** run `supabase/seed.sql` here: it's a local-only demo seed with fictional logins.
4. **Auth settings** (dashboard → Authentication):
   - *URL Configuration* → Site URL: `http://localhost:8081` while you test on the web; change it to `familyledger://` once you use the phone app.
   - *URL Configuration* → Redirect URLs, add all of: `http://localhost:8081/auth-callback`, `http://localhost:8081/reset-password`, `familyledger://auth-callback`, `familyledger://reset-password`, `exp://**`.
   - *Sign In / Providers* → Email: leave **Confirm email** on. Minimum password length 10.
   - *Multi-Factor* → enable **TOTP**.
5. **Connect the app.** Dashboard → Project Settings → API Keys. Copy the **Publishable key** (`sb_publishable_…`; older projects call it the *anon* key). Create `apps/mobile/.env`:
   ```
   EXPO_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_...
   ```
   The publishable key is meant to be public; Row Level Security protects the data. **Never** put the *secret* / *service_role* key in this file.
6. **Try it on the web.** `npm run web` opens http://localhost:8081. Tap **Sign in or create account → Create account**, confirm the email Supabase sends, then create your household. Default categories (including Jaden, Kamya and Baseball) are created for you.

Receipt scanning, email import, Ledger AI and the daily jobs need Part B. Until then those screens say the feature "isn't set up on the server yet".

**Part B — server functions (about 10 minutes).**

7. **Server secrets.** These live only on Supabase:
   ```bash
   npx supabase secrets set \
     TOKEN_ENCRYPTION_KEY=$(openssl rand -base64 32) \
     CRON_SECRET=$(openssl rand -hex 32) \
     OAUTH_REDIRECT_URL=https://<project-ref>.supabase.co/functions/v1/email-oauth/callback \
     APP_REDIRECT_URL=familyledger://email-connected
   npx supabase secrets list       # shows names only; copy CRON_SECRET's value from your terminal history for step 9
   ```
   Back up `TOKEN_ENCRYPTION_KEY` in your password manager too. If it's lost, every mailbox has to reconnect.
8. **Deploy the functions.**
   ```bash
   node supabase/scripts/sync-core.mjs
   npx supabase functions deploy receipt-scan ledger-ai account
   npx supabase functions deploy email-oauth email-sync scheduled-jobs --no-verify-jwt
   ```
   The three `--no-verify-jwt` functions check callers themselves: the OAuth callback uses a single-use hashed state, and the cron jobs need `x-cron-secret`. Without `ANTHROPIC_API_KEY` or Gmail/Outlook keys they run in clearly labeled **simulated** mode; sections 5 and 6 turn them on for real.
9. **Background jobs.** Dashboard → Database → Extensions: enable `pg_cron` and `pg_net`. Then in the SQL Editor, create the two Vault secrets shown at the top of `supabase/cron.sql` (your project URL, and the same `CRON_SECRET` as step 7), and run the rest of that file. Email sync then runs every 30 minutes and bills/budget alerts daily.

Check: Dashboard → Storage shows a private `receipts` bucket, and Edge Functions lists six functions.

**For the web:** while Site URL is `http://localhost:8081`, confirmation and password-reset emails open the web app. When you move to the phone app, set Site URL to `familyledger://`.

### Apple and Google sign-in

- **Apple:** in the Apple Developer portal, enable *Sign in with Apple* for the bundle ID (`app.familyledger.mobile`; change it to your own). In Supabase → Auth → Providers → Apple, add the bundle ID as an authorized client ID. The app uses native Apple sign-in with an ID token, so no web redirect is needed.
- **Google:** create an OAuth client in Google Cloud. In Supabase → Auth → Providers → Google, add the client ID and secret, then add `familyledger://auth-callback` to the allowed redirects. This is a separate client from the Gmail import client.

## 5. Anthropic (Claude) — receipts, email extraction, Ledger AI

1. Create an API key in the Anthropic Console.
2. `supabase secrets set ANTHROPIC_API_KEY=<key>`. It lives only on the server; the app never sees it.
3. Optional: `ANTHROPIC_MODEL` (default `claude-opus-5-5`). Requests enable Anthropic's server-side refusal fallback.

Without a key, the functions run in **simulated mode**. Receipts return a fixed sample marked "Simulated", and Ledger AI answers only by keyword routing. The app labels both clearly.

## 6. Email import

Every adult connects **their own** mailbox and approves access themselves. FamilyLedger never asks for or stores an email password. Refresh tokens are encrypted with `TOKEN_ENCRYPTION_KEY`.

### Gmail

1. Google Cloud Console → create a project → enable the **Gmail API**.
2. OAuth consent screen: External; add your family's addresses as **test users** while the app is in testing.
3. Credentials → **OAuth client ID → Web application**. Authorized redirect URI: `https://<project-ref>.supabase.co/functions/v1/email-oauth/callback`.
4. `supabase secrets set GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=…`
5. Scope requested: `gmail.readonly` (plus `openid email`). This is a **restricted scope**; see [SECURITY.md § Provider verification](SECURITY.md#provider-verification-before-public-release) before anyone outside your test-user list connects.

### Outlook / Microsoft 365

1. Entra admin center → App registrations → New. Supported accounts: *Personal and work/school*.
2. Redirect URI (Web): the same callback URL as above.
3. Certificates & secrets → new client secret.
4. API permissions (delegated): `offline_access`, `User.Read`, `Mail.Read`.
5. `supabase secrets set MICROSOFT_CLIENT_ID=… MICROSOFT_CLIENT_SECRET=… MICROSOFT_TENANT=common`

In the app: **More → Email import → Connect**. Choose a lookback window, the default visibility for imports, and what happens to imported data if you disconnect.

### Bank accounts

Not connected. The schema has a `plaid_account_id` column reserved for a future Plaid integration; see [ROADMAP.md](ROADMAP.md). Connecting a real bank needs your explicit go-ahead.

## 7. Test on your iPhone / iPad

Expo Go can't run this app's native modules (Apple sign-in, Face ID config, notifications), so use a **development build**:

```bash
npm i -g eas-cli
cd apps/mobile
eas login
eas init                                   # creates the EAS project; writes extra.eas.projectId
eas device:create                          # register your iPhone/iPad (opens a link to install a profile)
eas build --profile development --platform ios
```

Install the build from the link EAS prints, then run `npx expo start --dev-client` and scan the QR code. On a Mac with a cable you can instead use `npx expo run:ios --device`.

iPad: the app supports tablets (`supportsTablet: true`). On wide screens, content uses a max width and multi-column grids.

Push notifications need the EAS project ID from `eas init`, then **Settings → Push notifications** in the app. In-app notifications work without push.
