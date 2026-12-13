import Anthropic from '@anthropic-ai/sdk';
import {
  ASSISTANT_SYSTEM_PROMPT,
  asUntrustedData,
  classifyEmail,
  describeResult,
  EmailExtractionSchema,
  EXTRACTION_SYSTEM_PROMPT,
  parseMoney,
  parseQuestion,
  ReceiptExtractionSchema,
  runTool,
  sanitizeToolCall,
  TOOL_SCHEMAS,
  type AssistantData,
  type EmailExtraction,
  type ReceiptExtraction,
  type ToolResult,
} from './core/index.ts';
import { env } from './env.ts';

// Server-side refusal fallback: if the primary model declines, the API retries on a
// fallback model chosen by refusal category, inside the same call.
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

let client: Anthropic | null = null;
function anthropic(): Anthropic | null {
  const key = env.anthropicKey();
  if (!key) return null;
  client ??= new Anthropic({ apiKey: key, maxRetries: 3, timeout: 120_000 });
  return client;
}
export const aiConfigured = () => env.anthropicKey() !== null;

const nullableString = { type: ['string', 'null'] };
const money = { type: ['string', 'null'], description: 'Decimal string like "12.34", or null if absent' };
const lineItem = {
  type: 'object',
  additionalProperties: false,
  required: ['description', 'quantity', 'unit_price', 'amount', 'discount', 'suggested_category'],
  properties: {
    description: { type: 'string' },
    quantity: { type: 'number' },
    unit_price: money,
    amount: money,
    discount: money,
    suggested_category: { ...nullableString, description: 'One of the provided category keys' },
  },
};
const receiptProps = {
  merchant_name: nullableString,
  merchant_address: nullableString,
  purchase_date: { ...nullableString, description: 'YYYY-MM-DD' },
  purchase_time: nullableString,
  receipt_number: nullableString,
  order_number: nullableString,
  invoice_number: nullableString,
  currency: { type: 'string', description: 'ISO 4217, default USD' },
  line_items: { type: 'array', items: lineItem },
  subtotal: money,
  discount_total: money,
  tax: money,
  shipping: money,
  tip: money,
  fees: money,
  total: money,
  payment_method: nullableString,
  card_last4: { ...nullableString, description: 'Exactly 4 digits or null. Never more.' },
  confidence: { type: 'number', description: '0..1 overall extraction confidence' },
  notes: nullableString,
};
const RECEIPT_JSON_SCHEMA = { type: 'object', additionalProperties: false, required: Object.keys(receiptProps), properties: receiptProps };
const emailProps = {
  ...receiptProps,
  document_type: { type: 'string', enum: [...EmailExtractionSchema.shape.document_type.options] },
  payment_status: { type: 'string', enum: ['paid', 'unpaid', 'pending', 'unknown'] },
  payment_date: nullableString,
  due_date: nullableString,
  is_recurring: { type: 'boolean' },
};
const EMAIL_JSON_SCHEMA = { type: 'object', additionalProperties: false, required: Object.keys(emailProps), properties: emailProps };

export interface AiMeta {
  simulated: boolean;
  model: string | null;
  inputTokens?: number;
  outputTokens?: number;
}

export type ReceiptInput = { mimeType: string; base64: string };

async function structured(content: Anthropic.Beta.BetaContentBlockParam[], schema: Record<string, unknown>, effort: 'low' | 'medium' | 'high'): Promise<{ raw: unknown; meta: AiMeta }> {
  const c = anthropic()!;
  const response = await c.beta.messages.create({
    model: env.anthropicModel(),
    max_tokens: 16000,
    betas: [FALLBACK_BETA],
    fallbacks: 'default',
    system: EXTRACTION_SYSTEM_PROMPT,
    output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }],
  });
  if (response.stop_reason === 'refusal') throw new Error('The AI service declined to process this document');
  if (response.stop_reason === 'max_tokens') throw new Error('Document too long to extract in one pass');
  const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  return {
    raw: JSON.parse(text),
    meta: { simulated: false, model: response.model, inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens },
  };
}

