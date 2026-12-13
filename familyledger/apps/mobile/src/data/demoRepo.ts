/**
 * DEMO MODE. A fictional "Dyson Household" generated on the device by the same financial engine the server uses.
 * It never talks to Supabase, never touches real accounts, and is stored under its own local key — demo data
 * cannot mix with real financial data. Edits persist locally until "Reset demo data".
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  allocateReceipt,
  categorize,
  describeResult,
  generateDemoData,
  monthKey,
  normalizeMerchant,
  parseQuestion,
  reconcileReceipt,
  ruleFromCorrection,
  runTool,
  todayIn,
  type Budget,
  type MerchantRule,
  type PrivateContribution,
  type Project,
  type Transaction,
} from '@familyledger/core';
import { deriveBills, deriveRecurring } from './derive';
import type { BillRow, CategoryRow, EmailConnectionRow, LedgerRepo, MemberRow, NotificationRow, ReceiptDraft, ReceiptRow, RecurringRow, ReviewItem, Snapshot, TransactionInput } from './types';

const KEY = 'familyledger.demo.v1';
const VIEWER = 'm-john';

interface DemoState {
  version: 1;
  createdFor: string;
  transactions: Transaction[];
  budgets: Budget[];
  projects: Project[];
  categories: CategoryRow[];
  members: MemberRow[];
  rules: MerchantRule[];
  review: ReviewItem[];
  recurringStatus: Record<string, { status: RecurringRow['status']; isSubscription?: boolean }>;
  billStatus: Record<string, BillRow['status']>;
  notifications: NotificationRow[];
  emailConnections: EmailConnectionRow[];
  receipts: ReceiptRow[];
  drafts: Record<string, ReceiptDraft>;
  notificationSettings: Record<string, boolean>;
  merges: { keep: string; duplicate: string; reason?: string; at?: string }[];
  merged: Record<string, Transaction>;
  seq: number;
}

const id = (s: DemoState, prefix: string) => `${prefix}-${Date.now().toString(36)}-${(s.seq++).toString(36)}`;

function initial(today: string): DemoState {
  const d = generateDemoData(today);
  const members: MemberRow[] = d.members.map((m) => ({ ...m, userId: m.role === 'dependent' ? null : `demo-user-${m.id}`, contributesPrivateTotals: m.id === 'm-kayla' }));
  const transactions = [...d.transactions];
  // A duplicate pair (same purchase recorded from a scan and an email) to demonstrate review → merge/unmerge.
  const target = transactions.find((t) => t.merchantName === 'Target' && t.kind === 'purchase' && t.status === 'posted' && t.date < today);
  const review: ReviewItem[] = transactions.filter((t) => t.needsReview).map((t) => ({ id: `rv-${t.id}`, itemType: 'transaction', itemId: t.id, reason: t.description ?? 'Needs review', createdAt: `${t.date}T12:00:00Z` }));
  if (target) {
    const dup: Transaction = { ...target, id: `${target.id}-dup`, source: 'receipt_scan', needsReview: true, description: 'Scanned receipt', allocations: target.allocations.map((a) => ({ ...a, id: `${a.id}-dup`, transactionId: `${target.id}-dup` })) };
    transactions.push(dup);
    review.push({ id: `rv-dup-${target.id}`, itemType: 'match', itemId: dup.id, candidateId: target.id, reason: 'Possible duplicate: same store, amount and date, but no shared receipt or order number', createdAt: `${target.date}T13:00:00Z` });
  }
  return {
    version: 1,
    createdFor: today,
    transactions,
    budgets: d.budgets,
    projects: d.projects,
    categories: d.categories.map((c) => ({ ...c, key: c.id })),
    members,
    rules: [ruleFromCorrection('rule-food-lion', 'Food Lion', 'groceries', 10)],
    review,
    recurringStatus: {},
    billStatus: {},
    notifications: [
      { id: 'n1', type: 'budget_alert', title: 'Dining: 75% used', body: 'Demo alert — budgets notify at 50/75/90/100% and when over.', route: '/budgets', createdAt: new Date().toISOString(), read: false },
      { id: 'n2', type: 'price_increase', title: 'Spectrum went up', body: '$79.99 → $84.99 (+6%). About $60 more a year.', route: '/recurring', createdAt: new Date().toISOString(), read: false },
      { id: 'n3', type: 'review_needed', title: 'Items need review', body: 'A few imported items need a quick look before they count.', route: '/review', createdAt: new Date().toISOString(), read: false },
    ],
    emailConnections: [
      { id: 'ec-demo', provider: 'gmail', email: 'john.demo@example.invalid', status: 'active', lastSyncedAt: new Date(Date.now() - 3_600_000).toISOString(), lastError: null, importFrom: d.transactions.at(-1)?.date ?? today, retention: 'keep_extracted', defaultVisibility: 'private', simulated: true },
    ],
    receipts: [],
    drafts: {},
    notificationSettings: { budget_alerts: true, bills: true, weekly_summary: false, monthly_summary: true, price_increases: true },
    merges: [],
    merged: {},
    seq: 1,
  };
}

export class DemoRepo implements LedgerRepo {
  readonly mode = 'demo' as const;
  private state: DemoState | null = null;

  private async s(): Promise<DemoState> {
    if (this.state) return this.state;
    const raw = await AsyncStorage.getItem(KEY).catch(() => null);
    const today = todayIn('America/New_York');
    let parsed: DemoState | null = null;
    try {
      parsed = raw ? (JSON.parse(raw) as DemoState) : null;
    } catch {
      parsed = null;
    }
    // Regenerate when the calendar month changes so "12 months of history" stays current.
    this.state = parsed && parsed.version === 1 && monthKey(parsed.createdFor) === monthKey(today) ? parsed : initial(today);
    await this.persist();
    return this.state;
  }

  private async persist() {
    if (this.state) await AsyncStorage.setItem(KEY, JSON.stringify(this.state)).catch(() => {});
  }

  async reset() {
    this.state = initial(todayIn('America/New_York'));
    await this.persist();
  }

  async load(): Promise<Snapshot> {
    const s = await this.s();
    const today = todayIn('America/New_York');
    // The viewer (John) never sees other members' private transactions; opted-in members contribute monthly totals only.
    const visible = s.transactions.filter((t) => t.visibility === 'shared' || t.paidByMemberId === VIEWER);
    const privateContributions: PrivateContribution[] = [];
    for (const m of s.members.filter((x) => x.id !== VIEWER && x.contributesPrivateTotals)) {
      const byMonth = new Map<string, number>();
      for (const t of s.transactions) if (t.visibility === 'private' && t.paidByMemberId === m.id && t.kind === 'purchase' && t.status === 'posted') byMonth.set(monthKey(t.date), (byMonth.get(monthKey(t.date)) ?? 0) + t.amount);
      for (const [month, amount] of byMonth) privateContributions.push({ memberId: m.id, month, amount });
    }
    const recurring = deriveRecurring(s.transactions, today, s.recurringStatus);
    return {
      mode: 'demo',
      household: { id: 'demo-household', name: 'Dyson Household', timezone: 'America/New_York', currency: 'USD', isDemo: true },
      me: { userId: 'demo-user-m-john', memberId: VIEWER, role: 'owner', email: 'john.demo@example.invalid', displayName: 'John' },
      members: s.members,
      categories: s.categories.filter((c) => !c.archived),
      transactions: visible,
      budgets: s.budgets,
      projects: s.projects,
      rules: s.rules,
      recurring,
      bills: deriveBills(recurring, s.transactions, today, s.billStatus),
      review: s.review,
      merges: s.merges.map((m) => ({ keepId: m.keep, duplicateId: m.duplicate, reason: m.reason ?? `Merged ${s.merged[m.duplicate]?.merchantName ?? 'duplicate'} (${s.merged[m.duplicate]?.date ?? ''})`, mergedAt: m.at ?? null })),
      notifications: s.notifications,
      emailConnections: s.emailConnections,
      receipts: s.receipts,
      privateContributions,
      notificationSettings: s.notificationSettings,
      today,
    };
  }

  async saveTransaction(input: TransactionInput) {
    const s = await this.s();
    const total = input.allocations.reduce((a, b) => a + b.amount, 0);
    if (total !== input.amount) throw new Error('Split amounts must add up to the total.');
    const tid = input.id ?? id(s, 't');
    const txn: Transaction = {
      id: tid,
      householdId: 'demo-household',
      kind: input.kind,
      status: input.status,
      amount: input.amount,
      currency: 'USD',
      date: input.date,
      merchantName: input.merchantName,
      description: input.description,
      paidByMemberId: input.paidByMemberId,
      visibility: input.visibility,
      paymentAccountType: input.paymentAccountType,
      paymentLast4: input.paymentLast4 ?? null,
      refundOfId: input.refundOfId ?? null,
      source: input.source ?? 'manual',
      needsReview: false,
      isDemo: true,
      allocations: input.allocations.map((a, i) => ({ id: `${tid}-a${i}`, transactionId: tid, amount: a.amount, categoryId: a.categoryId, forMemberId: a.forMemberId, projectId: a.projectId, isReimbursable: a.isReimbursable, isBusiness: a.isBusiness })),
      lineItems: input.lineItems?.map((li, i) => ({ id: `${tid}-li${i}`, description: li.description, quantity: li.quantity, unitPrice: li.unitPrice ?? li.amount, amount: li.amount, discount: li.discount, categoryId: li.categoryId, forMemberId: li.forMemberId })),
    };
    const idx = s.transactions.findIndex((t) => t.id === tid);
    if (idx >= 0) s.transactions[idx] = { ...s.transactions[idx]!, ...txn, source: s.transactions[idx]!.source };
    else s.transactions.unshift(txn);
    if (input.receiptId) {
      const r = s.receipts.find((x) => x.id === input.receiptId);
      if (r) Object.assign(r, { status: 'confirmed', transactionId: tid, merchantName: input.merchantName, total: input.amount, purchaseDate: input.date });
      delete s.drafts[input.receiptId];
    }
    if (input.rememberMerchantRule && input.merchantName && input.allocations.length === 1 && input.allocations[0]!.categoryId) {
      s.rules = s.rules.filter((r) => r.pattern !== normalizeMerchant(input.merchantName!));
      s.rules.push(ruleFromCorrection(id(s, 'rule'), input.merchantName, input.allocations[0]!.categoryId, 50));
    }
    await this.persist();
    return tid;
  }

  async deleteTransaction(tid: string) {
    const s = await this.s();
    s.transactions = s.transactions.filter((t) => t.id !== tid);
    s.review = s.review.filter((r) => r.itemId !== tid && r.candidateId !== tid);
    await this.persist();
  }

  async mergeTransactions(keep: string, duplicate: string, reason = 'Same purchase') {
    const s = await this.s();
    const dup = s.transactions.find((t) => t.id === duplicate);
    if (!dup) throw new Error('Transaction not found');
    s.transactions = s.transactions.filter((t) => t.id !== duplicate);
    s.merged[duplicate] = dup;
    s.merges.push({ keep, duplicate, reason: `${reason}: ${dup.merchantName ?? 'duplicate'} ${dup.date} (${dup.source})`, at: new Date().toISOString() });
    s.review = s.review.filter((r) => ![keep, duplicate].includes(r.itemId));
    const k = s.transactions.find((t) => t.id === keep);
    if (k) k.needsReview = false;
    await this.persist();
  }

  async unmergeTransaction(keep: string, duplicate: string) {
    const s = await this.s();
    const dup = s.merged[duplicate];
    if (!dup) throw new Error('Nothing to unmerge');
    s.transactions.push({ ...dup, needsReview: false });
    delete s.merged[duplicate];
    s.merges = s.merges.filter((m) => !(m.keep === keep && m.duplicate === duplicate));
    await this.persist();
  }

  async resolveReview(reviewId: string) {
    const s = await this.s();
    const item = s.review.find((r) => r.id === reviewId);
    s.review = s.review.filter((r) => r.id !== reviewId);
    const t = item && s.transactions.find((x) => x.id === item.itemId);
    if (t) t.needsReview = false;
    await this.persist();
  }

  async recategorizeMerchant(merchant: string, categoryId: string, applyToPast: boolean) {
    const s = await this.s();
    const key = normalizeMerchant(merchant);
    s.rules = s.rules.filter((r) => r.pattern !== key);
    s.rules.push(ruleFromCorrection(id(s, 'rule'), merchant, categoryId, 50));
    let n = 0;
    if (applyToPast) {
      for (const t of s.transactions) {
        if (t.merchantName && normalizeMerchant(t.merchantName) === key && t.allocations.length === 1) {
          t.allocations[0]!.categoryId = categoryId;
          n++;
        }
      }
    }
    await this.persist();
    return n;
  }

  async saveBudget(b: Partial<Budget> & { name: string; amount: number; period: Budget['period'] }) {
    const s = await this.s();
    if (b.id) s.budgets = s.budgets.map((x) => (x.id === b.id ? { ...x, ...b } as Budget : x));
    else s.budgets.push({ ...b, id: id(s, 'b') } as Budget);
    await this.persist();
  }
  async deleteBudget(bid: string) {
    const s = await this.s();
    s.budgets = s.budgets.filter((b) => b.id !== bid);
    await this.persist();
  }

  async saveCategory(c: { id?: string; name: string; parentId: string | null; color?: string; icon?: string; classification: CategoryRow['classification'] }) {
    const s = await this.s();
    if (c.id) s.categories = s.categories.map((x) => (x.id === c.id ? { ...x, ...c, id: x.id } : x));
    else s.categories.push({ ...c, id: id(s, 'c'), key: null });
    await this.persist();
  }
  async archiveCategory(cid: string) {
    const s = await this.s();
    const c = s.categories.find((x) => x.id === cid);
    if (c) c.archived = true;
    await this.persist();
  }
  async deleteRule(rid: string) {
    const s = await this.s();
    s.rules = s.rules.filter((r) => r.id !== rid);
    await this.persist();
  }

  async saveProject(p: Partial<Project> & { name: string }) {
    const s = await this.s();
    if (p.id) s.projects = s.projects.map((x) => (x.id === p.id ? { ...x, ...p } as Project : x));
    else s.projects.push({ startDate: null, endDate: null, budget: null, memberIds: [], ...p, id: id(s, 'p') } as Project);
    await this.persist();
  }
  async deleteProject(pid: string) {
    const s = await this.s();
    s.projects = s.projects.filter((p) => p.id !== pid);
    for (const t of s.transactions) for (const a of t.allocations) if (a.projectId === pid) a.projectId = null;
    await this.persist();
  }

  async setRecurringStatus(rid: string, status: RecurringRow['status'], isSubscription?: boolean) {
    const s = await this.s();
    s.recurringStatus[rid] = { status, isSubscription: isSubscription ?? s.recurringStatus[rid]?.isSubscription };
    await this.persist();
  }
  async setBillStatus(bid: string, status: BillRow['status']) {
    const s = await this.s();
    s.billStatus[bid] = status;
    await this.persist();
  }

  /** Demo scanning is a labelled simulation — no image leaves the device. */
  async scanReceipt(files: { uri: string }[]): Promise<ReceiptDraft> {
    const s = await this.s();
    if (!files.length) throw new Error('Add at least one photo or PDF.');
    const today = todayIn('America/New_York');
    const receiptId = id(s, 'r');
    const cat = (k: string) => s.categories.find((c) => c.id === k)?.id ?? null;
    const items = [
      { description: 'Whole Milk 1 gal', quantity: 2, unitPrice: 348, amount: 696, discount: 0, categoryId: cat('groceries'), forMemberId: null },
      { description: 'Tide Pods 42ct', quantity: 1, unitPrice: 1397, amount: 1397, discount: 0, categoryId: cat('household_supplies'), forMemberId: null },
      { description: 'Rawlings Baseballs 6pk', quantity: 1, unitPrice: 2497, amount: 2497, discount: 0, categoryId: cat('baseball.equipment'), forMemberId: 'm-jaden' },
      { description: 'Crayola Markers', quantity: 1, unitPrice: 597, amount: 597, discount: 0, categoryId: cat('children.kamya') ?? cat('children'), forMemberId: 'm-kamya' },
    ];
    for (const li of items) {
      const r = categorize({ merchantName: 'Walmart Supercenter', description: li.description }, s.rules);
      if (!li.categoryId && r.categoryKey) li.categoryId = r.categoryKey;
    }
    const tax = 351;
    const total = items.reduce((a, b) => a + b.amount, 0) + tax;
    const rec = reconcileReceipt({ lineItems: items.map((li, i) => ({ id: String(i), amount: li.amount, discount: li.discount })), tax, total });
    allocateReceipt('draft', { lineItems: items.map((li, i) => ({ id: String(i), amount: li.amount, categoryId: li.categoryId, forMemberId: li.forMemberId })), total });
    const draft: ReceiptDraft = {
      receiptId,
      simulated: true,
      merchantName: 'Walmart Supercenter',
      purchaseDate: today,
      receiptNumber: `DEMO-${receiptId.slice(-5).toUpperCase()}`,
      cardLast4: '3318',
      subtotal: total - tax,
      tax,
      discount: null,
      shipping: null,
      tip: null,
      fees: null,
      total,
      lineItems: items,
      confidence: 0.92,
      warnings: ['Demo mode: this is a simulated extraction. Connect a live household to scan real receipts.'],
      matches: [],
      reconciles: rec.ok,
      differenceCents: rec.difference,
    };
    s.receipts.unshift({ id: receiptId, status: 'needs_review', merchantName: draft.merchantName, purchaseDate: today, total, transactionId: null, createdAt: new Date().toISOString(), thumbnailUri: files[0]!.uri });
    s.drafts[receiptId] = draft;
    await this.persist();
    return draft;
  }

  async discardReceipt(rid: string) {
    const s = await this.s();
    s.receipts = s.receipts.filter((r) => r.id !== rid);
    delete s.drafts[rid];
    await this.persist();
  }

  async getDraft(rid: string) {
    return (await this.s()).drafts[rid] ?? null;
  }

  async connectEmail(provider: 'gmail' | 'outlook', opts: { importFrom: string; defaultVisibility: 'private' | 'shared'; retention: EmailConnectionRow['retention'] }) {
    const s = await this.s();
    s.emailConnections.push({ id: id(s, 'ec'), provider, email: `john.demo.${provider}@example.invalid`, status: 'active', lastSyncedAt: null, lastError: null, importFrom: opts.importFrom, retention: opts.retention, defaultVisibility: opts.defaultVisibility, simulated: true });
    await this.persist();
    return { simulated: true, message: 'Demo mailbox connected (simulated — no real email is accessed in demo mode).' };
  }
  async syncEmail(cid: string) {
    const s = await this.s();
    const c = s.emailConnections.find((x) => x.id === cid);
    if (c) c.lastSyncedAt = new Date().toISOString();
    await this.persist();
    return { summary: 'Demo mailbox is up to date. No new financial emails.' };
  }
  async disconnectEmail(cid: string, retention: EmailConnectionRow['retention']) {
    const s = await this.s();
    const c = s.emailConnections.find((x) => x.id === cid);
    if (c) Object.assign(c, { status: 'disconnected', retention });
    await this.persist();
  }

  async ask(question: string) {
    const snap = await this.load();
    const data = { transactions: snap.transactions, categories: snap.categories, members: snap.members, projects: snap.projects, today: snap.today };
    const call = parseQuestion(question, data);
    if (!call) return { answer: 'I can answer questions about totals, categories, merchants, members, subscriptions, projects and large purchases. Try “How much did we spend on groceries last month?”', results: [], simulated: true };
    const r = runTool(call, data);
    return { answer: describeResult(r), results: [r], simulated: true };
  }

  async markNotificationsRead(ids: string[]) {
    const s = await this.s();
    for (const n of s.notifications) if (ids.includes(n.id)) n.read = true;
    await this.persist();
  }
  async setNotificationSettings(v: Record<string, boolean>) {
    const s = await this.s();
    s.notificationSettings = v;
    await this.persist();
  }
  async invite(email: string) {
    return { link: `familyledger://invite?token=demo-${encodeURIComponent(email)}` };
  }
  async addDependent(name: string, color?: string) {
    const s = await this.s();
    s.members.push({ id: id(s, 'm'), displayName: name, role: 'dependent', color: color ?? '#0EA5E9', userId: null, contributesPrivateTotals: false });
    await this.persist();
  }
  async updateMember(mid: string, patch: { displayName?: string; role?: 'admin' | 'adult'; color?: string }) {
    const s = await this.s();
    const m = s.members.find((x) => x.id === mid);
    if (m) Object.assign(m, patch);
    await this.persist();
  }
  async transferOwnership(memberId: string) {
    const s = await this.s();
    const target = s.members.find((m) => m.id === memberId);
    if (!target || target.role === 'dependent') throw new Error('Ownership can only go to an adult member.');
    for (const m of s.members) if (m.role === 'owner') m.role = 'admin';
    target.role = 'owner';
    await this.persist();
  }
  async removeMember(mid: string) {
    const s = await this.s();
    if (mid === VIEWER) throw new Error('Transfer ownership before leaving.');
    s.members = s.members.filter((m) => m.id !== mid);
    await this.persist();
  }
  async setPrivateTotalsOptIn(optIn: boolean) {
    const s = await this.s();
    const m = s.members.find((x) => x.id === VIEWER);
    if (m) m.contributesPrivateTotals = optIn;
    await this.persist();
  }
  async exportMyData() {
    const s = await this.s();
    return { exported_at: new Date().toISOString(), demo: true, transactions: s.transactions.filter((t) => t.paidByMemberId === VIEWER) };
  }
  async deleteAccount() {
    await AsyncStorage.removeItem(KEY);
    this.state = null;
  }
}
