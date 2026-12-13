// GENERATED from packages/core/src/ledger.ts by supabase/scripts/sync-core.mjs — do not edit.
import type { Cents } from './money.ts';
import { sum } from './money.ts';
import type { Allocation, Transaction, TransactionKind } from './types.ts';

/**
 * Two reporting lenses (both required by the spec):
 *  - consumption: what the household actually consumed. Purchases + interest − refunds.
 *    Card payments, transfers, principal, savings and investments are excluded.
 *  - cash outflow: money that left household accounts. Purchases paid directly
 *    (not on a credit card), credit card payments, principal, interest, minus direct refunds.
 *    Savings/investment contributions are reported separately because they stay household wealth.
 */
export const CONSUMPTION_SIGN: Record<TransactionKind, -1 | 0 | 1> = {
  purchase: 1,
  interest: 1,
  refund: -1,
  income: 0,
  transfer: 0,
  reimbursement: 0,
  loan_principal: 0,
  savings_contribution: 0,
  investment_contribution: 0,
  credit_card_payment: 0,
};

export function isCountable(t: Pick<Transaction, 'status'>): boolean {
  return t.status !== 'canceled';
}

/** Signed consumption impact of a transaction (positive = spending). */
export function consumptionAmount(t: Transaction): Cents {
  if (!isCountable(t)) return 0;
  return CONSUMPTION_SIGN[t.kind] * t.amount;
}

/** Signed consumption impact of one allocation. */
export function allocationConsumption(t: Transaction, a: Allocation): Cents {
  if (!isCountable(t)) return 0;
  return CONSUMPTION_SIGN[t.kind] * a.amount;
}

export function cashOutflowAmount(t: Transaction): Cents {
  if (!isCountable(t)) return 0;
  const onCard = t.paymentAccountType === 'credit_card';
  switch (t.kind) {
    case 'purchase':
      return onCard ? 0 : t.amount; // card purchases leave cash when the card is paid
    case 'refund':
      return onCard ? 0 : -t.amount;
    case 'credit_card_payment':
    case 'loan_principal':
    case 'interest':
      return t.amount;
    default:
      return 0;
  }
}

export function incomeAmount(t: Transaction): Cents {
  return isCountable(t) && t.kind === 'income' ? t.amount : 0;
}

export function savingsAmount(t: Transaction): Cents {
  if (!isCountable(t)) return 0;
  return t.kind === 'savings_contribution' || t.kind === 'investment_contribution' ? t.amount : 0;
}

export interface LedgerIssue {
  transactionId: string;
  code:
    | 'allocations_do_not_reconcile'
    | 'negative_amount'
    | 'refund_without_original'
    | 'refund_exceeds_original'
    | 'refund_of_non_purchase';
  message: string;
}

/** Every transaction's allocations must sum to its total. */
export function validateTransaction(t: Transaction): LedgerIssue[] {
  const issues: LedgerIssue[] = [];
  if (t.amount < 0) {
    issues.push({ transactionId: t.id, code: 'negative_amount', message: 'Amounts are stored positive; direction comes from kind' });
  }
  const allocated = sum(t.allocations.map((a) => a.amount));
  if (t.allocations.length > 0 && allocated !== t.amount) {
    issues.push({
      transactionId: t.id,
      code: 'allocations_do_not_reconcile',
      message: `Allocations total ${allocated} but transaction is ${t.amount}`,
    });
  }
  return issues;
}

/** Refund bookkeeping: remaining refundable balance per purchase, partial and full refunds. */
export function refundSummary(transactions: readonly Transaction[]): {
  byPurchase: Map<string, { original: Cents; refunded: Cents; remaining: Cents; fullyRefunded: boolean }>;
  issues: LedgerIssue[];
} {
  const byId = new Map(transactions.map((t) => [t.id, t]));
  const byPurchase = new Map<string, { original: Cents; refunded: Cents; remaining: Cents; fullyRefunded: boolean }>();
  const issues: LedgerIssue[] = [];
  for (const t of transactions) {
    if (t.kind !== 'refund' || !isCountable(t)) continue;
    if (!t.refundOfId) continue; // unlinked refunds are allowed (still reduce consumption)
    const original = byId.get(t.refundOfId);
    if (!original) {
      issues.push({ transactionId: t.id, code: 'refund_without_original', message: 'Linked purchase not found' });
      continue;
    }
    if (original.kind !== 'purchase') {
      issues.push({ transactionId: t.id, code: 'refund_of_non_purchase', message: 'Refunds must reference a purchase' });
      continue;
    }
    const entry = byPurchase.get(original.id) ?? { original: original.amount, refunded: 0, remaining: original.amount, fullyRefunded: false };
    entry.refunded += t.amount;
    entry.remaining = entry.original - entry.refunded;
    entry.fullyRefunded = entry.remaining <= 0;
    if (entry.remaining < 0) {
      issues.push({ transactionId: t.id, code: 'refund_exceeds_original', message: 'Refunds exceed the original purchase' });
    }
    byPurchase.set(original.id, entry);
  }
  return { byPurchase, issues };
}

/** Validate a proposed refund before saving. */
export function canRefund(original: Transaction, existingRefunds: readonly Transaction[], amount: Cents): { ok: boolean; remaining: Cents; reason?: string } {
  if (original.kind !== 'purchase') return { ok: false, remaining: 0, reason: 'Only purchases can be refunded' };
  if (amount <= 0) return { ok: false, remaining: original.amount, reason: 'Refund must be positive' };
  const refunded = sum(existingRefunds.filter((r) => r.refundOfId === original.id && isCountable(r)).map((r) => r.amount));
  const remaining = original.amount - refunded;
  if (amount > remaining) return { ok: false, remaining, reason: `Only ${remaining} remains refundable` };
  return { ok: true, remaining: remaining - amount };
}

