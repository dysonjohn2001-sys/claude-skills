# Setup

Covers local development, connecting a Supabase project, the three external integrations (Anthropic, Gmail, Outlook), and testing on a real iPhone/iPad. For store builds see [DEPLOYMENT.md](DEPLOYMENT.md).

## 1. Prerequisites

- Node 22+ and npm 10+
- Xcode 26+ with an iOS simulator (Mac only), and/or Android Studio with an emulator
- For the database tests: PostgreSQL 15+ running locally
- For the Edge Function tests: [Deno 2](https://deno.com) and [PostgREST 12+](https://postgrest.org)
- For a real backend: a [Supabase](https://supabase.com) account and the Supabase CLI (`npm i -g supabase`)

## 2. Run locally (demo mode)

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

1. Create a project at supabase.com. Pick a US region; the app's timezone is America/New_York.
2. Link and push the schema:
   ```bash
   cd familyledger
   supabase link --project-ref <project-ref>
   supabase db push                     # applies supabase/migrations in order
   psql "$(supabase db url)" -f supabase/seed.sql   # category templates only
   ```
3. Copy **Project URL** and the **anon** key (Settings → API) into `apps/mobile/.env`:
   ```
   EXPO_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
   EXPO_PUBLIC_SUPABASE_ANON_KEY=<anon key>
   ```
   **Never** put the service-role key in the app. It belongs only to Edge Functions, where Supabase injects it automatically.
4. Configure Auth (Authentication → URL Configuration):
   - Site URL: `familyledger://`
   - Redirect URLs: `familyledger://auth-callback`, `familyledger://reset-password`, plus `exp://**` for Expo Go/dev clients during development.
   - Enable **MFA → TOTP** (Authentication → Multi-Factor).
5. Storage: the migrations create the private `receipts` bucket and its policies. Confirm it exists and is **not** public.
6. Generate the server secrets and set them:
   ```bash
   supabase secrets set \
     TOKEN_ENCRYPTION_KEY=$(openssl rand -base64 32) \
     CRON_SECRET=$(openssl rand -hex 32) \
     OAUTH_REDIRECT_URL=https://<project-ref>.supabase.co/functions/v1/email-oauth/callback \
     APP_REDIRECT_URL=familyledger://email-connected
   ```
   Keep a copy of `CRON_SECRET`; step 8 needs it.
7. Deploy the functions:
   ```bash
   node supabase/scripts/sync-core.mjs  # copies packages/core into functions/_shared/core
   supabase functions deploy receipt-scan ledger-ai account
   supabase functions deploy email-oauth email-sync scheduled-jobs --no-verify-jwt
   ```
   The three `--no-verify-jwt` functions authenticate callers themselves: the OAuth callback uses a signed state, and the cron jobs check `x-cron-secret`.
8. Schedule background jobs: enable the `pg_cron` and `pg_net` extensions, create the two Vault secrets described at the top of `supabase/cron.sql`, then run that file in the SQL editor.

Restart the app. **Sign in / Create account** now works against your project.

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
