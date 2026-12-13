import type { Budget, Category, Member, MerchantRule, PrivateContribution, Project, Role, ToolResult, Transaction } from '@familyledger/core';

export type Mode = 'demo' | 'live';

export interface HouseholdInfo {
  id: string;
  name: string;
  timezone: string;
  currency: string;
  isDemo: boolean;
}

export interface Me {
  userId: string;
  memberId: string;
  role: Role;
  email: string;
  displayName: string;
}

export interface MemberRow extends Member {
  userId: string | null;
  contributesPrivateTotals: boolean;
  status?: string;
}

export interface CategoryRow extends Category {
  key: string | null;
  archived?: boolean;
}

export interface RecurringRow {
  id: string;
  merchantName: string;
  merchantKey: string;
  frequency: 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'semiannual' | 'annual';
  expectedAmount: number;
  lastAmount: number;
  previousAmount: number | null;
  lastDate: string;
  nextExpectedDate: string;
  isSubscription: boolean;
  status: 'predicted' | 'confirmed' | 'dismissed' | 'ended';
  priceIncreasePct: number | null;
  annualizedCost: number;
}

export interface BillRow {
  id: string;
  payee: string;
  amountDue: number;
  dueDate: string;
  status: 'upcoming' | 'paid' | 'missed' | 'canceled';
  recurringId: string | null;
  paidTransactionId: string | null;
}

export interface ReviewItem {
  id: string;
  itemType: 'transaction' | 'match' | 'receipt' | 'document' | 'recurring' | 'refund';
  itemId: string;
  reason: string;
  createdAt: string;
  candidateId?: string | null; // for duplicate matches
}

export interface NotificationRow {
  id: string;
  type: string;
  title: string;
  body: string | null;
  route: string | null;
  createdAt: string;
  read: boolean;
}

export interface EmailConnectionRow {
  id: string;
  provider: 'gmail' | 'outlook';
  email: string;
  status: 'active' | 'needs_reauth' | 'paused' | 'disconnected';
  lastSyncedAt: string | null;
  lastError: string | null;
  importFrom: string;
  retention: 'keep_extracted' | 'delete_on_disconnect';
  defaultVisibility: 'private' | 'shared';
  simulated: boolean;
}

export interface ReceiptRow {
  id: string;
  status: 'uploaded' | 'processing' | 'needs_review' | 'confirmed' | 'failed';
  merchantName: string | null;
  purchaseDate: string | null;
  total: number | null;
  transactionId: string | null;
  createdAt: string;
  thumbnailUri?: string | null;
}

export interface MergeRow {
  keepId: string;
  duplicateId: string;
  reason: string;
  mergedAt: string | null;
}

export interface Snapshot {
  mode: Mode;
  household: HouseholdInfo;
  me: Me;
  members: MemberRow[];
  categories: CategoryRow[];
  transactions: Transaction[];
  budgets: Budget[];
  projects: Project[];
  rules: MerchantRule[];
  recurring: RecurringRow[];
  bills: BillRow[];
  review: ReviewItem[];
  merges: MergeRow[];
  notifications: NotificationRow[];
  emailConnections: EmailConnectionRow[];
  receipts: ReceiptRow[];
  privateContributions: PrivateContribution[];
  notificationSettings: Record<string, boolean>;
  today: string;
}

export interface TransactionInput {
  id?: string;
  kind: Transaction['kind'];
  status: Transaction['status'];
  amount: number;
  date: string;
  merchantName: string | null;
  description: string | null;
  notes?: string | null;
  paidByMemberId: string | null;
  visibility: 'shared' | 'private';
  paymentAccountType: Transaction['paymentAccountType'];
  paymentLast4?: string | null;
  refundOfId?: string | null;
  source?: Transaction['source'];
  receiptId?: string | null;
  allocations: { amount: number; categoryId: string | null; forMemberId: string | null; projectId: string | null; isReimbursable?: boolean; isBusiness?: boolean }[];
  lineItems?: { description: string; quantity: number; unitPrice: number | null; amount: number; discount: number; categoryId: string | null; forMemberId: string | null }[];
  rememberMerchantRule?: boolean;
}

