# Roadmap

## Next (needs your credentials, no new code expected)
1. Create the Supabase project and run the backend checklist in [DEPLOYMENT.md](DEPLOYMENT.md#6-backend-release-checklist).
2. Add `ANTHROPIC_API_KEY`; scan 10–20 real receipts and tune categorization rules from what you see.
3. Connect Gmail and Outlook for John and Kayla as test users; review the first import in the approval inbox.
4. Development build on iPhone and iPad; enable push.
5. TestFlight for the family.

## Soon
- **Bank and card feeds (Plaid).** `financial_accounts.plaid_account_id` and the `bank` source type are already in the schema, and dedupe already treats `bank_transaction_id` as a strong identifier. This needs a Plaid account (paid in production) and your approval before any real account is connected.
- Maestro end-to-end flows on device (sign-in, scan, review, budget alert).
- Receipt thumbnails in the receipt library via short-lived signed URLs.
- Hidden notification previews option (lock screen).
- Exact local-time scheduling for daily jobs across DST.
- Savings goals screen (`savings_goals` table exists).

## Later
- Shared shopping lists from receipt line items.
- Year-end tax packet (charitable giving, child care, medical).
- Apple Wallet / Apple Card statement import (CSV/OFX).
- Widgets: today's allowance, upcoming bills.
- Multi-currency (schema stores `currency`; the engine assumes USD).
