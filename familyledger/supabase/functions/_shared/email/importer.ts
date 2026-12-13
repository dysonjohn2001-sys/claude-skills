import {
  allocateReceipt,
  categorize,
  classifyEmail,
  countsAsPaidExpense,
  findMatches,
  localDateOf,
  reconcileReceipt,
  type EmailExtraction,
  type EmailDocType,
  type MerchantRule,
  type SourceRecord,
} from '../core/index.ts';
import type { AiMeta } from '../ai.ts';
import { redactLog } from '../http.ts';
import { bytesToB64, type MailMessage, type MailProvider } from './types.ts';

export interface ImportContext {
  householdId: string;
  connectionId: string;
  userId: string;
  memberId: string;
  timezone: string;
  visibility: 'private' | 'shared';
  categoryIdByKey: Map<string, string>;
  rules: MerchantRule[];
}

export interface NewTransaction {
  kind: 'purchase' | 'refund';
  status: 'pending' | 'posted';
  amount: number;
  date: string;
  merchantName: string | null;
  description: string | null;
  paymentLast4: string | null;
  refundOfId: string | null;
  needsReview: boolean;
  allocations: { amount: number; categoryId: string | null }[];
  lineItems: { description: string; quantity: number; unitPrice: number | null; amount: number; discount: number; categoryId: string | null }[];
}

/** Persistence boundary; the Supabase implementation lives in store.ts, tests use memory. */
export interface ImportStore {
  documentExists(connectionId: string, providerMessageId: string): Promise<boolean>;
  saveDocument(doc: { providerMessageId: string; internetMessageId: string | null; receivedAt: string; fromDomain: string | null; subject: string; docType: EmailDocType; action: string; confidence: number; status: string; extraction: unknown; transactionId: string | null; attachmentSha256: string | null }): Promise<string>;
  candidateSources(householdId: string, from: string, to: string): Promise<(SourceRecord & { transactionId: string; kind: string; status: string })[]>;
  createTransaction(ctx: ImportContext, t: NewTransaction): Promise<string>;
  addSource(ctx: ImportContext, transactionId: string, s: SourceRecord & { documentId?: string | null; confidence: number }): Promise<void>;
  setStatus(transactionId: string, status: 'canceled'): Promise<void>;
  createBill(ctx: ImportContext, b: { payee: string; amount: number; dueDate: string; documentId: string | null }): Promise<void>;
  recordMatch(ctx: ImportContext, a: string, b: string, score: number, reasons: string[]): Promise<void>;
  addReview(ctx: ImportContext, itemType: string, itemId: string, reason: string, details?: unknown): Promise<void>;
  refundedSoFar(transactionId: string): Promise<number>;
  logAiJob(ctx: ImportContext, meta: AiMeta, ok: boolean, error?: string): Promise<void>;
}

export type Extractor = (email: { from: string; subject: string; text: string; receivedDate: string }, categoryKeys: string[], pdf?: string) => Promise<{ data: EmailExtraction; meta: AiMeta }>;

export type Outcome =
  | 'skipped_duplicate_message'
  | 'ignored'
  | 'expense_created'
  | 'expense_linked'
  | 'expense_needs_review'
  | 'bill_created'
  | 'shipment_linked'
  | 'order_canceled'
  | 'refund_created'
  | 'review';

const NON_PURCHASE: EmailDocType[] = ['shipping_notification', 'delivery_confirmation', 'promotional', 'quote_estimate', 'credit_card_statement', 'transfer', 'not_financial'];

function domainOf(from: string): string | null {
  return /@([\w.-]+)/.exec(from)?.[1]?.toLowerCase() ?? null;
}

