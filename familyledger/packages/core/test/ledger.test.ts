import { describe, expect, it } from 'vitest';
import { canRefund, cashOutflowAmount, consumptionAmount, refundSummary, validateTransaction } from '../src/ledger';
import { txn } from './helpers';

describe('accounting rules', () => {
  it('excludes transfers, card payments, principal and savings from consumption', () => {
    for (const kind of ['transfer', 'credit_card_payment', 'loan_principal', 'savings_contribution', 'investment_contribution', 'income', 'reimbursement'] as const) {
      expect(consumptionAmount(txn({ kind, amount: 1000, date: '2026-01-01' }))).toBe(0);
    }
    expect(consumptionAmount(txn({ kind: 'interest', amount: 500, date: '2026-01-01' }))).toBe(500);
  });
  it('does not double count credit card purchases and their payment', () => {
    const purchase = txn({ amount: 10_000, date: '2026-01-02', paymentAccountType: 'credit_card' });
    const payment = txn({ kind: 'credit_card_payment', amount: 10_000, date: '2026-01-25', paymentAccountType: 'bank_account' });
    expect(consumptionAmount(purchase) + consumptionAmount(payment)).toBe(10_000);
    expect(cashOutflowAmount(purchase) + cashOutflowAmount(payment)).toBe(10_000);
  });
  it('ignores canceled transactions', () => {
    expect(consumptionAmount(txn({ amount: 999, date: '2026-01-01', status: 'canceled' }))).toBe(0);
  });
  it('refunds reduce consumption and are tracked against the original', () => {
    const p = txn({ id: 'p1', amount: 9_000, date: '2026-01-01' });
    const r1 = txn({ id: 'r1', kind: 'refund', amount: 3_000, date: '2026-01-05', refundOfId: 'p1' });
    const r2 = txn({ id: 'r2', kind: 'refund', amount: 6_000, date: '2026-01-09', refundOfId: 'p1' });
    expect(consumptionAmount(p) + consumptionAmount(r1)).toBe(6_000);
    const s = refundSummary([p, r1, r2]);
    expect(s.byPurchase.get('p1')).toMatchObject({ refunded: 9_000, remaining: 0, fullyRefunded: true });
    expect(s.issues).toEqual([]);
    expect(canRefund(p, [r1], 6_001).ok).toBe(false);
    expect(canRefund(p, [r1], 6_000)).toEqual({ ok: true, remaining: 0 });
  });
  it('flags allocations that do not reconcile', () => {
    const t = txn({ id: 'x', amount: 1000, date: '2026-01-01', allocations: [{ id: 'a', transactionId: 'x', amount: 600, categoryId: null, forMemberId: null, projectId: null }] });
    expect(validateTransaction(t)[0]?.code).toBe('allocations_do_not_reconcile');
  });
});
