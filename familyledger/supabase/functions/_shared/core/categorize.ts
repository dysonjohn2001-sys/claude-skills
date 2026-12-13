// GENERATED from packages/core/src/categorize.ts by supabase/scripts/sync-core.mjs — do not edit.
/**
 * Categorization precedence (spec §8): household rules → saved corrections → built-in
 * keyword defaults → AI suggestion → Uncategorized. Rules never execute user regex;
 * matching is plain case-insensitive text to keep it safe and predictable.
 */
export type RuleMatch = 'exact' | 'contains' | 'starts_with';

export interface MerchantRule {
  id: string;
  matchType: RuleMatch;
  pattern: string;
  field: 'merchant' | 'description';
  categoryId: string;
  forMemberId?: string | null;
  priority: number; // lower runs first
}

export interface CategorizationInput {
  merchantName?: string | null;
  description?: string | null;
  aiSuggestion?: { categoryKey: string; confidence: number } | null;
}

export interface CategorizationResult {
  categoryKey: string | null; // rule category id or built-in key
  source: 'household_rule' | 'default_keyword' | 'ai' | 'none';
  ruleId?: string;
  confidence: number;
  forMemberId?: string | null;
}

export function normalizeMerchant(name: string): string {
  return name
    .toLowerCase()
    .replace(/[#*]\s*\d+/g, ' ')
    .replace(/\b(inc|llc|co|corp|store|stores|supercenter|com)\b\.?/g, ' ')
    .replace(/[^a-z0-9&' ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matches(rule: MerchantRule, value: string | null | undefined): boolean {
  if (!value) return false;
  const v = rule.field === 'merchant' ? normalizeMerchant(value) : value.toLowerCase();
  const p = rule.field === 'merchant' ? normalizeMerchant(rule.pattern) : rule.pattern.toLowerCase();
  if (!p) return false;
  switch (rule.matchType) {
    case 'exact':
      return v === p;
    case 'starts_with':
      return v.startsWith(p);
    case 'contains':
      return v.includes(p);
  }
}

/** Built-in keyword defaults keyed to seeded category keys (e.g. "groceries"). */
export const DEFAULT_KEYWORDS: { key: string; words: string[] }[] = [
  { key: 'baseball.equipment', words: ['baseball', 'batting glove', 'bat ', 'cleats', 'glove', 'helmet', 'catcher'] },
  { key: 'baseball.tournament_fees', words: ['tournament', 'perfect game', 'usssa', 'travel ball'] },
  { key: 'healthcare.prescriptions', words: ['rx', 'prescription', 'pharmacy', 'ibuprofen', 'tylenol', 'medication', 'allergy relief'] },
  { key: 'household_supplies', words: ['detergent', 'paper towel', 'toilet paper', 'trash bag', 'cleaner', 'dish soap', 'sponge', 'bleach'] },
  { key: 'groceries', words: ['milk', 'bread', 'eggs', 'banana', 'chicken', 'cheese', 'produce', 'yogurt', 'cereal', 'grocery', 'kroger', 'publix', 'aldi', 'food lion', 'harris teeter'] },
  { key: 'clothing', words: ['shirt', 'jeans', 'socks', 'jacket', 'shoes', 'dress', 'hoodie'] },
  { key: 'dining.coffee', words: ['starbucks', 'coffee', 'dunkin', 'latte'] },
  { key: 'dining.fast_food', words: ["mcdonald", 'chick-fil-a', 'wendy', 'taco bell', 'burger king', 'chipotle', 'subway'] },
  { key: 'dining.restaurants', words: ['restaurant', 'grill', 'olive garden', 'texas roadhouse', 'applebee', 'bistro'] },
  { key: 'transportation.fuel', words: ['shell', 'exxon', 'bp ', 'sunoco', 'wawa', 'sheetz', 'gasoline', 'fuel'] },
  { key: 'utilities.electricity', words: ['duke energy', 'electric', 'dominion energy', 'power co'] },
  { key: 'utilities.internet', words: ['spectrum', 'xfinity', 'comcast', 'internet', 'fiber'] },
  { key: 'utilities.cellular', words: ['verizon', 't-mobile', 'at&t wireless', 'wireless'] },
  { key: 'utilities.water', words: ['water dept', 'water utility', 'water & sewer'] },
  { key: 'subscriptions', words: ['netflix', 'spotify', 'hulu', 'disney+', 'youtube premium', 'icloud', 'apple.com/bill', 'prime membership', 'max.com'] },
  { key: 'travel', words: ['hotel', 'marriott', 'hilton', 'airbnb', 'delta air', 'american airlines', 'southwest', 'expedia'] },
  { key: 'personal_care', words: ['salon', 'barber', 'shampoo', 'lotion', 'toothpaste', 'deodorant'] },
  { key: 'church_giving', words: ['church', 'tithe', 'offering', 'donation'] },
  { key: 'entertainment', words: ['movie', 'cinema', 'amc', 'concert', 'ticketmaster', 'bowling'] },
];

export function defaultKeywordCategory(text: string): string | null {
  const t = ` ${text.toLowerCase()} `;
  for (const { key, words } of DEFAULT_KEYWORDS) {
    if (words.some((w) => t.includes(w))) return key;
  }
  return null;
}

export function categorize(input: CategorizationInput, rules: readonly MerchantRule[], aiThreshold = 0.6): CategorizationResult {
  const ordered = [...rules].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  for (const rule of ordered) {
    const value = rule.field === 'merchant' ? input.merchantName : input.description;
    if (matches(rule, value)) {
      return { categoryKey: rule.categoryId, source: 'household_rule', ruleId: rule.id, confidence: 1, forMemberId: rule.forMemberId ?? null };
    }
  }
  const text = [input.description, input.merchantName].filter(Boolean).join(' ');
  const keyword = text ? defaultKeywordCategory(text) : null;
  if (keyword) return { categoryKey: keyword, source: 'default_keyword', confidence: 0.75 };
  if (input.aiSuggestion && input.aiSuggestion.confidence >= aiThreshold) {
    return { categoryKey: input.aiSuggestion.categoryKey, source: 'ai', confidence: input.aiSuggestion.confidence };
  }
  return { categoryKey: null, source: 'none', confidence: 0 };
}

/** Turn a user correction into a reusable household rule. */
export function ruleFromCorrection(id: string, merchantName: string, categoryId: string, priority = 100): MerchantRule {
  return { id, matchType: 'exact', pattern: normalizeMerchant(merchantName), field: 'merchant', categoryId, priority };
}
