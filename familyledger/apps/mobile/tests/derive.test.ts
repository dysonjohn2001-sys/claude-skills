import { addDays, type Transaction } from '@familyledger/core';
import { describe, expect, it } from 'vitest';
import { deriveBills, deriveRecurring } from '../src/data/derive';

const today = '2026-12-13';
const txn = (id: string, date: string, amount: number, merchant: string, extra: Partial<Transaction> = {}): Transaction => ({
  id, householdId: 'h', kind: 'purchase', status: 'posted', amount, currency: 'USD', date, merchantName: merchant, paidByMemberId: 'm', visibility: 'shared',
  paymentAccountType: 'credit_card', source: 'manual', allocations: [{ id: `${id}a`, transactionId: id, amount, categoryId: null, forMemberId: null, projectId: null }], ...extra,
});

describe('recurring detection on device', () => {
  const monthly = ['2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05', '2026-12-05'].map((d, i) => txn(`n${i}`, d, i < 4 ? 1549 : 1799, 'Netflix'));
  it('finds a monthly subscription and its price increase', () => {
    const [r] = deriveRecurring(monthly, today);
    expect(r).toMatchObject({ merchantName: 'Netflix', frequency: 'monthly', isSubscription: true });
    expect(r!.priceIncreasePct).toBeGreaterThan(0.15);
  });
  it('ignores private transactions (they must not leak into shared bills)', () => {
    expect(deriveRecurring(monthly.map((t) => ({ ...t, visibility: 'private' as const })), today)).toHaveLength(0);
  });
  it('schedules bills that are reminders, never transactions', () => {
    const rec = deriveRecurring(monthly, today);
    const bills = deriveBills(rec, monthly, today);
    const next = bills.find((b) => b.dueDate > today);
    expect(next?.status).toBe('upcoming');
    expect(next?.paidTransactionId).toBeNull();
    expect(next!.dueDate <= addDays(today, 40)).toBe(true);
  });
});
