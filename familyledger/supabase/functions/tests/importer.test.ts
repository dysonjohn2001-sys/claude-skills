import { assertEquals, assert } from 'jsr:@std/assert@1';
import { processMessage, syncMailbox, type ImportContext, type ImportStore, type NewTransaction } from '../_shared/email/importer.ts';
import { SimulatedProvider } from '../_shared/email/simulated.ts';
import { extractEmail } from '../_shared/ai.ts';
import { DEFAULT_CATEGORIES, type SourceRecord } from '../_shared/core/index.ts';

Deno.env.delete('ANTHROPIC_API_KEY'); // simulated extraction: deterministic

class MemoryStore implements ImportStore {
  docs: { providerMessageId: string; docType: string; status: string; extraction: unknown }[] = [];
  txns: (Omit<NewTransaction, 'status'> & { id: string; status: string })[] = [];
  sources: (SourceRecord & { transactionId: string; kind: string; status: string })[] = [];
  bills: { payee: string; amount: number; dueDate: string }[] = [];
  reviews: { itemType: string; reason: string }[] = [];
  matches: unknown[] = [];
  documentExists(_c: string, id: string) { return Promise.resolve(this.docs.some((d) => d.providerMessageId === id)); }
  saveDocument(d: { providerMessageId: string; docType: string; status: string; extraction: unknown }) { this.docs.push(d); return Promise.resolve(`doc-${this.docs.length}`); }
  candidateSources() { return Promise.resolve(this.sources.map((s) => ({ ...s, status: this.txns.find((t) => t.id === s.transactionId)!.status }))); }
  createTransaction(_ctx: ImportContext, t: NewTransaction) { const id = `t${this.txns.length + 1}`; this.txns.push({ ...t, id }); return Promise.resolve(id); }
  addSource(_ctx: ImportContext, transactionId: string, s: SourceRecord) {
    const t = this.txns.find((x) => x.id === transactionId)!;
    this.sources.push({ ...s, id: `${s.id}#${this.sources.length}`, transactionId, kind: t.kind, status: t.status, amount: t.amount });
    return Promise.resolve();
  }
  setStatus(id: string, status: 'canceled') { this.txns.find((t) => t.id === id)!.status = status; return Promise.resolve(); }
  createBill(_c: ImportContext, b: { payee: string; amount: number; dueDate: string }) { this.bills.push(b); return Promise.resolve(); }
  recordMatch(...a: unknown[]) { this.matches.push(a); return Promise.resolve(); }
  addReview(_c: ImportContext, itemType: string, _id: string, reason: string) { this.reviews.push({ itemType, reason }); return Promise.resolve(); }
  refundedSoFar(id: string) { return Promise.resolve(this.txns.filter((t) => t.kind === 'refund' && t.refundOfId === id).reduce((a, t) => a + t.amount, 0)); }
  logAiJob() { return Promise.resolve(); }
}

const ctx: ImportContext = {
  householdId: 'h', connectionId: 'c', userId: 'u', memberId: 'm', timezone: 'America/New_York', visibility: 'private',
  categoryIdByKey: new Map(DEFAULT_CATEGORIES.map((c) => [c.key, `cat:${c.key}`])), rules: [],
};

Deno.test('simulated mailbox imports correctly and idempotently', async () => {
  const store = new MemoryStore();
  const provider = new SimulatedProvider('2026-12-13');
  const r1 = await syncMailbox(provider, null, '2026-09-01', ctx, store, extractEmail);
  assertEquals(r1.scanned, 7);
  assertEquals(r1.errors, 0);
  // Simulated extraction reports low confidence, so imports are created but flagged for review.
  assertEquals(r1.outcomes, { expense_needs_review: 2, shipment_linked: 1, bill_created: 1, ignored: 2, refund_created: 1 });

  const purchases = store.txns.filter((t) => t.kind === 'purchase');
  // Order + Netflix renewal only. The shipping notice and the injected "$9,999" promo are not purchases.
  assertEquals(purchases.map((t) => t.amount).sort((a, b) => a - b), [1549, 3735]);
  assert(!store.txns.some((t) => t.amount === 999_900));
  // Unpaid Duke bill is a bill, not an expense.
  assertEquals(store.bills.map(({ payee, amount, dueDate }) => ({ payee, amount, dueDate })), [{ payee: 'Duke-energy', amount: 16842, dueDate: '2026-12-08' }]);
  // Refund links to the Amazon order by order number.
  const refund = store.txns.find((t) => t.kind === 'refund')!;
  assertEquals(refund.refundOfId, purchases.find((t) => t.amount === 3735)!.id);
  assertEquals(refund.needsReview, false);
  // Shipping email attached as extra evidence on the same purchase.
  assertEquals(store.sources.filter((s) => s.transactionId === refund.refundOfId).length, 2);
  // Ignored emails retain no extraction.
  assert(store.docs.filter((d) => d.status === 'ignored').every((d) => d.extraction === null));

  // Re-sync from scratch: nothing duplicated.
  const r2 = await syncMailbox(provider, null, '2026-09-01', ctx, store, extractEmail);
  assertEquals(r2.outcomes, { skipped_duplicate_message: 7 });
  assertEquals(store.txns.length, 3);
});

Deno.test('a second refund exceeding the original goes to review', async () => {
  const store = new MemoryStore();
  const provider = new SimulatedProvider('2026-12-13');
  await syncMailbox(provider, null, '2026-09-01', ctx, store, extractEmail);
  const again = { ...(await provider.get('sim-6')), id: 'sim-6b', internetMessageId: '<sim-6b@x>' };
  assertEquals(await processMessage(again, provider, ctx, store, extractEmail), 'refund_created');
  assertEquals(store.txns.at(-1)!.needsReview, true);
  assertEquals(store.txns.at(-1)!.refundOfId, null);
});

Deno.test('a forwarded copy of the same order email links instead of duplicating', async () => {
  const store = new MemoryStore();
  const provider = new SimulatedProvider('2026-12-13');
  const order = await provider.get('sim-1');
  await processMessage(order, provider, ctx, store, extractEmail);
  const outcome = await processMessage({ ...order, id: 'fwd-1', internetMessageId: '<fwd@x>' }, provider, ctx, store, extractEmail);
  assertEquals(outcome, 'expense_linked');
  assertEquals(store.txns.length, 1);
});