/** Extract a scanned/uploaded receipt (images and/or PDF pages). */
export async function extractReceipt(files: ReceiptInput[], categoryKeys: string[]): Promise<{ data: ReceiptExtraction; meta: AiMeta }> {
  if (!aiConfigured()) return simulatedReceipt();
  const content: Anthropic.Beta.BetaContentBlockParam[] = files.map((f) =>
    f.mimeType === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: f.base64 } }
      : { type: 'image', source: { type: 'base64', media_type: f.mimeType as 'image/jpeg' | 'image/png' | 'image/webp', data: f.base64 } },
  );
  content.push({
    type: 'text',
    text: `Extract this purchase receipt (${files.length} page/image(s), in order; long receipts may span several images).
Choose suggested_category for each line item from these keys only: ${categoryKeys.join(', ')}.
Money as decimal strings. Return null for fields that are not printed.`,
  });
  const { raw, meta } = await structured(content, RECEIPT_JSON_SCHEMA, 'medium');
  return { data: ReceiptExtractionSchema.parse(raw), meta };
}

/** Extract structured purchase info from an email that already passed the rule-based classifier. */
export async function extractEmail(email: { from: string; subject: string; text: string; receivedDate: string }, categoryKeys: string[], pdfAttachment?: string): Promise<{ data: EmailExtraction; meta: AiMeta }> {
  if (!aiConfigured()) return simulatedEmail(email);
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (pdfAttachment) content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdfAttachment } });
  content.push({
    type: 'text',
    text: `Classify and extract this email. Received ${email.receivedDate}. Category keys: ${categoryKeys.join(', ')}.
Unpaid bills and reminders are payment_status "unpaid". Shipping/delivery notices are not purchases.
${asUntrustedData('email', `From: ${email.from}\nSubject: ${email.subject}\n\n${email.text}`)}`,
  });
  const { raw, meta } = await structured(content, EMAIL_JSON_SCHEMA, 'low');
  return { data: EmailExtractionSchema.parse(raw), meta };
}

// ---------- Ledger AI ----------

export interface AssistantAnswer {
  answer: string;
  results: ToolResult[];
  meta: AiMeta;
}

