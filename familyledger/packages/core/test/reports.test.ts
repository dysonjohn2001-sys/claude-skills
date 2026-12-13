import { describe, expect, it } from 'vitest';
import { Reporter } from '../src/reports';
import { projectReport } from '../src/projects';
import { categorize, ruleFromCorrection } from '../src/categorize';
import { DEFAULT_CATEGORIES } from '../src/categories';
import { generateDemoData } from '../src/demo';
import { validateTransaction, consumptionAmount } from '../src/ledger';
import { parseQuestion, runTool, sanitizeToolCall } from '../src/assistant';
import { sum } from '../src/money';
import { txn } from './helpers';
import type { Member } from '../src/types';

const members: Member[] = [
  { id: 'm1', displayName: 'John', role: 'owner' },
  { id: 'm2', displayName: 'Kayla', role: 'adult' },
];

describe('reporting accuracy', () => {
  const data = [
    txn({ id: 'inc', kind: 'income', amount: 500_000, date: '2026-11-15' }),
    txn({ id: 'g1', amount: 20_000, date: '2026-11-03', allocations: [{ id: 'g1a', transactionId: 'g1', amount: 20_000, categoryId: 'groceries', forMemberId: null, projectId: null }] }),
    txn({ id: 'fuel', amount: 5_000, date: '2026-11-04', paidByMemberId: 'm2', allocations: [{ id: 'fa', transactionId: 'fuel', amount: 5_000, categoryId: 'transportation.fuel', forMemberId: null, projectId: null }] }),
    txn({ id: 'split', amount: 10_000, date: '2026-11-05', allocations: [
      { id: 's1', transactionId: 'split', amount: 6_000, categoryId: 'groceries', forMemberId: null, projectId: null },
      { id: 's2', transactionId: 'split', amount: 4_000, categoryId: 'baseball.equipment', forMemberId: 'm2', projectId: null },
    ] }),
    txn({ id: 'cc', kind: 'credit_card_payment', amount: 35_000, date: '2026-11-25' }),
    txn({ id: 'xfer', kind: 'transfer', amount: 10_000, date: '2026-11-26' }),
    txn({ id: 'sav', kind: 'savings_contribution', amount: 50_000, date: '2026-11-02' }),
    txn({ id: 'ref', kind: 'refund', amount: 2_000, date: '2026-11-10', refundOfId: 'g1', allocations: [{ id: 'ra', transactionId: 'ref', amount: 2_000, categoryId: 'groceries', forMemberId: null, projectId: null }] }),
    txn({ id: 'cancel', amount: 9_999, date: '2026-11-11', status: 'canceled' }),
    txn({ id: 'oct', amount: 30_000, date: '2026-10-20' }),
  ];
  const r = new Reporter(data, DEFAULT_CATEGORIES, members, [{ memberId: 'm2', month: '2026-11', amount: 7_000 }]);
  const nov = { start: '2026-11-01', end: '2026-11-30' };

  it('computes income, expenses, net and savings rate', () => {
    const s = r.summary(nov);
    expect(s.income).toBe(500_000);
    // 20000 + 5000 + 10000 − 2000 refund + 7000 private contribution
    expect(s.expenses).toBe(40_000);
    expect(s.privateContributed).toBe(7_000);
    expect(s.netCashFlow).toBe(460_000);
    expect(s.savingsRate).toBeCloseTo(0.92);
    expect(s.savingsContributions).toBe(50_000);
  });
  it('rolls subcategories up and never double counts splits', () => {
    const s = r.summary(nov);
    const groceries = s.byCategory.find((c) => c.key === 'groceries')!;
    expect(groceries.amount).toBe(20_000 + 6_000 - 2_000);
    expect(s.byCategory.find((c) => c.key === 'baseball')!.amount).toBe(4_000);
    expect(s.byCategory.find((c) => c.key === 'transportation')!.amount).toBe(5_000);
    expect(sum(s.byCategory.map((c) => c.amount))).toBe(s.expenses);
    expect(sum(s.byMember.map((c) => c.amount))).toBe(s.expenses);
  });
  it('filters by category to allocation level and supports drill-down ids', () => {
    expect(r.expensesFor(nov, { categoryIds: ['baseball'] })).toBe(4_000);
    expect(r.summary(nov).byCategory.find((c) => c.key === 'baseball')!.transactionIds).toEqual(['split']);
  });
  it('compares month over month', () => {
    const mom = r.monthOverMonth(nov, '2026-12-13');
    expect(mom.previous).toBe(30_000);
    expect(mom.current).toBe(40_000);
  });
  it('prorates private totals in partial ranges', () => {
    expect(r.expensesFor({ start: '2026-11-01', end: '2026-11-15' })).toBe(20_000 + 5_000 + 10_000 - 2_000 + 3_500);
  });
});

