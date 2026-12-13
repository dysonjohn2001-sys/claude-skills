// GENERATED from packages/core/src/dedupe.ts by supabase/scripts/sync-core.mjs — do not edit.
import { daysBetween, type ISODate } from './dates.ts';
import type { Cents } from './money.ts';
import { normalizeMerchant } from './categorize.ts';
import type { SourceType } from './types.ts';

/** One piece of evidence of a purchase (an email, a scanned receipt, a bank row, a manual entry). */
export interface SourceRecord {
  id: string;
  source: SourceType;
  merchantName: string | null;
  amount: Cents;
  date: ISODate;
  orderNumber?: string | null;
  invoiceNumber?: string | null;
  receiptNumber?: string | null;
  emailMessageId?: string | null;
  attachmentSha256?: string | null;
  bankTransactionId?: string | null;
  pendingTransactionId?: string | null; // bank: posted row referencing its pending row
  paymentLast4?: string | null;
  itemDescriptions?: string[];
}

export type MatchDecision = 'auto_link' | 'review' | 'distinct';

export interface MatchResult {
  decision: MatchDecision;
  score: number; // 0..1
  reasons: string[];
  strongIdentifier?: string;
}

function norm(id: string | null | undefined): string | null {
  if (!id) return null;
  const v = id.replace(/[^a-z0-9]/gi, '').toUpperCase();
  return v.length >= 4 ? v : null;
}

function itemOverlap(a?: string[], b?: string[]): number {
  if (!a?.length || !b?.length) return 0;
  const tok = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  const A = new Set(a.flatMap((x) => [...tok(x)]));
  const B = new Set(b.flatMap((x) => [...tok(x)]));
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / Math.max(1, Math.min(A.size, B.size));
}

function merchantSimilar(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const x = normalizeMerchant(a);
  const y = normalizeMerchant(b);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x) || x.split(' ')[0] === y.split(' ')[0];
}

/**
 * Compare two source records. Rules:
 *  - Identical strong identifiers (same message id, attachment hash, bank id, pending→posted)
 *    mean the same evidence or same purchase: auto-link.
 *  - Same order/invoice/receipt number with a similar merchant: auto-link, unless the amounts
 *    differ, which signals a split shipment / partial payment → review.
 *  - Conflicting strong identifiers (two different receipt numbers) → distinct, even if
 *    merchant, amount and date match. That's how multiple legitimate identical purchases survive.
 *  - Otherwise merchant + amount + date can at most produce a review suggestion. Never auto.
 */
