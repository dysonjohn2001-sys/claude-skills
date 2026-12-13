# FamilyLedger — mobile app

Expo SDK 58 · React Native 0.88 · Expo Router · TanStack Query · TypeScript.

```bash
npm run start          # from this folder (or `npm run mobile` from familyledger/)
npm test               # vitest: exports, recurring derivation
npm run lint           # eslint (expo config)
npx tsc --noEmit
```

- Routes: `src/app/` (tabs in `src/app/(tabs)/`)
- Data: `src/data/` (`DemoRepo` on-device, `LiveRepo` Supabase)
- UI kit: `src/ui/` · Theme: `src/theme/` · State: `src/state/`

Real devices need a development build; see [../../SETUP.md §7](../../SETUP.md#7-test-on-your-iphone--ipad). Project-wide docs live in [`familyledger/`](../../README.md).