export async function askLedger(question: string, history: { role: 'user' | 'assistant'; content: string }[], data: AssistantData): Promise<AssistantAnswer> {
  const c = anthropic();
  if (!c) {
    const call = parseQuestion(question, data);
    if (!call) return { answer: "I can answer questions about totals, categories, merchants, subscriptions, projects and large purchases. Try “How much did we spend on groceries last month?”", results: [], meta: { simulated: true, model: null } };
    const r = runTool(call, data);
    return { answer: describeResult(r), results: [r], meta: { simulated: true, model: null } };
  }
  const tools: Anthropic.Beta.BetaTool[] = TOOL_SCHEMAS.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema as Anthropic.Beta.BetaTool.InputSchema }));
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    ...history.slice(-10).map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: `Today is ${data.today}. Household members: ${data.members.map((m) => m.displayName).join(', ')}. Projects: ${data.projects.map((p) => p.name).join('; ') || 'none'}.\n\nQuestion: ${question}` },
  ];
  const results: ToolResult[] = [];
  let inputTokens = 0;
  let outputTokens = 0;
  let model: string | null = null;
  for (let turn = 0; turn < 5; turn++) {
    const response = await c.beta.messages.create({
      model: env.anthropicModel(),
      max_tokens: 4000,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      system: [{ type: 'text', text: ASSISTANT_SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      output_config: { effort: 'low' },
      tools,
      tool_choice: { type: 'auto' },
      messages,
    });
    inputTokens += response.usage.input_tokens;
    outputTokens += response.usage.output_tokens;
    model = response.model;
    if (response.stop_reason === 'refusal') return { answer: "I can't help with that request.", results, meta: { simulated: false, model, inputTokens, outputTokens } };
    const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
    if (response.stop_reason !== 'tool_use' || toolUses.length === 0) {
      const answer = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim();
      return { answer, results, meta: { simulated: false, model, inputTokens, outputTokens } };
    }
    messages.push({ role: 'assistant', content: response.content as Anthropic.Beta.BetaContentBlockParam[] });
    const toolResults: Anthropic.Beta.BetaToolResultBlockParam[] = toolUses.map((tu) => {
      const call = sanitizeToolCall({ tool: tu.name, args: tu.input });
      if (!call) return { type: 'tool_result', tool_use_id: tu.id, is_error: true, content: 'Unknown tool or invalid arguments' };
      const r = runTool(call, data);
      results.push(r);
      // Send the model facts only (no transaction ids) — the app renders the supporting links.
      return { type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify({ title: r.title, range: r.range, facts: r.facts.map(({ label, value, kind }) => ({ label, value, kind })) }) };
    });
    messages.push({ role: 'user', content: toolResults });
  }
  return { answer: results.map(describeResult).join('\n\n'), results, meta: { simulated: false, model, inputTokens, outputTokens } };
}

// ---------- simulated mode (no ANTHROPIC_API_KEY): clearly labelled, deterministic ----------

function simulatedReceipt(): { data: ReceiptExtraction; meta: AiMeta } {
  const data = ReceiptExtractionSchema.parse({
    merchant_name: 'Walmart Supercenter (SIMULATED)',
    purchase_date: new Date().toISOString().slice(0, 10),
    receipt_number: `SIM-${Date.now()}`,
    line_items: [
      { description: 'Whole Milk 1 gal', quantity: 2, unit_price: '3.48', amount: '6.96', suggested_category: 'groceries' },
      { description: 'Tide Pods 42ct', quantity: 1, unit_price: '13.97', amount: '13.97', suggested_category: 'household_supplies' },
      { description: 'Rawlings Baseballs 6pk', quantity: 1, unit_price: '24.97', amount: '24.97', suggested_category: 'baseball.equipment' },
    ],
    subtotal: '45.90',
    tax: '3.10',
    total: '49.00',
    payment_method: 'Visa',
    card_last4: '3318',
    confidence: 0.5,
    notes: 'Simulated extraction — configure ANTHROPIC_API_KEY for real AI scanning.',
  });
  return { data, meta: { simulated: true, model: null } };
}

function simulatedEmail(email: { from: string; subject: string; text: string; receivedDate: string }): { data: EmailExtraction; meta: AiMeta } {
  const amounts = [...email.text.matchAll(/\$\s?([\d,]+\.\d{2})/g)].map((m) => parseMoney(m[1]!));
  const total = amounts.length ? Math.max(...amounts) : null;
  const domain = /@([\w.-]+)/.exec(email.from)?.[1]?.split('.').slice(-2, -1)[0] ?? null;
  const order = /(?:order|invoice|receipt)\s*(?:#|number|no\.?)\s*:?\s*([A-Z0-9-]{4,})/i.exec(email.subject + ' ' + email.text)?.[1] ?? null;
  const rules = classifyEmail({ from: email.from, subject: email.subject, text: email.text });
  const unpaid = rules.docType === 'unpaid_invoice' || rules.docType === 'payment_reminder';
  const data = EmailExtractionSchema.parse({
    merchant_name: domain ? domain.charAt(0).toUpperCase() + domain.slice(1) : null,
    purchase_date: email.receivedDate,
    order_number: order,
    total: total === null ? null : (total / 100).toFixed(2),
    line_items: [],
    document_type: rules.docType,
    payment_status: unpaid ? 'unpaid' : rules.action === 'create_expense' ? 'paid' : 'unknown',
    confidence: 0.4,
    notes: 'Simulated extraction',
  });
  return { data, meta: { simulated: true, model: null } };
}