export interface ReceiptDraft {
  receiptId: string;
  simulated: boolean;
  merchantName: string | null;
  purchaseDate: string;
  receiptNumber: string | null;
  cardLast4: string | null;
  subtotal: number | null;
  tax: number | null;
  discount: number | null;
  shipping: number | null;
  tip: number | null;
  fees: number | null;
  total: number | null;
  lineItems: { description: string; quantity: number; unitPrice: number | null; amount: number; discount: number; categoryId: string | null; forMemberId: string | null }[];
  confidence: number;
  warnings: string[];
  matches: { transactionId: string; decision: 'auto_link' | 'review'; score: number; reasons: string[] }[];
  reconciles: boolean;
  differenceCents: number | null;
}

export interface PickedFile {
  uri: string;
  mimeType: string;
  name: string;
  size: number;
  base64?: string | null;
}

export interface AssistantReply {
  answer: string;
  results: ToolResult[];
  simulated: boolean;
}

export interface LedgerRepo {
  readonly mode: Mode;
  load(): Promise<Snapshot>;
  saveTransaction(input: TransactionInput): Promise<string>;
  deleteTransaction(id: string): Promise<void>;
  mergeTransactions(keepId: string, duplicateId: string, reason: string): Promise<void>;
  unmergeTransaction(keepId: string, duplicateId: string): Promise<void>;
  resolveReview(reviewId: string, status: 'resolved' | 'dismissed'): Promise<void>;
  recategorizeMerchant(merchant: string, categoryId: string, applyToPast: boolean): Promise<number>;
  saveBudget(b: Partial<Budget> & { name: string; amount: number; period: Budget['period'] }): Promise<void>;
  deleteBudget(id: string): Promise<void>;
  saveCategory(c: { id?: string; name: string; parentId: string | null; color?: string; icon?: string; classification: CategoryRow['classification'] }): Promise<void>;
  archiveCategory(id: string): Promise<void>;
  deleteRule(id: string): Promise<void>;
  saveProject(p: Partial<Project> & { name: string }): Promise<void>;
  deleteProject(id: string): Promise<void>;
  setRecurringStatus(id: string, status: RecurringRow['status'], isSubscription?: boolean): Promise<void>;
  setBillStatus(id: string, status: BillRow['status']): Promise<void>;
  scanReceipt(files: PickedFile[]): Promise<ReceiptDraft>;
  getDraft(receiptId: string): Promise<ReceiptDraft | null>;
  discardReceipt(receiptId: string): Promise<void>;
  connectEmail(provider: 'gmail' | 'outlook', opts: { importFrom: string; defaultVisibility: 'private' | 'shared'; retention: EmailConnectionRow['retention'] }): Promise<{ authUrl?: string; simulated?: boolean; message?: string }>;
  syncEmail(connectionId: string): Promise<{ summary: string }>;
  disconnectEmail(connectionId: string, retention: EmailConnectionRow['retention']): Promise<void>;
  ask(question: string, history: { role: 'user' | 'assistant'; content: string }[]): Promise<AssistantReply>;
  markNotificationsRead(ids: string[]): Promise<void>;
  setNotificationSettings(s: Record<string, boolean>): Promise<void>;
  invite(email: string, role: 'adult' | 'admin'): Promise<{ link: string }>;
  addDependent(name: string, color?: string): Promise<void>;
  updateMember(memberId: string, patch: { displayName?: string; role?: 'admin' | 'adult'; color?: string }): Promise<void>;
  removeMember(memberId: string): Promise<void>;
  transferOwnership(memberId: string): Promise<void>;
  setPrivateTotalsOptIn(optIn: boolean): Promise<void>;
  exportMyData(): Promise<unknown>;
  deleteAccount(): Promise<void>;
  reset?(): Promise<void>;
}
