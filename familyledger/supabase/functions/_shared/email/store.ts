import type { SupabaseClient } from '@supabase/supabase-js';
import type { AiMeta } from '../ai.ts';
import type { ImportContext, ImportStore, NewTransaction } from './importer.ts';

/**
 * Supabase-backed ImportStore. Runs with the service role (the sync worker has no user session),
 * so every write is pinned to ctx.householdId and every read filters on it explicitly.
 * Imported expenses inherit the connection's default visibility (private unless the mailbox owner chose shared),
 * and review items about private expenses are only visible to the mailbox owner.
 */
export class SupabaseImportStore implements ImportStore {
  constructor(private readonly db: SupabaseClient, private readonly ctx: ImportContext) {}

  private check<T>(r: { data: T; error: { message: string } | null }): T {
    if (r.error) throw new Error(r.error.message);
    return r.data;
  }

  async documentExists(connectionId: string, providerMessageId: string) {
    const r = await this.db.from('imported_documents').select('id').eq('connection_id', connectionId).eq('provider_message_id', providerMessageId).maybeSingle();
    return !!this.check(r);
  }

  async saveDocument(doc: Parameters<ImportStore['saveDocument']>[0]) {
    const r = await this.db
      .from('imported_documents')
      .insert({
        household_id: this.ctx.householdId,
        connection_id: this.ctx.connectionId,
        provider_message_id: doc.providerMessageId,
        internet_message_id: doc.internetMessageId,
        received_at: doc.receivedAt,
        from_domain: doc.fromDomain,
        subject_excerpt: doc.subject,
        doc_type: doc.docType,
        action: doc.action,
        classification_confidence: Math.round(doc.confidence * 1000) / 1000,
        attachment_sha256: doc.attachmentSha256,
        status: doc.status,
        extraction: doc.extraction,
        transaction_id: doc.transactionId,
      })
      .select('id')
      .single();
    return (this.check(r) as { id: string }).id;
  }

  async candidateSources(householdId: string, from: string, to: string) {
    const r = await this.db
      .from('transaction_sources')
      .select('id, transaction_id, source_type, amount_cents, source_date, merchant_name, order_number, invoice_number, receipt_number, email_message_id, attachment_sha256, bank_transaction_id, pending_transaction_id, payment_last4, transactions!inner(kind, status, deleted_at, visibility, created_by)')
      .eq('household_id', householdId)
      .gte('source_date', from)
      .lte('source_date', to)
      .is('transactions.deleted_at', null)
      .limit(2000);
    type Row = { id: string; transaction_id: string; source_type: string; amount_cents: number; source_date: string; merchant_name: string | null; order_number: string | null; invoice_number: string | null; receipt_number: string | null; email_message_id: string | null; attachment_sha256: string | null; bank_transaction_id: string | null; pending_transaction_id: string | null; payment_last4: string | null; transactions: { kind: string; status: string; visibility: string; created_by: string | null } };
    const rows = (this.check(r) ?? []) as unknown as Row[];
    // Only match against evidence this mailbox owner could see; never leak another member's private expenses.
    return rows
      .filter((x) => x.transactions.visibility === 'shared' || x.transactions.created_by === this.ctx.userId)
      .map((x) => ({
        id: x.id,
        transactionId: x.transaction_id,
        kind: x.transactions.kind,
        status: x.transactions.status,
        source: x.source_type as 'email',
        merchantName: x.merchant_name,
        amount: Number(x.amount_cents),
        date: x.source_date,
        orderNumber: x.order_number,
        invoiceNumber: x.invoice_number,
        receiptNumber: x.receipt_number,
        emailMessageId: x.email_message_id,
        attachmentSha256: x.attachment_sha256,
        bankTransactionId: x.bank_transaction_id,
        pendingTransactionId: x.pending_transaction_id,
        paymentLast4: x.payment_last4,
      }));
  }

