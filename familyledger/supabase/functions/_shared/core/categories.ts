// GENERATED from packages/core/src/categories.ts by supabase/scripts/sync-core.mjs — do not edit.
import type { Category } from './types.ts';

type Def = { key: string; name: string; icon: string; color: string; classification?: Category['classification']; children?: [string, string][] };

/** Prepopulated categories (spec §8). Keys are stable so rules and seeds can reference them. */
const DEFS: Def[] = [
  { key: 'housing', name: 'Housing', icon: 'home', color: '#1E3A8A', children: [['mortgage', 'Mortgage'], ['property_taxes', 'Property Taxes'], ['home_insurance', 'Home Insurance'], ['home_repairs', 'Home Repairs'], ['home_improvements', 'Home Improvements']] },
  { key: 'utilities', name: 'Utilities', icon: 'zap', color: '#0E7490', children: [['electricity', 'Electricity'], ['water', 'Water'], ['internet', 'Internet'], ['cellular', 'Cellular'], ['gas', 'Gas']] },
  { key: 'groceries', name: 'Groceries', icon: 'shopping-cart', color: '#059669' },
  { key: 'transportation', name: 'Transportation', icon: 'truck', color: '#7C3AED', children: [['fuel', 'Fuel'], ['car_payments', 'Car Payments'], ['maintenance', 'Maintenance'], ['insurance', 'Insurance']] },
  { key: 'dining', name: 'Dining', icon: 'coffee', color: '#EA580C', children: [['restaurants', 'Restaurants'], ['fast_food', 'Fast Food'], ['coffee', 'Coffee']] },
  { key: 'children', name: 'Children', icon: 'smile', color: '#DB2777', children: [['jaden', 'Jaden'], ['kamya', 'Kamya'], ['school', 'School'], ['clothing', 'Clothing'], ['activities', 'Activities'], ['childcare', 'Childcare']] },
  { key: 'baseball', name: 'Baseball', icon: 'award', color: '#B91C1C', children: [['tournament_fees', 'Tournament Fees'], ['team_fees', 'Team Fees'], ['equipment', 'Equipment'], ['training', 'Training'], ['private_lessons', 'Private Lessons'], ['hotels', 'Hotels'], ['travel', 'Travel'], ['uniforms', 'Uniforms']] },
  { key: 'healthcare', name: 'Healthcare', icon: 'heart', color: '#DC2626', children: [['medical', 'Medical'], ['dental', 'Dental'], ['vision', 'Vision'], ['prescriptions', 'Prescriptions']] },
  { key: 'household_supplies', name: 'Household Supplies', icon: 'package', color: '#65A30D' },
  { key: 'entertainment', name: 'Entertainment', icon: 'film', color: '#9333EA' },
  { key: 'subscriptions', name: 'Subscriptions', icon: 'repeat', color: '#4F46E5' },
  { key: 'travel', name: 'Travel', icon: 'map', color: '#0284C7' },
  { key: 'shopping', name: 'Shopping', icon: 'shopping-bag', color: '#C026D3' },
  { key: 'clothing', name: 'Clothing', icon: 'tag', color: '#A21CAF' },
  { key: 'personal_care', name: 'Personal Care', icon: 'scissors', color: '#E11D48' },
  { key: 'church_giving', name: 'Church and Giving', icon: 'gift', color: '#CA8A04' },
  { key: 'gifts', name: 'Gifts', icon: 'gift', color: '#D97706' },
  { key: 'education', name: 'Education', icon: 'book-open', color: '#2563EB' },
  { key: 'debt_interest', name: 'Debt and Interest', icon: 'percent', color: '#475569' },
  { key: 'business', name: 'Business Expenses', icon: 'briefcase', color: '#334155' },
  { key: 'reimbursable', name: 'Reimbursable Expenses', icon: 'rotate-ccw', color: '#0F766E' },
  { key: 'miscellaneous', name: 'Miscellaneous', icon: 'more-horizontal', color: '#64748B' },
  { key: 'uncategorized', name: 'Uncategorized', icon: 'help-circle', color: '#94A3B8' },
  // Non-consumption classes (kept out of expense totals)
  { key: 'income', name: 'Income', icon: 'trending-up', color: '#10B981', classification: 'income', children: [['salary', 'Salary'], ['bonus', 'Bonus'], ['other_income', 'Other Income']] },
  { key: 'transfers', name: 'Transfers', icon: 'shuffle', color: '#64748B', classification: 'transfer' },
  { key: 'savings', name: 'Savings Contributions', icon: 'shield', color: '#047857', classification: 'savings' },
  { key: 'investments', name: 'Investment Contributions', icon: 'bar-chart-2', color: '#15803D', classification: 'investment' },
  { key: 'debt_principal', name: 'Debt Principal', icon: 'credit-card', color: '#475569', classification: 'debt_principal' },
];

export const DEFAULT_CATEGORIES: (Category & { key: string })[] = DEFS.flatMap((d) => [
  { id: d.key, key: d.key, name: d.name, parentId: null, icon: d.icon, color: d.color, classification: d.classification ?? 'expense' },
  ...(d.children ?? []).map(([k, name]) => ({
    id: `${d.key}.${k}`,
    key: `${d.key}.${k}`,
    name,
    parentId: d.key,
    icon: d.icon,
    color: d.color,
    classification: d.classification ?? ('expense' as const),
  })),
]);