export function compareRecords(a: SourceRecord, b: SourceRecord, dateWindowDays = 3): MatchResult {
  const reasons: string[] = [];
  const same = (x?: string | null, y?: string | null) => {
    const nx = norm(x);
    const ny = norm(y);
    return nx !== null && nx === ny;
  };
  const conflict = (x?: string | null, y?: string | null) => {
    const nx = norm(x);
    const ny = norm(y);
    return nx !== null && ny !== null && nx !== ny;
  };

  if (same(a.emailMessageId, b.emailMessageId)) return { decision: 'auto_link', score: 1, reasons: ['Same email message'], strongIdentifier: 'email_message_id' };
  if (same(a.attachmentSha256, b.attachmentSha256)) return { decision: 'auto_link', score: 1, reasons: ['Identical receipt file'], strongIdentifier: 'attachment_sha256' };
  if (same(a.bankTransactionId, b.bankTransactionId)) return { decision: 'auto_link', score: 1, reasons: ['Same bank transaction id'], strongIdentifier: 'bank_transaction_id' };
  if (same(a.pendingTransactionId, b.bankTransactionId) || same(b.pendingTransactionId, a.bankTransactionId)) {
    return { decision: 'auto_link', score: 1, reasons: ['Posted transaction replaces its pending version'], strongIdentifier: 'pending_transaction_id' };
  }

  const merchantOk = merchantSimilar(a.merchantName, b.merchantName);
  const amountEqual = a.amount === b.amount;
  const dayGap = Math.abs(daysBetween(a.date, b.date));

  for (const key of ['orderNumber', 'invoiceNumber', 'receiptNumber'] as const) {
    if (same(a[key], b[key])) {
      if (!merchantOk && a.merchantName && b.merchantName) {
        return { decision: 'review', score: 0.6, reasons: [`Same ${key} but different merchants`] };
      }
      if (amountEqual) return { decision: 'auto_link', score: 0.98, reasons: [`Same ${key}`, 'Same amount'], strongIdentifier: key };
      return {
        decision: 'review',
        score: 0.75,
        reasons: [`Same ${key}`, 'Amounts differ — possible split shipment, partial payment or adjustment'],
      };
    }
  }

  if (conflict(a.receiptNumber, b.receiptNumber) || conflict(a.orderNumber, b.orderNumber) || conflict(a.invoiceNumber, b.invoiceNumber)) {
    return { decision: 'distinct', score: 0, reasons: ['Different receipt/order/invoice numbers — separate purchases'] };
  }
  if (a.paymentLast4 && b.paymentLast4 && a.paymentLast4 !== b.paymentLast4) {
    return { decision: 'distinct', score: 0, reasons: ['Paid with different cards'] };
  }
  // Two records from the same evidence channel without shared ids are separate purchases
  // (e.g. two scanned receipts, two manual entries) — the user entered both on purpose.
  if (a.source === b.source && (a.source === 'receipt_scan' || a.source === 'manual' || a.source === 'bank' || a.source === 'card')) {
    return { decision: 'distinct', score: 0, reasons: ['Same source type without a shared identifier'] };
  }

  let score = 0;
  if (merchantOk) {
    score += 0.35;
    reasons.push('Similar merchant');
  }
  if (amountEqual) {
    score += 0.35;
    reasons.push('Same amount');
  } else if (Math.abs(a.amount - b.amount) <= Math.max(100, Math.round(Math.max(a.amount, b.amount) * 0.2)) && merchantOk) {
    // Tip added at a restaurant: card amount exceeds pre-tip receipt
    score += 0.15;
    reasons.push('Amount within tip/adjustment range');
  }
  if (dayGap <= dateWindowDays) {
    score += 0.2 * (1 - dayGap / (dateWindowDays + 1));
    reasons.push(dayGap === 0 ? 'Same date' : `${dayGap} day(s) apart`);
  }
  const overlap = itemOverlap(a.itemDescriptions, b.itemDescriptions);
  if (overlap > 0.5) {
    score += 0.1;
    reasons.push('Overlapping items');
  }
  if (a.paymentLast4 && a.paymentLast4 === b.paymentLast4) {
    score += 0.05;
    reasons.push('Same card');
  }
  score = Math.min(0.95, score); // weak evidence can never reach auto-link
  return { decision: score >= 0.6 && merchantOk ? 'review' : 'distinct', score, reasons };
}

export interface CandidateMatch {
  candidateId: string;
  result: MatchResult;
}

/** Rank existing records that might be the same purchase as `incoming`. */
export function findMatches(incoming: SourceRecord, existing: readonly SourceRecord[]): CandidateMatch[] {
  return existing
    .filter((e) => e.id !== incoming.id)
    .map((e) => ({ candidateId: e.id, result: compareRecords(incoming, e) }))
    .filter((m) => m.result.decision !== 'distinct')
    .sort((x, y) => (x.result.decision === 'auto_link' ? -1 : 0) - (y.result.decision === 'auto_link' ? -1 : 0) || y.result.score - x.result.score);
}

export interface MergeAudit {
  action: 'merge' | 'unmerge';
  canonicalId: string;
  sourceIds: string[];
  actorId: string;
  reason: string;
  at: string;
}

/** Merge state for one canonical expense with a reversible audit trail. */
export class CanonicalExpense {
  readonly sources = new Set<string>();
  readonly history: MergeAudit[] = [];
  constructor(readonly id: string, primarySourceId: string) {
    this.sources.add(primarySourceId);
  }
  merge(sourceId: string, actorId: string, reason: string, at = new Date().toISOString()) {
    if (this.sources.has(sourceId)) return;
    this.sources.add(sourceId);
    this.history.push({ action: 'merge', canonicalId: this.id, sourceIds: [sourceId], actorId, reason, at });
  }
  unmerge(sourceId: string, actorId: string, reason: string, at = new Date().toISOString()) {
    if (!this.sources.has(sourceId)) throw new Error('Source is not linked to this expense');
    if (this.sources.size === 1) throw new Error('Cannot unmerge the only source');
    this.sources.delete(sourceId);
    this.history.push({ action: 'unmerge', canonicalId: this.id, sourceIds: [sourceId], actorId, reason, at });
  }
}