export async function processMessage(msg: MailMessage, provider: MailProvider, ctx: ImportContext, store: ImportStore, extract: Extractor): Promise<Outcome> {
  if (await store.documentExists(ctx.connectionId, msg.id)) return 'skipped_duplicate_message';
  const base = { providerMessageId: msg.id, internetMessageId: msg.internetMessageId, receivedAt: msg.receivedAt, fromDomain: domainOf(msg.from), subject: msg.subject.slice(0, 160), attachmentSha256: null as string | null };

  // 1. Deterministic gate. Promotions, statements, transfers and non-financial mail are dropped
  //    without AI and without retaining content (only minimal metadata for idempotency).
  const rules = classifyEmail({ from: msg.from, subject: msg.subject, text: msg.text });
  if (rules.action === 'ignore') {
    await store.saveDocument({ ...base, docType: rules.docType, action: 'ignore', confidence: rules.confidence, status: 'ignored', extraction: null, transactionId: null });
    return 'ignored';
  }

  // 2. AI extraction (PDF invoice attachments included when small enough).
  let pdf: string | undefined;
  const pdfAtt = msg.attachments.find((a) => a.mimeType === 'application/pdf' && a.size > 0 && a.size < 5_000_000);
  if (pdfAtt) {
    const bytes = await provider.attachment(msg.id, pdfAtt.id);
    pdf = bytesToB64(bytes);
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes));
    base.attachmentSha256 = Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
  }
  const receivedDate = localDateOf(msg.receivedAt, ctx.timezone);
  let ex: EmailExtraction;
  try {
    const r = await extract({ from: msg.from, subject: msg.subject, text: msg.text, receivedDate }, [...ctx.categoryIdByKey.keys()], pdf);
    ex = r.data;
    await store.logAiJob(ctx, r.meta, true);
  } catch (e) {
    await store.logAiJob(ctx, { simulated: false, model: null }, false, String((e as Error).message));
    const id = await store.saveDocument({ ...base, docType: rules.docType, action: 'review', confidence: rules.confidence, status: 'needs_review', extraction: null, transactionId: null });
    await store.addReview(ctx, 'document', id, 'Could not read this email automatically');
    return 'review';
  }

  // 3. Rules and AI must agree before money is counted. If the rules saw a non-purchase event
  //    (shipping, promo, statement...) the AI cannot upgrade it into an expense.
  let docType: EmailDocType = ex.document_type;
  if (NON_PURCHASE.includes(rules.docType) && !NON_PURCHASE.includes(docType)) docType = rules.docType;
  if (rules.docType === 'refund' || rules.docType === 'canceled_order') docType = rules.docType;
  // Unpaid bills are never counted as expenses unless the document itself says it was paid.
  if ((rules.docType === 'unpaid_invoice' || rules.docType === 'payment_reminder') && ex.payment_status !== 'paid') docType = rules.docType;
  const disagreement = rules.docType !== docType && rules.action !== 'review';
  const extraction = { ...ex, line_items: ex.line_items.map((li) => ({ ...li })), raw_text: undefined };
  const save = (action: string, status: string, transactionId: string | null) =>
    store.saveDocument({ ...base, docType, action, confidence: Math.min(rules.confidence, ex.confidence), status, extraction, transactionId });

  const total = ex.total;
  const date = ex.payment_date ?? ex.purchase_date ?? receivedDate;
  const source: SourceRecord = {
    id: `email:${msg.id}`,
    source: 'email',
    merchantName: ex.merchant_name,
    amount: total ?? 0,
    date,
    orderNumber: ex.order_number,
    invoiceNumber: ex.invoice_number,
    receiptNumber: ex.receipt_number,
    emailMessageId: msg.internetMessageId,
    attachmentSha256: base.attachmentSha256,
    paymentLast4: ex.card_last4 ?? null,
    itemDescriptions: ex.line_items.map((l) => l.description),
  };
  const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const candidates = await store.candidateSources(ctx.householdId, shift(date, -45), shift(date, 7));
  const byOrder = candidates.filter((c) => (source.orderNumber && c.orderNumber === source.orderNumber) || (source.invoiceNumber && c.invoiceNumber === source.invoiceNumber));
  const purchaseByOrder = byOrder.find((c) => c.kind === 'purchase');

  switch (docType) {
    case 'shipping_notification':
    case 'delivery_confirmation': {
      // Never an additional purchase. Attach as evidence to the order if we know it.
      const docId = await save('link_only', purchaseByOrder ? 'linked' : 'ignored', purchaseByOrder?.transactionId ?? null);
      if (purchaseByOrder) await store.addSource(ctx, purchaseByOrder.transactionId, { ...source, documentId: docId, confidence: 1 });
      return 'shipment_linked';
    }
    case 'unpaid_invoice':
    case 'payment_reminder': {
      const docId = await save('create_bill', 'imported', null);
      if (total && total > 0) await store.createBill(ctx, { payee: ex.merchant_name ?? 'Unknown payee', amount: total, dueDate: ex.due_date ?? date, documentId: docId });
      return 'bill_created';
    }
    case 'canceled_order': {
      const docId = await save('cancel_linked', purchaseByOrder ? 'linked' : 'needs_review', purchaseByOrder?.transactionId ?? null);
      if (purchaseByOrder) {
        await store.setStatus(purchaseByOrder.transactionId, 'canceled');
        await store.addSource(ctx, purchaseByOrder.transactionId, { ...source, documentId: docId, confidence: 1 });
        return 'order_canceled';
      }
      await store.addReview(ctx, 'document', docId, 'Cancellation email for an order we could not find');
      return 'review';
    }
    case 'refund': {
      if (!total || total <= 0) return save('review', 'needs_review', null).then(async (id) => (await store.addReview(ctx, 'document', id, 'Refund amount missing'), 'review' as const));
      const original = purchaseByOrder;
      let refundOf: string | null = null;
      let needsReview = false;
      if (original) {
        const remaining = original.amount - (await store.refundedSoFar(original.transactionId));
        if (total <= remaining) refundOf = original.transactionId;
        else needsReview = true;
      } else needsReview = true;
      const catId = ctx.categoryIdByKey.get(categorize({ merchantName: ex.merchant_name }, ctx.rules).categoryKey ?? '') ?? null;
      const tid = await store.createTransaction(ctx, {
        kind: 'refund', status: 'posted', amount: total, date, merchantName: ex.merchant_name, description: 'Refund (imported from email)',
        paymentLast4: ex.card_last4 ?? null, refundOfId: refundOf, needsReview, allocations: [{ amount: total, categoryId: catId }], lineItems: [],
      });
      const docId = await save('create_refund', needsReview ? 'needs_review' : 'imported', tid);
      await store.addSource(ctx, tid, { ...source, documentId: docId, confidence: ex.confidence });
      if (needsReview) await store.addReview(ctx, 'refund', tid, 'Refund could not be matched to its original purchase');
      return 'refund_created';
    }
    default:
      break;
  }

  // Purchases, paid invoices, payment confirmations, subscription renewals.
  if (!countsAsPaidExpense(docType, ex.payment_status) && ex.payment_status !== 'pending') {
    const id = await save('review', 'needs_review', null);
    await store.addReview(ctx, 'document', id, `Email looks like a ${docType.replace(/_/g, ' ')} but payment status is ${ex.payment_status}`);
    return 'review';
  }
  if (!total || total <= 0 || !ex.merchant_name) {
    const id = await save('review', 'needs_review', null);
    await store.addReview(ctx, 'document', id, 'Missing merchant or total');
    return 'review';
  }

  // 4. Duplicate reconciliation against existing evidence.
  const matches = findMatches(source, candidates);
  const auto = matches.find((m) => m.result.decision === 'auto_link');
  if (auto) {
    const target = candidates.find((c) => c.id === auto.candidateId)!;
    const docId = await save('create_expense', 'linked', target.transactionId);
    await store.addSource(ctx, target.transactionId, { ...source, documentId: docId, confidence: auto.result.score });
    return 'expense_linked';
  }

  // 5. Categorize line items (household rules → keywords → AI suggestion) and allocate exactly.
  const catFor = (description: string | null, suggestion: string | null | undefined) => {
    const r = categorize({ merchantName: ex.merchant_name, description, aiSuggestion: suggestion ? { categoryKey: suggestion, confidence: 0.7 } : null }, ctx.rules);
    return r.categoryKey ? (ctx.categoryIdByKey.get(r.categoryKey) ?? (ctx.rules.some((x) => x.categoryId === r.categoryKey) ? r.categoryKey : null)) : null;
  };
  const items = ex.line_items.filter((li) => li.amount !== null && li.amount! > 0);
  const rec = items.length
    ? reconcileReceipt({ lineItems: items.map((li, i) => ({ id: String(i), amount: li.amount!, discount: li.discount ?? 0 })), orderDiscount: ex.discount_total ?? 0, tax: ex.tax ?? 0, shipping: ex.shipping ?? 0, tip: ex.tip ?? 0, fees: ex.fees ?? 0, total })
    : null;
  const allocations = rec?.ok
    ? allocateReceipt('x', { lineItems: items.map((li, i) => ({ id: String(i), amount: li.amount!, discount: li.discount ?? 0, categoryId: catFor(li.description, li.suggested_category) })), total }).map((a) => ({ amount: a.amount, categoryId: a.categoryId }))
    : [{ amount: total, categoryId: catFor(null, items[0]?.suggested_category) }];
  const review = matches.length > 0 || disagreement || (rec !== null && !rec.ok) || ex.confidence < 0.6;
  const tid = await store.createTransaction(ctx, {
    kind: 'purchase',
    status: ex.payment_status === 'pending' ? 'pending' : 'posted',
    amount: total,
    date,
    merchantName: ex.merchant_name,
    description: ex.order_number ? `Order ${ex.order_number}` : null,
    paymentLast4: ex.card_last4 ?? null,
    refundOfId: null,
    needsReview: review,
    allocations,
    lineItems: items.map((li) => ({ description: li.description, quantity: li.quantity, unitPrice: li.unit_price ?? null, amount: li.amount!, discount: li.discount ?? 0, categoryId: catFor(li.description, li.suggested_category) })),
  });
  const docId = await save('create_expense', review ? 'needs_review' : 'imported', tid);
  await store.addSource(ctx, tid, { ...source, documentId: docId, confidence: ex.confidence });
  for (const m of matches) {
    const c = candidates.find((x) => x.id === m.candidateId)!;
    await store.recordMatch(ctx, tid, c.transactionId, m.result.score, m.result.reasons);
  }
  if (review) {
    const reason = matches.length ? 'Possible duplicate of an existing expense' : rec && !rec.ok ? rec.messages[0]! : disagreement ? 'Email classification was uncertain' : 'Low extraction confidence';
    await store.addReview(ctx, 'transaction', tid, reason);
    return 'expense_needs_review';
  }
  return 'expense_created';
}

