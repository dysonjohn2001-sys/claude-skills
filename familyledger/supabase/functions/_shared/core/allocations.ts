// GENERATED from packages/core/src/allocations.ts by supabase/scripts/sync-core.mjs — do not edit.
import { allocateProportionally, assertCents, sum, type Cents } from './money.ts';
import type { Allocation, LineItem } from './types.ts';

export interface ReceiptTotals {
  lineItems: Pick<LineItem, 'id' | 'amount' | 'discount' | 'categoryId' | 'forMemberId'>[];
  orderDiscount?: Cents; // positive number reducing the total
  tax?: Cents;
  shipping?: Cents;
  tip?: Cents;
  fees?: Cents;
  total: Cents;
}

export interface ReconciliationResult {
  ok: boolean;
  computedTotal: Cents;
  statedTotal: Cents;
  difference: Cents; // stated - computed
  itemsSubtotal: Cents;
  messages: string[];
}

/** Check that items − discounts + tax + shipping + tip + fees equals the stated total, exactly. */
export function reconcileReceipt(r: ReceiptTotals): ReconciliationResult {
  const itemsSubtotal = sum(r.lineItems.map((li) => li.amount - (li.discount ?? 0)));
  const computedTotal =
    itemsSubtotal - (r.orderDiscount ?? 0) + (r.tax ?? 0) + (r.shipping ?? 0) + (r.tip ?? 0) + (r.fees ?? 0);
  const difference = r.total - computedTotal;
  const messages: string[] = [];
  if (difference !== 0) {
    messages.push(
      `Receipt does not reconcile: line items and charges add to ${computedTotal} but the stated total is ${r.total} (difference ${difference}).`,
    );
  }
  for (const li of r.lineItems) {
    if (li.amount < 0) messages.push(`Line item ${li.id} has a negative amount; record returns as refunds.`);
  }
  return { ok: difference === 0 && messages.length === 0, computedTotal, statedTotal: r.total, difference, itemsSubtotal, messages };
}

/**
 * Turn a receipt's line items into allocations. Order-level discount, tax, shipping, tip and
 * fees are spread across items in proportion to their net amount. Any rounding residue (and any
 * unreconciled difference the user accepted) lands deterministically via largest remainder,
 * so the allocations always sum to the stated total.
 */
export function allocateReceipt(
  transactionId: string,
  r: ReceiptTotals,
  makeId: (index: number) => string = (i) => `${transactionId}-a${i}`,
): Allocation[] {
  assertCents(r.total, 'total');
  if (r.lineItems.length === 0) {
    return [{ id: makeId(0), transactionId, amount: r.total, categoryId: null, forMemberId: null, projectId: null }];
  }
  const nets = r.lineItems.map((li) => Math.max(0, li.amount - (li.discount ?? 0)));
  const parts = allocateProportionally(r.total, nets);
  // Merge items that share category + member to keep allocations compact.
  const merged = new Map<string, Allocation>();
  r.lineItems.forEach((li, i) => {
    const key = `${li.categoryId ?? ''}|${li.forMemberId ?? ''}`;
    const existing = merged.get(key);
    if (existing) existing.amount += parts[i]!;
    else
      merged.set(key, {
        id: makeId(merged.size),
        transactionId,
        amount: parts[i]!,
        categoryId: li.categoryId ?? null,
        forMemberId: li.forMemberId ?? null,
        projectId: null,
      });
  });
  return [...merged.values()];
}

/** Scale an allocation set to a new total (used for partial refunds and amount edits). */
export function scaleAllocations(
  allocations: readonly Allocation[],
  newTotal: Cents,
  transactionId: string,
  makeId: (index: number) => string = (i) => `${transactionId}-a${i}`,
): Allocation[] {
  const parts = allocateProportionally(newTotal, allocations.map((a) => Math.abs(a.amount)));
  return allocations.map((a, i) => ({ ...a, id: makeId(i), transactionId, amount: parts[i]! }));
}

/** Validate a user-edited split: every cent accounted for, no negative slices. */
export function validateSplit(total: Cents, allocations: readonly Pick<Allocation, 'amount'>[]): { ok: boolean; unallocated: Cents; message?: string } {
  if (allocations.some((a) => a.amount < 0)) return { ok: false, unallocated: 0, message: 'Split amounts cannot be negative' };
  const allocated = sum(allocations.map((a) => a.amount));
  const unallocated = total - allocated;
  if (unallocated !== 0) {
    return { ok: false, unallocated, message: unallocated > 0 ? `${unallocated} still unallocated` : `Over-allocated by ${-unallocated}` };
  }
  return { ok: true, unallocated: 0 };
}

/** Collapse allocations to a single default allocation. */
export function singleAllocation(transactionId: string, amount: Cents, categoryId: string | null, forMemberId: string | null = null): Allocation[] {
  return [{ id: `${transactionId}-a0`, transactionId, amount, categoryId, forMemberId, projectId: null }];
}
