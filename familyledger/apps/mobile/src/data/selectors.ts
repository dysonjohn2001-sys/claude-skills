import { Reporter, type Transaction } from '@familyledger/core';
import { useMemo } from 'react';
import { useSnapshot } from '@/state/app';
import type { CategoryRow, MemberRow, Snapshot } from './types';

export interface Ledger {
  snap: Snapshot;
  reporter: Reporter;
  category: (id: string | null | undefined) => CategoryRow | undefined;
  categoryName: (id: string | null | undefined) => string;
  rootOf: (id: string | null | undefined) => CategoryRow | undefined;
  member: (id: string | null | undefined) => MemberRow | undefined;
  txn: (id: string) => Transaction | undefined;
  canWrite: boolean;
  canManage: boolean;
}

export function buildLedger(snap: Snapshot): Ledger {
  const cats = new Map(snap.categories.map((c) => [c.id, c]));
  const members = new Map(snap.members.map((m) => [m.id, m]));
  const txns = new Map(snap.transactions.map((t) => [t.id, t]));
  const rootOf = (id: string | null | undefined) => {
    let c = id ? cats.get(id) : undefined;
    while (c?.parentId) c = cats.get(c.parentId) ?? c;
    return c;
  };
  return {
    snap,
    reporter: new Reporter(snap.transactions, snap.categories, snap.members, snap.privateContributions),
    category: (id) => (id ? cats.get(id) : undefined),
    categoryName: (id) => {
      if (!id) return 'Uncategorized';
      const c = cats.get(id);
      if (!c) return id === 'private' ? 'Private (totals only)' : 'Uncategorized';
      const p = c.parentId ? cats.get(c.parentId) : undefined;
      return p ? `${p.name} › ${c.name}` : c.name;
    },
    rootOf,
    member: (id) => (id ? members.get(id) : undefined),
    txn: (id) => txns.get(id),
    canWrite: snap.me.role !== 'dependent',
    canManage: snap.me.role === 'owner' || snap.me.role === 'admin',
  };
}

export function useLedger() {
  const q = useSnapshot();
  const ledger = useMemo(() => (q.data ? buildLedger(q.data) : null), [q.data]);
  return { ...q, ledger };
}

export const KIND_LABEL: Record<Transaction['kind'], string> = {
  purchase: 'Expense',
  refund: 'Refund',
  income: 'Income',
  transfer: 'Transfer',
  reimbursement: 'Reimbursement',
  loan_principal: 'Loan principal',
  interest: 'Interest',
  savings_contribution: 'Savings',
  investment_contribution: 'Investment',
  credit_card_payment: 'Card payment',
};
