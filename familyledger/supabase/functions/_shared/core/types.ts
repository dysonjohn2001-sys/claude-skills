// GENERATED from packages/core/src/types.ts by supabase/scripts/sync-core.mjs — do not edit.
import type { Cents } from './money.ts';
import type { ISODate } from './dates.ts';

/** Separate classifications required so non-consumption flows are never counted as spending. */
export type TransactionKind =
  | 'purchase'
  | 'refund'
  | 'income'
  | 'transfer'
  | 'reimbursement'
  | 'loan_principal'
  | 'interest'
  | 'savings_contribution'
  | 'investment_contribution'
  | 'credit_card_payment';

export const TRANSACTION_KINDS: readonly TransactionKind[] = [
  'purchase',
  'refund',
  'income',
  'transfer',
  'reimbursement',
  'loan_principal',
  'interest',
  'savings_contribution',
  'investment_contribution',
  'credit_card_payment',
];

export type TransactionStatus = 'pending' | 'posted' | 'canceled';
export type Visibility = 'shared' | 'private';
export type SourceType = 'manual' | 'receipt_scan' | 'email' | 'bank' | 'card' | 'import';
export type PaymentAccountType = 'credit_card' | 'debit_card' | 'bank_account' | 'cash' | 'other' | 'unknown';
export type Role = 'owner' | 'admin' | 'adult' | 'dependent';

export interface Member {
  id: string;
  displayName: string;
  role: Role;
  color?: string;
}

export interface Category {
  id: string;
  name: string;
  parentId: string | null;
  icon?: string;
  color?: string;
  /** Non-expense classes keep income/transfers/savings out of consumption totals. */
  classification: 'expense' | 'income' | 'transfer' | 'savings' | 'investment' | 'debt_principal';
}

/** A slice of a transaction. Allocations of a transaction always sum to its amount. */
export interface Allocation {
  id: string;
  transactionId: string;
  amount: Cents;
  categoryId: string | null;
  /** Who the money was spent for (may be a dependent profile). */
  forMemberId: string | null;
  projectId: string | null;
  isReimbursable?: boolean;
  isBusiness?: boolean;
  note?: string;
}

export interface LineItem {
  id: string;
  description: string;
  quantity: number;
  unitPrice: Cents;
  /** Extended price before order-level discounts/tax. */
  amount: Cents;
  discount?: Cents;
  categoryId?: string | null;
  forMemberId?: string | null;
}

export interface Transaction {
  id: string;
  householdId: string;
  kind: TransactionKind;
  status: TransactionStatus;
  /** Positive amount in minor units. Direction comes from `kind`. */
  amount: Cents;
  currency: string;
  date: ISODate;
  merchantName: string | null;
  merchantId?: string | null;
  description?: string | null;
  paidByMemberId: string | null;
  visibility: Visibility;
  paymentAccountType: PaymentAccountType;
  paymentLast4?: string | null;
  /** For refunds: the purchase being refunded. */
  refundOfId?: string | null;
  source: SourceType;
  needsReview?: boolean;
  isDemo?: boolean;
  allocations: Allocation[];
  lineItems?: LineItem[];
  tags?: string[];
}

export interface Budget {
  id: string;
  name: string;
  amount: Cents;
  period: 'monthly' | 'annual';
  categoryId?: string | null;
  memberId?: string | null;
  projectId?: string | null;
  rollover?: boolean;
  alertThresholds?: number[];
}

export interface Project {
  id: string;
  name: string;
  startDate: ISODate | null;
  endDate: ISODate | null;
  budget: Cents | null;
  memberIds: string[];
  notes?: string;
}