  async createTransaction(ctx: ImportContext, t: NewTransaction) {
    // One RPC so the transaction and its split are written atomically (allocation totals are a deferred constraint).
    const { data, error } = await this.db.rpc('svc_import_transaction', {
      p: {
        household_id: ctx.householdId,
        kind: t.kind,
        status: t.status,
        amount_cents: t.amount,
        txn_date: t.date,
        merchant_name: t.merchantName?.slice(0, 200) ?? null,
        description: t.description?.slice(0, 500) ?? null,
        paid_by_member_id: ctx.memberId,
        created_by: ctx.userId,
        visibility: ctx.visibility,
        payment_account_type: t.paymentLast4 ? 'credit_card' : 'unknown',
        payment_last4: t.paymentLast4 && /^\d{4}$/.test(t.paymentLast4) ? t.paymentLast4 : null,
        refund_of_id: t.refundOfId,
        primary_source: 'email',
        needs_review: t.needsReview,
        allocations: t.allocations.map((a) => ({ amount_cents: a.amount, category_id: a.categoryId })),
        line_items: t.lineItems.map((li) => ({
          description: li.description.slice(0, 300),
          quantity: li.quantity > 0 ? li.quantity : 1,
          unit_price_cents: li.unitPrice,
          amount_cents: li.amount,
          discount_cents: li.discount,
          category_id: li.categoryId,
        })),
      },
    });
    if (error) throw new Error(error.message);
    return data as string;
  }

  async addSource(ctx: ImportContext, transactionId: string, s: Parameters<ImportStore['addSource']>[2]) {
    this.check(
      await this.db.from('transaction_sources').insert({
        transaction_id: transactionId,
        household_id: ctx.householdId,
        source_type: 'email',
        imported_document_id: s.documentId ?? null,
        amount_cents: s.amount,
        source_date: s.date,
        merchant_name: s.merchantName,
        order_number: s.orderNumber ?? null,
        invoice_number: s.invoiceNumber ?? null,
        receipt_number: s.receiptNumber ?? null,
        email_message_id: s.emailMessageId ?? null,
        attachment_sha256: s.attachmentSha256 ?? null,
        payment_last4: s.paymentLast4 && /^\d{4}$/.test(s.paymentLast4) ? s.paymentLast4 : null,
        link_confidence: Math.round(Math.min(1, s.confidence) * 1000) / 1000,
      }),
    );
  }

  async setStatus(transactionId: string, status: 'canceled') {
    this.check(await this.db.from('transactions').update({ status }).eq('id', transactionId).eq('household_id', this.ctx.householdId));
  }

  async createBill(ctx: ImportContext, b: { payee: string; amount: number; dueDate: string; documentId: string | null }) {
    this.check(await this.db.from('bills').insert({ household_id: ctx.householdId, payee: b.payee.slice(0, 200), amount_due_cents: b.amount, due_date: b.dueDate, source_document_id: b.documentId }));
  }

  async recordMatch(ctx: ImportContext, a: string, b: string, score: number, reasons: string[]) {
    this.check(await this.db.from('transaction_matches').insert({ household_id: ctx.householdId, transaction_id: a, candidate_transaction_id: b, score: Math.round(score * 1000) / 1000, decision: 'review', reasons }));
  }

  async addReview(ctx: ImportContext, itemType: string, itemId: string, reason: string, details: unknown = {}) {
    this.check(
      await this.db.from('review_queue').insert({
        household_id: ctx.householdId,
        item_type: itemType,
        item_id: itemId,
        reason,
        details,
        visibility_user_id: ctx.visibility === 'private' || itemType === 'document' ? ctx.userId : null,
      }),
    );
  }

  async refundedSoFar(transactionId: string) {
    const r = await this.db.from('transaction_refunds').select('amount_cents').eq('original_transaction_id', transactionId);
    return ((this.check(r) ?? []) as { amount_cents: number }[]).reduce((s, x) => s + Number(x.amount_cents), 0);
  }

  async logAiJob(ctx: ImportContext, meta: AiMeta, ok: boolean, error?: string) {
    await this.db.from('ai_processing_jobs').insert({
      household_id: ctx.householdId,
      requested_by: ctx.userId,
      job_type: 'email_extraction',
      status: ok ? 'succeeded' : 'failed',
      model: meta.model,
      input_tokens: meta.inputTokens ?? null,
      output_tokens: meta.outputTokens ?? null,
      attempts: 1,
      error: error?.slice(0, 300) ?? null,
      is_simulated: meta.simulated,
      finished_at: new Date().toISOString(),
    });
  }
}
