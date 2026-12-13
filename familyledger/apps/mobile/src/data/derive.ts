import { addDays, billStatus, detectRecurring, type Charge, type Transaction } from '@familyledger/core';
import type { BillRow, RecurringRow } from './types';

const SUBSCRIPTION_HINT = /netflix|spotify|hulu|disney|apple|icloud|youtube|prime|xbox|playstation|peacock|paramount|audible|adobe|microsoft|dropbox|gym|fitness/i;

/** Recurring series from shared, posted purchases (private spending never feeds household automation). */
export function deriveRecurring(transactions: readonly Transaction[], today: string, statuses: Record<string, { status: RecurringRow['status']; isSubscription?: boolean }> = {}): RecurringRow[] {
  const charges: Charge[] = transactions
    .filter((t) => t.kind === 'purchase' && t.status === 'posted' && t.visibility === 'shared' && t.merchantName && t.date >= addDays(today, -400))
    .map((t) => ({ id: t.id, merchantName: t.merchantName!, amount: t.amount, date: t.date, paymentLast4: t.paymentLast4 }));
  return detectRecurring(charges, today).map((s) => {
    const id = `${s.merchantKey}|${s.frequency}`;
    const st = statuses[id];
    return {
      id,
      merchantName: s.merchantName,
      merchantKey: s.merchantKey,
      frequency: s.frequency,
      expectedAmount: s.expectedAmount,
      lastAmount: s.lastAmount,
      previousAmount: s.previousAmount,
      lastDate: s.lastDate,
      nextExpectedDate: s.nextExpectedDate,
      isSubscription: st?.isSubscription ?? (SUBSCRIPTION_HINT.test(s.merchantName) && (s.amountStable || !!s.priceIncrease)),
      status: st?.status ?? 'predicted',
      priceIncreasePct: s.priceIncrease?.pct ?? null,
      annualizedCost: s.annualizedCost,
    };
  });
}

/** Scheduled bills for the next ~5 weeks plus recent ones; these are never transactions. */
export function deriveBills(recurring: RecurringRow[], transactions: readonly Transaction[], today: string, overrides: Record<string, BillRow['status']> = {}): BillRow[] {
  const bills: BillRow[] = [];
  for (const r of recurring) {
    if (r.status === 'dismissed' || r.status === 'ended') continue;
    for (const due of [r.lastDate, r.nextExpectedDate]) {
      if (due < addDays(today, -35) || due > addDays(today, 35)) continue;
      const id = `${r.id}|${due}`;
      const paid = transactions.find((t) => t.kind === 'purchase' && t.status === 'posted' && t.merchantName === r.merchantName && t.date >= addDays(due, -10) && t.date <= addDays(due, 7));
      const auto = billStatus(due, r.frequency, today, !!paid);
      const status: BillRow['status'] = overrides[id] ?? (paid ? 'paid' : auto.status === 'missed' ? 'missed' : 'upcoming');
      bills.push({ id, payee: r.merchantName, amountDue: r.expectedAmount, dueDate: due, status, recurringId: r.id, paidTransactionId: paid?.id ?? null });
    }
  }
  return bills.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}