export interface SyncResult {
  scanned: number;
  outcomes: Record<string, number>;
  cursor: string | null;
  errors: number;
}

/** Page through new messages; each message is processed independently and idempotently. */
export async function syncMailbox(provider: MailProvider, cursor: string | null, since: string, ctx: ImportContext, store: ImportStore, extract: Extractor, maxMessages = 500): Promise<SyncResult> {
  const outcomes: Record<string, number> = {};
  let pageToken: string | null = null;
  let newCursor: string | null = cursor;
  let scanned = 0;
  let errors = 0;
  do {
    const page = await provider.list({ cursor, since, pageToken });
    for (const id of page.ids) {
      if (scanned >= maxMessages) break;
      scanned++;
      try {
        const msg = await provider.get(id);
        const o = await processMessage(msg, provider, ctx, store, extract);
        outcomes[o] = (outcomes[o] ?? 0) + 1;
      } catch (e) {
        errors++;
        console.error(JSON.stringify({ level: 'warn', msg: 'message import failed', provider: provider.name, error: redactLog(String((e as Error).message)).slice(0, 200) }));
      }
    }
    pageToken = page.nextPageToken;
    if (!pageToken && page.cursor) newCursor = page.cursor;
  } while (pageToken && scanned < maxMessages);
  // Only advance the cursor when the whole backlog was consumed; otherwise resume next run.
  return { scanned, outcomes, cursor: pageToken ? cursor : newCursor, errors };
}
