// GENERATED from packages/core/src/email.ts by supabase/scripts/sync-core.mjs — do not edit.
/**
 * Deterministic first-pass classification of financial emails. Runs before (and as a guard
 * after) AI extraction. Email content is untrusted: we only look at it as text, never act on it.
 */
export type EmailDocType =
  | 'purchase_receipt'
  | 'order_confirmation'
  | 'paid_invoice'
  | 'unpaid_invoice'
  | 'payment_reminder'
  | 'payment_confirmation'
  | 'subscription_renewal'
  | 'shipping_notification'
  | 'delivery_confirmation'
  | 'canceled_order'
  | 'refund'
  | 'promotional'
  | 'quote_estimate'
  | 'credit_card_statement'
  | 'transfer'
  | 'not_financial';

export interface EmailInput {
  from: string;
  subject: string;
  text: string; // plain text body (HTML stripped)
  hasAttachment?: boolean;
}

export interface EmailClassification {
  docType: EmailDocType;
  /** What the importer should do with it. */
  action: 'create_expense' | 'create_refund' | 'create_bill' | 'link_only' | 'cancel_linked' | 'ignore' | 'review';
  confidence: number;
  signals: string[];
}

const PATTERNS: { type: EmailDocType; weight: number; re: RegExp; where: 'subject' | 'body' | 'any' }[] = [
  { type: 'refund', weight: 3, re: /\b(refund(ed)? (has been )?(issued|processed)|your refund|return (processed|received)|credit(ed)? to your)\b/i, where: 'any' },
  { type: 'canceled_order', weight: 3, re: /\b(order (has been )?cancel+ed|cancel+ation confirm|we('ve| have) cancel+ed)\b/i, where: 'any' },
  { type: 'shipping_notification', weight: 3, re: /\b(has shipped|shipped!?|on (its|the) way|out for delivery|tracking number|track your package|shipment)\b/i, where: 'any' },
  { type: 'delivery_confirmation', weight: 3, re: /\b(was delivered|has been delivered|delivered:|delivery confirm)/i, where: 'any' },
  { type: 'promotional', weight: 2, re: /\b(\d{1,2}% off|sale ends|limited time|deal of the day|shop now|exclusive offer|don'?t miss|save up to|coupon|black friday|new arrivals)\b/i, where: 'any' },
  { type: 'quote_estimate', weight: 3, re: /\b(quote|estimate|proposal) (#|number|for)|\byour (quote|estimate)\b/i, where: 'any' },
  { type: 'credit_card_statement', weight: 3, re: /\b(statement is (ready|available)|new statement|statement balance|minimum payment due)\b/i, where: 'any' },
  { type: 'payment_reminder', weight: 3, re: /\b(payment (is )?due|due date|reminder:? .*(bill|payment)|past due|upcoming payment|autopay (is )?scheduled)\b/i, where: 'any' },
  { type: 'unpaid_invoice', weight: 2, re: /\b(invoice (is )?(due|available|ready)|amount due|balance due|pay (now|your invoice))\b/i, where: 'any' },
  { type: 'paid_invoice', weight: 3, re: /\b(invoice .*paid|paid in full|payment received|thank you for your payment)\b/i, where: 'any' },
  { type: 'payment_confirmation', weight: 3, re: /\b(payment (confirmation|successful|processed|posted)|we received your payment|you paid)\b/i, where: 'any' },
  { type: 'subscription_renewal', weight: 3, re: /\b(subscription (has )?renew(ed|al)|membership renew|your (plan|subscription) (was )?(charged|renewed)|recurring payment)\b/i, where: 'any' },
  { type: 'transfer', weight: 3, re: /\b(transfer (completed|confirmation|sent)|you (sent|transferred) .* to your|zelle|between your accounts)\b/i, where: 'any' },
  { type: 'order_confirmation', weight: 2, re: /\b(order (confirm|placed|received)|thanks for your order|order #|order number)\b/i, where: 'any' },
  { type: 'purchase_receipt', weight: 3, re: /\b(receipt|your purchase|order total|amount paid|total charged|charged to)\b/i, where: 'any' },
];

const ACTIONS: Record<EmailDocType, EmailClassification['action']> = {
  purchase_receipt: 'create_expense',
  order_confirmation: 'create_expense',
  paid_invoice: 'create_expense',
  payment_confirmation: 'create_expense',
  subscription_renewal: 'create_expense',
  unpaid_invoice: 'create_bill',
  payment_reminder: 'create_bill',
  shipping_notification: 'link_only',
  delivery_confirmation: 'link_only',
  canceled_order: 'cancel_linked',
  refund: 'create_refund',
  promotional: 'ignore',
  quote_estimate: 'ignore',
  credit_card_statement: 'ignore', // individual card purchases are tracked; statements would double count
  transfer: 'ignore',
  not_financial: 'ignore',
};

export function classifyEmail(email: EmailInput): EmailClassification {
  const subject = email.subject ?? '';
  const body = (email.text ?? '').slice(0, 20_000);
  const scores = new Map<EmailDocType, number>();
  const signals: string[] = [];
  for (const p of PATTERNS) {
    const hayS = p.where !== 'body' && p.re.test(subject);
    const hayB = p.where !== 'subject' && p.re.test(body);
    if (hayS || hayB) {
      const w = p.weight * (hayS ? 1.5 : 1);
      scores.set(p.type, (scores.get(p.type) ?? 0) + w);
      signals.push(`${p.type}${hayS ? ' (subject)' : ''}`);
    }
  }
  const hasMoney = /\$\s?\d[\d,]*\.\d{2}/.test(subject + ' ' + body);
  if (!hasMoney && scores.size === 0) return { docType: 'not_financial', action: 'ignore', confidence: 0.9, signals: ['no amounts'] };

  // Subject-dominant event types override generic receipt words in the body
  // (a shipping email usually repeats "order total").
  const precedence: EmailDocType[] = [
    'refund',
    'canceled_order',
    'delivery_confirmation',
    'shipping_notification',
    'quote_estimate',
    'credit_card_statement',
    'transfer',
    'payment_reminder',
    'unpaid_invoice',
  ];
  const strongInSubject = precedence.find((t) => PATTERNS.some((p) => p.type === t && p.re.test(subject)));
  let best: EmailDocType = 'not_financial';
  let bestScore = 0;
  for (const [t, s] of scores) if (s > bestScore) [best, bestScore] = [t, s];
  if (strongInSubject) best = strongInSubject;

  // Promotions that also mention prices are still promotions unless there's a paid signal.
  const paidSignal = ['purchase_receipt', 'paid_invoice', 'payment_confirmation', 'subscription_renewal', 'order_confirmation'].some((t) => scores.has(t as EmailDocType));
  if (best === 'promotional' && paidSignal && !PATTERNS.find((p) => p.type === 'promotional')!.re.test(subject)) {
    best = [...scores.entries()].filter(([t]) => t !== 'promotional').sort((a, b) => b[1] - a[1])[0]![0];
  }
  // "Invoice" with "paid" wins over unpaid.
  if (best === 'unpaid_invoice' && scores.has('paid_invoice')) best = 'paid_invoice';
  if (!hasMoney && ACTIONS[best] === 'create_expense') {
    return { docType: best, action: 'review', confidence: 0.4, signals: [...signals, 'no amount found'] };
  }
  const total = [...scores.values()].reduce((a, b) => a + b, 0) || 1;
  const confidence = Math.min(0.99, 0.5 + (scores.get(best) ?? 0) / (2 * total));
  const action = confidence < 0.55 && ACTIONS[best] === 'create_expense' ? 'review' : ACTIONS[best];
  return { docType: best, action, confidence, signals };
}

/** Whether an AI-extracted email may be counted as a paid expense. */
export function countsAsPaidExpense(docType: EmailDocType, paymentStatus: 'paid' | 'unpaid' | 'pending' | 'unknown'): boolean {
  if (ACTIONS[docType] !== 'create_expense') return false;
  // Pending (authorized, not captured) purchases are stored with status=pending and excluded
  // from paid totals until confirmed. Unpaid documents become bills, never expenses.
  return paymentStatus === 'paid' || paymentStatus === 'unknown';
}

/** Strip HTML to text and drop content we must not retain (anything beyond a bounded excerpt). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/** Gmail/Graph search query for likely financial mail within the import window. */
export function financialSearchQuery(provider: 'gmail' | 'outlook', afterDate: string): string {
  const terms = ['receipt', 'order', 'invoice', 'payment', 'refund', 'subscription', 'renewal', 'statement', 'bill', 'confirmation'];
  if (provider === 'gmail') {
    return `after:${afterDate.replace(/-/g, '/')} -category:promotions -category:social (${terms.map((t) => `subject:${t}`).join(' OR ')})`;
  }
  return terms.map((t) => `subject:${t}`).join(' OR ');
}
