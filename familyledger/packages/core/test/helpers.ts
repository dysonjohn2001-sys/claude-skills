import type { Transaction } from '../src/types';
let n = 0;
export function txn(p: Partial<Transaction> & { amount: number; date: string }): Transaction {
  const id = p.id ?? `t${++n}`;
  return {
    id,
    householdId: 'h1',
    kind: 'purchase',
    status: 'posted',
    currency: 'USD',
    merchantName: 'Store',
    paidByMemberId: 'm1',
    visibility: 'shared',
    paymentAccountType: 'credit_card',
    source: 'manual',
    allocations: p.allocations ?? [{ id: `${id}-a0`, transactionId: id, amount: p.amount, categoryId: (p as { cat?: string }).cat ?? 'groceries', forMemberId: null, projectId: null }],
    ...p,
  } as Transaction;
}
