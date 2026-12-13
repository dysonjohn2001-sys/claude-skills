/**
 * LIVE MODE. Reads go through the signed-in user's Supabase session, so Row Level Security decides what is visible
 * (other members' private expenses never reach this device). Multi-row writes go through atomic RPCs.
 * Anything needing secrets (AI, mailbox tokens) runs in Edge Functions.
 */
import { todayIn, type Budget, type MerchantRule, type PrivateContribution, type Project, type Transaction } from '@familyledger/core';
import * as Crypto from 'expo-crypto';
import { callFunction, supabase } from '@/lib/supabase';
import type { AssistantReply, BillRow, CategoryRow, EmailConnectionRow, LedgerRepo, MemberRow, PickedFile, ReceiptDraft, RecurringRow, Snapshot, TransactionInput } from './types';

function must<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

export class LiveRepo implements LedgerRepo {
  readonly mode = 'live' as const;
  constructor(private readonly householdId: string) {}

  private db() {
    return supabase();
  }

  async load(): Promise<Snapshot> {
    const db = this.db();
    const hid = this.householdId;
    const { data: auth } = await db.auth.getUser();
    if (!auth.user) throw new Error('Signed out');
    const hh = must(await db.from('households').select('id, name, timezone, currency, is_demo').eq('id', hid).single()) as any;
    const today = todayIn(hh.timezone);
    const yearAgo = `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`;
    const [members, cats, budgets, projects, pm, rules, recurring, bills, review, notes, conns, receipts, prefs, txns, privateTotals, merges] = await Promise.all([
      db.from('household_members').select('id, user_id, role, display_name, color, status, contributes_private_totals').eq('household_id', hid).eq('status', 'active'),
      db.from('categories').select('id, key, name, parent_id, icon, color, classification, is_archived').eq('household_id', hid).eq('is_archived', false).order('sort_order'),
      db.from('budgets').select('id, name, amount_cents, period, category_id, member_id, project_id, rollover, alert_thresholds').eq('household_id', hid).eq('is_active', true).eq('is_template', false),
      db.from('projects').select('id, name, start_date, end_date, budget_cents, notes').eq('household_id', hid).eq('is_archived', false),
      db.from('project_members').select('project_id, member_id'),
      db.from('merchant_rules').select('id, match_type, pattern, field, category_id, for_member_id, priority').eq('household_id', hid).order('priority'),
      db.from('recurring_expenses').select('*').eq('household_id', hid),
      db.from('bills').select('*').eq('household_id', hid).order('due_date'),
      db.from('review_queue').select('id, item_type, item_id, reason, details, created_at').eq('household_id', hid).eq('status', 'open').order('created_at', { ascending: false }),
      db.from('notifications').select('id, type, title, body, data, read_at, created_at').order('created_at', { ascending: false }).limit(100),
      db.from('email_connections').select('*').eq('household_id', hid),
      db.from('receipts').select('id, status, merchant_name, purchase_date, total_cents, transaction_id, created_at').eq('household_id', hid).order('created_at', { ascending: false }).limit(200),
      db.from('user_preferences').select('notification_settings').eq('user_id', auth.user.id).maybeSingle(),
      this.loadTransactions(yearAgo),
      db.rpc('private_spending_totals', { p_household: hid, p_start: yearAgo, p_end: today }),
      db.from('transaction_matches').select('transaction_id, candidate_transaction_id, reasons, resolved_at').eq('household_id', hid).eq('status', 'merged').order('resolved_at', { ascending: false }).limit(200),
    ]);
    const memberRows: MemberRow[] = (must(members) as any[]).map((m) => ({ id: m.id, userId: m.user_id, role: m.role, displayName: m.display_name, color: m.color ?? undefined, contributesPrivateTotals: m.contributes_private_totals, status: m.status }));
    const me = memberRows.find((m) => m.userId === auth.user!.id);
    if (!me) throw new Error('You are no longer a member of this household.');
    const matchRows = (must(review) as any[]);
    return {
      mode: 'live',
      household: { id: hh.id, name: hh.name, timezone: hh.timezone, currency: hh.currency, isDemo: hh.is_demo },
      me: { userId: auth.user.id, memberId: me.id, role: me.role, email: auth.user.email ?? '', displayName: me.displayName },
      members: memberRows,
      categories: (must(cats) as any[]).map((c): CategoryRow => ({ id: c.id, key: c.key, name: c.name, parentId: c.parent_id, icon: c.icon ?? undefined, color: c.color ?? undefined, classification: c.classification })),
      transactions: txns,
      budgets: (must(budgets) as any[]).map((b): Budget => ({ id: b.id, name: b.name, amount: Number(b.amount_cents), period: b.period, categoryId: b.category_id, memberId: b.member_id, projectId: b.project_id, rollover: b.rollover, alertThresholds: (b.alert_thresholds ?? []).map(Number) })),
      projects: (must(projects) as any[]).map((p): Project => ({ id: p.id, name: p.name, startDate: p.start_date, endDate: p.end_date, budget: p.budget_cents === null ? null : Number(p.budget_cents), notes: p.notes ?? undefined, memberIds: (must(pm) as any[]).filter((x) => x.project_id === p.id).map((x) => x.member_id) })),
      rules: (must(rules) as any[]).map((r): MerchantRule => ({ id: r.id, matchType: r.match_type, pattern: r.pattern, field: r.field, categoryId: r.category_id, forMemberId: r.for_member_id, priority: r.priority })),
      recurring: (must(recurring) as any[]).map((r): RecurringRow => ({
        id: r.id,
        merchantName: r.merchant_name,
        merchantKey: r.merchant_key,
        frequency: r.frequency,
        expectedAmount: Number(r.expected_amount_cents),
        lastAmount: Number(r.last_amount_cents ?? r.expected_amount_cents),
        previousAmount: r.previous_amount_cents === null ? null : Number(r.previous_amount_cents),
        lastDate: r.last_date,
        nextExpectedDate: r.next_expected_date,
        isSubscription: r.is_subscription,
        status: r.status,
        priceIncreasePct: r.previous_amount_cents && Number(r.last_amount_cents) > Number(r.previous_amount_cents) ? (Number(r.last_amount_cents) - Number(r.previous_amount_cents)) / Number(r.previous_amount_cents) : null, // fraction, e.g. 0.16 = +16%
        annualizedCost: Number(r.expected_amount_cents) * ({ weekly: 52, biweekly: 26, monthly: 12, quarterly: 4, semiannual: 2, annual: 1 } as Record<string, number>)[r.frequency]!,
      })),
      bills: (must(bills) as any[]).map((b): BillRow => ({ id: b.id, payee: b.payee, amountDue: Number(b.amount_due_cents), dueDate: b.due_date, status: b.status, recurringId: b.recurring_expense_id, paidTransactionId: b.paid_transaction_id })),
      review: matchRows.map((r) => ({ id: r.id, itemType: r.item_type, itemId: r.item_id, reason: r.reason, createdAt: r.created_at, candidateId: r.details?.candidate_transaction_id ?? null })),
      merges: (must(merges) as any[]).map((m) => ({ keepId: m.transaction_id, duplicateId: m.candidate_transaction_id, reason: (m.reasons ?? [])[0] ?? 'Merged duplicate', mergedAt: m.resolved_at })),
      notifications: (must(notes) as any[]).map((n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, route: n.data?.route ?? null, createdAt: n.created_at, read: !!n.read_at })),
      emailConnections: (must(conns) as any[]).map((c): EmailConnectionRow => ({ id: c.id, provider: c.provider, email: c.email_address, status: c.status, lastSyncedAt: c.last_synced_at, lastError: c.last_error, importFrom: c.import_from, retention: c.retention, defaultVisibility: c.default_visibility, simulated: c.is_simulated })),
      receipts: (must(receipts) as any[]).map((r) => ({ id: r.id, status: r.status, merchantName: r.merchant_name, purchaseDate: r.purchase_date, total: r.total_cents === null ? null : Number(r.total_cents), transactionId: r.transaction_id, createdAt: r.created_at })),
      privateContributions: ((must(privateTotals) as any[]) ?? []).map((p): PrivateContribution => ({ memberId: p.member_id, month: p.month, amount: Number(p.amount_cents), coveredStart: p.covered_start, coveredEnd: p.covered_end })),
      notificationSettings: ((must(prefs) as any)?.notification_settings as Record<string, boolean>) ?? { budget_alerts: true, bills: true, weekly_summary: false, monthly_summary: true, price_increases: true },
      today,
    };
  }

  private async loadTransactions(from: string): Promise<Transaction[]> {
    const out: Transaction[] = [];
    const page = 1000;
    for (let i = 0; ; i++) {
      const rows = must(
        await this.db()
          .from('transactions')
          .select('id, household_id, kind, status, amount_cents, currency, txn_date, merchant_name, description, paid_by_member_id, visibility, payment_account_type, payment_last4, refund_of_id, primary_source, needs_review, is_demo, transaction_allocations(id, amount_cents, category_id, for_member_id, project_id, is_reimbursable, is_business), transaction_line_items(id, description, quantity, unit_price_cents, amount_cents, discount_cents, category_id, for_member_id)')
          .eq('household_id', this.householdId)
          .is('deleted_at', null)
          .gte('txn_date', from)
          .order('txn_date', { ascending: false })
          .order('id')
          .range(i * page, i * page + page - 1),
      ) as any[];
      for (const t of rows)
        out.push({
          id: t.id,
          householdId: t.household_id,
          kind: t.kind,
          status: t.status,
          amount: Number(t.amount_cents),
          currency: t.currency,
          date: t.txn_date,
          merchantName: t.merchant_name,
          description: t.description,
          paidByMemberId: t.paid_by_member_id,
          visibility: t.visibility,
          paymentAccountType: t.payment_account_type,
          paymentLast4: t.payment_last4,
          refundOfId: t.refund_of_id,
          source: t.primary_source,
          needsReview: t.needs_review,
          isDemo: t.is_demo,
          allocations: (t.transaction_allocations ?? []).map((a: any) => ({ id: a.id, transactionId: t.id, amount: Number(a.amount_cents), categoryId: a.category_id, forMemberId: a.for_member_id, projectId: a.project_id, isReimbursable: a.is_reimbursable, isBusiness: a.is_business })),
          lineItems: (t.transaction_line_items ?? []).map((l: any) => ({ id: l.id, description: l.description, quantity: Number(l.quantity), unitPrice: Number(l.unit_price_cents ?? l.amount_cents), amount: Number(l.amount_cents), discount: Number(l.discount_cents), categoryId: l.category_id, forMemberId: l.for_member_id })),
        });
      if (rows.length < page) break;
    }
    return out;
  }

  async saveTransaction(input: TransactionInput) {
    const allocations = input.allocations.map((a) => ({ amount_cents: a.amount, category_id: a.categoryId, for_member_id: a.forMemberId, project_id: a.projectId, is_reimbursable: !!a.isReimbursable, is_business: !!a.isBusiness }));
    const header = {
      kind: input.kind,
      status: input.status,
      amount_cents: input.amount,
      txn_date: input.date,
      merchant_name: input.merchantName,
      description: input.description,
      notes: input.notes ?? null,
      paid_by_member_id: input.paidByMemberId,
      visibility: input.visibility,
      payment_account_type: input.paymentAccountType,
      payment_last4: input.paymentLast4 ?? null,
    };
    let tid = input.id;
    if (tid) {
      const lineItems = (input.lineItems ?? []).map((li) => ({ description: li.description, quantity: li.quantity, unit_price_cents: li.unitPrice, amount_cents: li.amount, discount_cents: li.discount, category_id: li.categoryId, for_member_id: li.forMemberId }));
      must(await this.db().rpc('update_transaction', { p_id: tid, payload: { ...header, allocations, ...(input.receiptId ? { receipt_id: input.receiptId, line_items: lineItems } : {}) } }));
    } else {
      tid = must(
        await this.db().rpc('create_transaction', {
          payload: {
            ...header,
            household_id: this.householdId,
            refund_of_id: input.refundOfId ?? null,
            source: input.source ?? 'manual',
            receipt_id: input.receiptId ?? undefined,
            allocations,
            line_items: (input.lineItems ?? []).map((li) => ({ description: li.description, quantity: li.quantity, unit_price_cents: li.unitPrice, amount_cents: li.amount, discount_cents: li.discount, category_id: li.categoryId, for_member_id: li.forMemberId })),
          },
        }),
      ) as string;
    }
    if (input.rememberMerchantRule && input.merchantName && input.allocations.length === 1 && input.allocations[0]!.categoryId) {
      await this.recategorizeMerchant(input.merchantName, input.allocations[0]!.categoryId, false);
    }
    return tid!;
  }

  async deleteTransaction(id: string) {
    must(await this.db().from('transactions').update({ deleted_at: new Date().toISOString() }).eq('id', id));
  }
  async mergeTransactions(keep: string, duplicate: string, reason: string) {
    must(await this.db().rpc('merge_transactions', { p_keep: keep, p_duplicate: duplicate, p_reason: reason }));
  }
  async unmergeTransaction(keep: string, duplicate: string) {
    must(await this.db().rpc('unmerge_transaction', { p_keep: keep, p_duplicate: duplicate }));
  }
  async resolveReview(id: string, status: 'resolved' | 'dismissed') {
    must(await this.db().rpc('resolve_review', { p_item: id, p_status: status }));
  }
  async recategorizeMerchant(merchant: string, categoryId: string, applyToPast: boolean) {
    return must(await this.db().rpc('recategorize_merchant', { p_household: this.householdId, p_merchant: merchant, p_category: categoryId, p_apply_to_past: applyToPast })) as number;
  }
  async saveBudget(b: Partial<Budget> & { name: string; amount: number; period: Budget['period'] }) {
    const row = { household_id: this.householdId, name: b.name, amount_cents: b.amount, period: b.period, category_id: b.categoryId ?? null, member_id: b.memberId ?? null, project_id: b.projectId ?? null, rollover: !!b.rollover, alert_thresholds: b.alertThresholds ?? [0.5, 0.75, 0.9, 1] };
    must(b.id ? await this.db().from('budgets').update(row).eq('id', b.id) : await this.db().from('budgets').insert(row));
  }
  async deleteBudget(id: string) {
    must(await this.db().from('budgets').update({ is_active: false }).eq('id', id));
  }
  async saveCategory(c: { id?: string; name: string; parentId: string | null; color?: string; icon?: string; classification: CategoryRow['classification'] }) {
    const row = { household_id: this.householdId, name: c.name, parent_id: c.parentId, color: c.color ?? null, icon: c.icon ?? null, classification: c.classification };
    must(c.id ? await this.db().from('categories').update(row).eq('id', c.id) : await this.db().from('categories').insert(row));
  }
  async archiveCategory(id: string) {
    must(await this.db().from('categories').update({ is_archived: true }).eq('id', id));
  }
  async deleteRule(id: string) {
    must(await this.db().from('merchant_rules').delete().eq('id', id));
  }
  async saveProject(p: Partial<Project> & { name: string }) {
    const row = { household_id: this.householdId, name: p.name, start_date: p.startDate ?? null, end_date: p.endDate ?? null, budget_cents: p.budget ?? null, notes: p.notes ?? null };
    const saved = must(p.id ? await this.db().from('projects').update(row).eq('id', p.id).select('id').single() : await this.db().from('projects').insert(row).select('id').single()) as { id: string };
    if (p.memberIds) {
      must(await this.db().from('project_members').delete().eq('project_id', saved.id));
      if (p.memberIds.length) must(await this.db().from('project_members').insert(p.memberIds.map((m) => ({ project_id: saved.id, member_id: m }))));
    }
  }
  async deleteProject(id: string) {
    must(await this.db().from('projects').update({ is_archived: true }).eq('id', id));
  }
  async setRecurringStatus(id: string, status: RecurringRow['status'], isSubscription?: boolean) {
    must(await this.db().from('recurring_expenses').update({ status, ...(isSubscription === undefined ? {} : { is_subscription: isSubscription }) }).eq('id', id));
  }
  async setBillStatus(id: string, status: BillRow['status']) {
    must(await this.db().from('bills').update({ status }).eq('id', id));
  }

  async scanReceipt(files: PickedFile[]): Promise<ReceiptDraft> {
    if (!files.length) throw new Error('Add at least one photo or PDF.');
    const db = this.db();
    const { data: auth } = await db.auth.getUser();
    const receipt = must(await db.from('receipts').insert({ household_id: this.householdId, uploaded_by: auth.user!.id, visibility: 'shared' }).select('id').single()) as { id: string };
    let n = 1;
    for (const f of files) {
      const bytes = new Uint8Array(await (await fetch(f.uri)).arrayBuffer());
      const sha = Array.from(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes)), (x) => x.toString(16).padStart(2, '0')).join('');
      const ext = f.mimeType === 'application/pdf' ? 'pdf' : f.mimeType === 'image/png' ? 'png' : 'jpg';
      const path = `${this.householdId}/${receipt.id}/${n}.${ext}`;
      must(await db.storage.from('receipts').upload(path, bytes, { contentType: f.mimeType, upsert: false }));
      must(await db.from('receipt_files').insert({ receipt_id: receipt.id, household_id: this.householdId, storage_path: path, mime_type: f.mimeType, page_number: n, sha256: sha, byte_size: bytes.byteLength }));
      n++;
    }
    const r = await callFunction<any>('receipt-scan', { receipt_id: receipt.id });
    return toDraft(receipt.id, r.draft, r.reconciliation, r.warnings, r.matches);
  }

  async getDraft(receiptId: string): Promise<ReceiptDraft | null> {
    const r = must(await this.db().from('receipts').select('extraction, reconciliation').eq('id', receiptId).single()) as any;
    if (!r.extraction) return null;
    return toDraft(receiptId, r.extraction, r.reconciliation ?? {}, r.reconciliation?.warnings ?? [], r.reconciliation?.matches ?? []);
  }

  async discardReceipt(receiptId: string) {
    const files = must(await this.db().from('receipt_files').select('storage_path').eq('receipt_id', receiptId)) as { storage_path: string }[];
    if (files.length) await this.db().storage.from('receipts').remove(files.map((f) => f.storage_path));
    must(await this.db().from('receipts').delete().eq('id', receiptId));
  }

  async connectEmail(provider: 'gmail' | 'outlook', opts: { importFrom: string; defaultVisibility: 'private' | 'shared'; retention: EmailConnectionRow['retention'] }) {
    const r = await callFunction<{ auth_url?: string; simulated?: boolean; message?: string }>('email-oauth/start', { household_id: this.householdId, provider, import_from: opts.importFrom, default_visibility: opts.defaultVisibility, retention: opts.retention });
    return { authUrl: r.auth_url, simulated: r.simulated, message: r.message };
  }
  async syncEmail(connectionId: string) {
    const r = await callFunction<{ scanned?: number; outcomes?: Record<string, number> }>('email-sync', { connection_id: connectionId });
    const o = r.outcomes ?? {};
    const created = (o.expense_created ?? 0) + (o.expense_needs_review ?? 0);
    return { summary: `Checked ${r.scanned ?? 0} emails: ${created} expenses, ${o.bill_created ?? 0} bills, ${o.refund_created ?? 0} refunds, ${(o.expense_needs_review ?? 0) + (o.review ?? 0)} to review.` };
  }
  async disconnectEmail(connectionId: string, retention: EmailConnectionRow['retention']) {
    await callFunction('email-oauth/disconnect', { connection_id: connectionId, retention });
  }
  async ask(question: string, history: { role: 'user' | 'assistant'; content: string }[]): Promise<AssistantReply> {
    return callFunction<AssistantReply>('ledger-ai', { household_id: this.householdId, question, history });
  }
  async markNotificationsRead(ids: string[]) {
    if (ids.length) must(await this.db().from('notifications').update({ read_at: new Date().toISOString() }).in('id', ids));
  }
  async setNotificationSettings(s: Record<string, boolean>) {
    const { data: auth } = await this.db().auth.getUser();
    must(await this.db().from('user_preferences').upsert({ user_id: auth.user!.id, notification_settings: s }, { onConflict: 'user_id' }));
  }
  async invite(email: string, role: 'adult' | 'admin') {
    const token = must(await this.db().rpc('create_invitation', { p_household: this.householdId, p_email: email, p_role: role })) as string;
    return { link: `familyledger://invite?token=${token}` };
  }
  async addDependent(name: string, color?: string) {
    const id = must(await this.db().rpc('add_dependent', { p_household: this.householdId, p_name: name })) as string;
    if (color) await this.db().from('household_members').update({ color }).eq('id', id);
  }
  async updateMember(memberId: string, patch: { displayName?: string; role?: 'admin' | 'adult'; color?: string }) {
    must(await this.db().from('household_members').update({ ...(patch.displayName ? { display_name: patch.displayName } : {}), ...(patch.role ? { role: patch.role } : {}), ...(patch.color ? { color: patch.color } : {}) }).eq('id', memberId));
  }
  async removeMember(memberId: string) {
    must(await this.db().rpc('remove_member', { p_member: memberId }));
  }
  async transferOwnership(memberId: string) {
    must(await this.db().rpc('transfer_ownership', { p_household: this.householdId, p_member: memberId }));
  }
  async setPrivateTotalsOptIn(optIn: boolean) {
    const { data: auth } = await this.db().auth.getUser();
    must(await this.db().from('household_members').update({ contributes_private_totals: optIn }).eq('household_id', this.householdId).eq('user_id', auth.user!.id));
  }
  async exportMyData() {
    return callFunction('account/export', {});
  }
  async deleteAccount() {
    await callFunction('account/delete', { confirm: 'DELETE' });
    await this.db().auth.signOut();
  }
}

function toDraft(receiptId: string, d: any, rec: any, warnings: string[], matches: any[]): ReceiptDraft {
  return {
    receiptId,
    simulated: !!d.simulated,
    merchantName: d.merchant_name,
    purchaseDate: d.purchase_date,
    receiptNumber: d.receipt_number,
    cardLast4: d.card_last4,
    subtotal: d.subtotal_cents,
    tax: d.tax_cents,
    discount: d.discount_cents,
    shipping: d.shipping_cents,
    tip: d.tip_cents,
    fees: d.fees_cents,
    total: d.total_cents,
    lineItems: (d.line_items ?? []).map((li: any) => ({ description: li.description, quantity: Number(li.quantity), unitPrice: li.unit_price_cents, amount: li.amount_cents, discount: li.discount_cents ?? 0, categoryId: li.category_id, forMemberId: li.for_member_id ?? null })),
    confidence: d.confidence ?? 0.5,
    warnings: warnings ?? [],
    matches: (matches ?? []).map((m: any) => ({ transactionId: m.transaction_id, decision: m.decision, score: m.score, reasons: m.reasons })),
    reconciles: !!rec.ok,
    differenceCents: rec.difference_cents ?? null,
  };
}
