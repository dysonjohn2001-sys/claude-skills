# Deployment

Nothing here has been run yet. Deploying, publishing to a store, or anything that costs money (Apple Developer Program $99/yr, Google Play $25 once, Supabase/Anthropic usage) needs the owner's explicit go-ahead.

## 0. Before the first build

1. **Pick your identifiers.** `apps/mobile/app.json` ships with the placeholder bundle ID and package `app.familyledger.mobile`. Change both to something you own (e.g. `com.<yourdomain>.familyledger`) **before** the first store build; they can't be changed after release.
2. **Production Supabase.** Follow [SETUP.md §4–6](SETUP.md#4-create-the-supabase-project) on a separate production project. Turn on Point-in-Time Recovery or daily backups, and enable leaked-password protection.
3. **App env for builds.** Store public values as EAS environment variables rather than committing `.env`:
   ```bash
   cd apps/mobile
   eas env:create --name EXPO_PUBLIC_SUPABASE_URL --value https://<ref>.supabase.co --environment production --visibility plaintext
   eas env:create --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value <anon> --environment production --visibility plaintext
   ```
   Server secrets never go to EAS; they stay in `supabase secrets`.

## 1. Development builds (your own devices)

```bash
npm i -g eas-cli && cd apps/mobile
eas login && eas init           # writes extra.eas.projectId into app.json (needed for push)
eas device:create               # register each iPhone/iPad
eas build --profile development --platform ios      # or android
npx expo start --dev-client
```

## 2. TestFlight (family beta)

```bash
eas build --profile production --platform ios
eas submit --platform ios       # uploads to App Store Connect; EAS can create the app record
```

In App Store Connect → TestFlight, add family members as **internal testers** (up to 100, no review needed). Builds appear in the TestFlight app within minutes of processing.

## 3. App Store release

In App Store Connect, complete:
- **App Privacy:** Financial Info (purchase history), Contact Info (email), User Content (receipt photos), Identifiers (user ID). All linked to the user, none used for tracking.
- **Age rating, category** (Finance), screenshots for 6.9" iPhone and 13" iPad (the app supports iPad).
- **Sign in with Apple** is implemented (required because Google sign-in is offered).
- **Account deletion** in-app: Security & privacy → Delete account.
- **Review notes:** give the reviewer a demo login on a test household, or tell them to tap *Explore the demo household*. Mention that email import uses OAuth and is optional.

Then **Submit for Review**.

## 4. Google Play

```bash
eas build --profile production --platform android    # .aab
eas submit --platform android                        # needs a Play service-account JSON (kept outside git)
```

In Play Console: create the app, complete **Data safety** (same data as above, encrypted in transit, deletion available), the content rating and target audience (not for children), then release to **Internal testing** → Closed → Production. New personal developer accounts must run a closed test with at least 12 testers for 14 days before production access.

## 5. Over-the-air updates

The profiles define `preview` and `production` channels. After `npx expo install expo-updates` and `eas update:configure`, JS-only fixes ship with `eas update --channel production`. Native changes (new modules, permissions, SDK upgrades) need a new store build.

## 6. Backend release checklist

- [ ] `supabase db push` against production. **Do not** run `seed.sql` there: it is the local-only demo seed (fictional users with a published password)
- [ ] `node supabase/scripts/sync-core.mjs` then deploy all six functions (three with `--no-verify-jwt`)
- [ ] All function secrets set (`supabase secrets list`): `TOKEN_ENCRYPTION_KEY`, `CRON_SECRET`, `OAUTH_REDIRECT_URL`, `APP_REDIRECT_URL`, and as enabled `ANTHROPIC_API_KEY`, `GOOGLE_*`, `MICROSOFT_*`
- [ ] `cron.sql` scheduled and Vault secrets created
- [ ] Auth redirect URLs, Apple/Google providers, TOTP MFA enabled
- [ ] Gmail/Outlook verification status checked against [SECURITY.md](SECURITY.md#provider-verification-before-public-release) for your intended users
- [ ] Back up `TOKEN_ENCRYPTION_KEY` somewhere safe. Losing it means every mailbox must reconnect.