describe('projects', () => {
  it('totals cross-category event spending once, keeping original categories', () => {
    const t1 = txn({ id: 'h', amount: 18_000, date: '2026-06-13', allocations: [{ id: 'ha', transactionId: 'h', amount: 18_000, categoryId: 'baseball.hotels', forMemberId: null, projectId: 'p' }] });
    const t2 = txn({ id: 'f', amount: 6_000, date: '2026-06-14', allocations: [
      { id: 'fa', transactionId: 'f', amount: 5_000, categoryId: 'transportation.fuel', forMemberId: null, projectId: 'p' },
      { id: 'fb', transactionId: 'f', amount: 1_000, categoryId: 'groceries', forMemberId: null, projectId: null },
    ] });
    const rep = projectReport({ id: 'p', name: 'Tournament', startDate: null, endDate: null, budget: 30_000, memberIds: [] }, [t1, t2, t2]);
    expect(rep.actual).toBe(23_000);
    expect(rep.remaining).toBe(7_000);
    expect(rep.byCategory.get('transportation.fuel')).toBe(5_000);
  });
});

describe('categorization', () => {
  it('applies household rules before defaults and AI', () => {
    const rules = [ruleFromCorrection('r1', 'Walmart Supercenter #1234', 'household_supplies')];
    expect(categorize({ merchantName: 'WALMART SUPERCENTER #5678' }, rules)).toMatchObject({ source: 'household_rule', categoryKey: 'household_supplies' });
    expect(categorize({ merchantName: 'Food Lion' }, rules).categoryKey).toBe('groceries');
    expect(categorize({ merchantName: 'Zzz', aiSuggestion: { categoryKey: 'gifts', confidence: 0.9 } }, rules).source).toBe('ai');
    expect(categorize({ merchantName: 'Zzz', aiSuggestion: { categoryKey: 'gifts', confidence: 0.2 } }, rules).source).toBe('none');
    expect(categorize({ description: 'Rawlings baseballs 6pk' }, []).categoryKey).toBe('baseball.equipment');
  });
});

describe('demo dataset', () => {
  const demo = generateDemoData('2026-12-13');
  it('is deterministic and internally consistent', () => {
    expect(generateDemoData('2026-12-13').transactions).toEqual(demo.transactions);
    expect(demo.transactions.length).toBeGreaterThan(500);
    for (const t of demo.transactions) expect(validateTransaction(t)).toEqual([]);
    expect(demo.members.map((m) => m.displayName)).toEqual(['John', 'Kayla', 'Jaden', 'Kamya']);
    expect(demo.transactions.every((t) => t.isDemo)).toBe(true);
  });
  it('covers twelve months with realistic totals', () => {
    const r = new Reporter(demo.transactions, demo.categories, demo.members);
    const series = r.monthlySeries({ start: '2026-01-01', end: '2026-11-30' });
    for (const m of series) {
      expect(m.income).toBeGreaterThan(1_000_000);
      expect(m.expenses).toBeGreaterThan(400_000);
      expect(m.expenses).toBeLessThan(1_400_000);
    }
  });
  it('answers assistant questions deterministically', () => {
    const data = { ...demo, today: demo.today };
    const q1 = parseQuestion('How much have we spent on baseball this year?', demo)!;
    expect(q1).toMatchObject({ tool: 'spending_total', args: { category: 'Baseball', period: 'year_to_date' } });
    const res = runTool(q1, data);
    const r = new Reporter(demo.transactions, demo.categories, demo.members);
    expect(res.facts[0]!.amount).toBe(r.expensesFor({ start: '2026-01-01', end: '2026-12-13' }, { categoryIds: ['baseball'] }));
    expect(parseQuestion('How much are our subscriptions costing annually?', demo)!.tool).toBe('recurring_summary');
    const above = runTool(parseQuestion('Show every purchase above $250', demo)!, data);
    expect(above.facts.every((f) => (f.amount ?? 0) >= 25_000)).toBe(true);
    const vac = runTool(parseQuestion('How much did our last vacation cost?', demo)!, data);
    expect(vac.title).toContain('Vacation');
    expect(vac.facts[0]!.amount).toBe(demo.transactions.filter((t) => t.allocations.some((a) => a.projectId === 'p-vacation')).reduce((a, t) => a + consumptionAmount(t), 0));
  });
  it('rejects unknown tools and malformed arguments from the model', () => {
    expect(sanitizeToolCall({ tool: 'run_sql', args: { q: 'drop table' } })).toBeNull();
    expect(sanitizeToolCall({ name: 'spending_total', input: { period: 'forever', minAmount: -5, merchant: 7 } })).toEqual({
      tool: 'spending_total',
      args: { period: undefined, custom: undefined, months: undefined, category: undefined, merchant: undefined, member: undefined, project: undefined, minAmount: undefined, groupBy: undefined, limit: undefined },
    });
  });
});
