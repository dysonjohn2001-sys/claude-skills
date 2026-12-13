// GENERATED from packages/core/src/reports.ts by supabase/scripts/sync-core.mjs — do not edit.
import {
  addDays,
  dayNumber,
  daysBetween,
  endOfMonth,
  inRange,
  monthKey,
  monthRange,
  monthsIn,
  previousEquivalentRange,
  rangeLengthDays,
  startOfMonth,
  yearAgoRange,
  type DateRange,
  type ISODate,
} from './dates.ts';
import type { Cents } from './money.ts';
import { allocationConsumption, cashOutflowAmount, consumptionAmount, incomeAmount, isCountable, savingsAmount } from './ledger.ts';
import type { Category, Member, Transaction } from './types.ts';

/** Aggregated private spending a member chose to contribute without revealing transactions. */
export interface PrivateContribution {
  memberId: string;
  month: string; // YYYY-MM
  amount: Cents;
  /** Dates the amount actually covers (defaults to the whole month). Server totals are already clipped. */
  coveredStart?: ISODate;
  coveredEnd?: ISODate;
}

export interface ReportFilters {
  memberIds?: string[]; // matches paid-by OR for-member
  categoryIds?: string[]; // matches allocation category or its parent
  merchant?: string;
  paymentAccountTypes?: Transaction['paymentAccountType'][];
  sources?: Transaction['source'][];
  projectId?: string;
  minAmount?: Cents;
}

export interface Slice {
  key: string;
  label: string;
  amount: Cents;
  color?: string;
  transactionIds: string[];
}

export interface PeriodSummary {
  range: DateRange;
  income: Cents;
  expenses: Cents; // consumption view
  cashOutflow: Cents;
  savingsContributions: Cents;
  netCashFlow: Cents; // income − consumption expenses
  savingsRate: number | null; // (income − expenses) / income
  averageDailySpend: Cents;
  privateContributed: Cents; // included in `expenses`
  byCategory: Slice[];
  byMember: Slice[];
  byMerchant: Slice[];
  transactionCount: number;
  largest: Transaction[];
  pendingCount: number;
  reviewCount: number;
}

export interface Comparison {
  current: Cents;
  previous: Cents;
  change: Cents;
  pct: number | null;
  partial: boolean;
  previousRange: DateRange;
}

export interface Projection {
  projectedExpenses: Cents;
  projectedIncome: Cents;
  projectedNetCashFlow: Cents;
  daysElapsed: number;
  daysInPeriod: number;
  label: 'Projection';
}

export class Reporter {
  private categoryById: Map<string, Category>;
  private memberById: Map<string, Member>;

  constructor(
    private readonly transactions: readonly Transaction[],
    categories: readonly Category[],
    members: readonly Member[],
    private readonly privateContributions: readonly PrivateContribution[] = [],
  ) {
    this.categoryById = new Map(categories.map((c) => [c.id, c]));
    this.memberById = new Map(members.map((m) => [m.id, m]));
  }

  topCategoryId(categoryId: string | null): string {
    if (!categoryId) return 'uncategorized';
    let c = this.categoryById.get(categoryId);
    while (c?.parentId) c = this.categoryById.get(c.parentId);
    return c?.id ?? 'uncategorized';
  }

  categoryMatches(categoryId: string | null, wanted: string[]): boolean {
    if (!categoryId) return wanted.includes('uncategorized');
    let c = this.categoryById.get(categoryId);
    while (c) {
      if (wanted.includes(c.id)) return true;
      c = c.parentId ? this.categoryById.get(c.parentId) : undefined;
    }
    return false;
  }

  filter(range: DateRange, f: ReportFilters = {}): Transaction[] {
    const merchant = f.merchant?.toLowerCase();
    return this.transactions.filter((t) => {
      if (!inRange(t.date, range)) return false;
      if (f.memberIds?.length && !f.memberIds.includes(t.paidByMemberId ?? '') && !t.allocations.some((a) => f.memberIds!.includes(a.forMemberId ?? ''))) return false;
      if (f.categoryIds?.length && !t.allocations.some((a) => this.categoryMatches(a.categoryId, f.categoryIds!))) return false;
      if (merchant && !(t.merchantName ?? '').toLowerCase().includes(merchant)) return false;
      if (f.paymentAccountTypes?.length && !f.paymentAccountTypes.includes(t.paymentAccountType)) return false;
      if (f.sources?.length && !f.sources.includes(t.source)) return false;
      if (f.projectId && !t.allocations.some((a) => a.projectId === f.projectId)) return false;
      if (f.minAmount !== undefined && t.amount < f.minAmount) return false;
      return true;
    });
  }

  /** Consumption spend restricted to the allocations that match category/member/project filters. */
  private allocationSpend(t: Transaction, f: ReportFilters): Cents {
    let total = 0;
    for (const a of t.allocations) {
      if (f.categoryIds?.length && !this.categoryMatches(a.categoryId, f.categoryIds)) continue;
      if (f.projectId && a.projectId !== f.projectId) continue;
      total += allocationConsumption(t, a);
    }
    return t.allocations.length ? total : consumptionAmount(t);
  }

  expensesFor(range: DateRange, f: ReportFilters = {}): Cents {
    const allocationScoped = Boolean(f.categoryIds?.length || f.projectId);
    let total = 0;
    for (const t of this.filter(range, f)) total += allocationScoped ? this.allocationSpend(t, f) : consumptionAmount(t);
    return total + (this.hasNarrowingFilter(f) ? 0 : this.privateIn(range, f.memberIds));
  }

  private hasNarrowingFilter(f: ReportFilters): boolean {
    return Boolean(f.categoryIds?.length || f.merchant || f.paymentAccountTypes?.length || f.sources?.length || f.projectId || f.minAmount);
  }

  /** Private totals are monthly; partial months are prorated by overlapping days. */
  private privatePortion(p: PrivateContribution, range: DateRange): Cents {
    const whole = monthRange(p.month);
    const mr = { start: p.coveredStart ?? whole.start, end: p.coveredEnd ?? whole.end };
    const s = mr.start > range.start ? mr.start : range.start;
    const e = mr.end < range.end ? mr.end : range.end;
    if (s > e) return 0;
    const overlap = daysBetween(s, e) + 1;
    const len = rangeLengthDays(mr);
    return overlap === len ? p.amount : Math.round((p.amount * overlap) / len);
  }

  private privateIn(range: DateRange, memberIds?: string[]): Cents {
    let total = 0;
    for (const p of this.privateContributions) {
      if (memberIds?.length && !memberIds.includes(p.memberId)) continue;
      total += this.privatePortion(p, range);
    }
    return total;
  }

  summary(range: DateRange, f: ReportFilters = {}, today?: ISODate): PeriodSummary {
    const txns = this.filter(range, f);
    const allocationScoped = Boolean(f.categoryIds?.length || f.projectId);
    const privateContributed = this.hasNarrowingFilter(f) ? 0 : this.privateIn(range, f.memberIds);
    let income = 0;
    let expenses = 0;
    let cashOutflow = 0;
    let savingsContributions = 0;
    const cat = new Map<string, Slice>();
    const mem = new Map<string, Slice>();
    const mer = new Map<string, Slice>();
    const bump = (map: Map<string, Slice>, key: string, label: string, amount: Cents, id: string, color?: string) => {
      const s = map.get(key) ?? { key, label, amount: 0, transactionIds: [], color };
      s.amount += amount;
      if (!s.transactionIds.includes(id)) s.transactionIds.push(id);
      map.set(key, s);
    };
    for (const t of txns) {
      income += incomeAmount(t);
      cashOutflow += cashOutflowAmount(t);
      savingsContributions += savingsAmount(t);
      const spend = allocationScoped ? this.allocationSpend(t, f) : consumptionAmount(t);
      expenses += spend;
      if (spend === 0) continue;
      const merchantKey = (t.merchantName ?? 'Unknown').trim();
      bump(mer, merchantKey.toLowerCase(), merchantKey, spend, t.id);
      const allocs = t.allocations.length
        ? t.allocations
        : [{ id: `${t.id}-x`, transactionId: t.id, amount: t.amount, categoryId: null, forMemberId: null, projectId: null }];
      for (const a of allocs) {
        if (f.categoryIds?.length && !this.categoryMatches(a.categoryId, f.categoryIds)) continue;
        if (f.projectId && a.projectId !== f.projectId) continue;
        const amt = allocationConsumption(t, a);
        const top = this.topCategoryId(a.categoryId);
        const c = this.categoryById.get(top);
        bump(cat, top, c?.name ?? 'Uncategorized', amt, t.id, c?.color);
        const memberKey = a.forMemberId ?? t.paidByMemberId ?? 'household';
        const m = this.memberById.get(memberKey);
        bump(mem, memberKey, m?.displayName ?? 'Household', amt, t.id, m?.color);
      }
    }
    if (privateContributed) {
      for (const p of this.privateContributions) {
        if (f.memberIds?.length && !f.memberIds.includes(p.memberId)) continue;
        const portion = this.privatePortion(p, range);
        if (!portion) continue;
        const m = this.memberById.get(p.memberId);
        const ms = mem.get(p.memberId) ?? { key: p.memberId, label: m?.displayName ?? 'Member', amount: 0, transactionIds: [], color: m?.color };
        ms.amount += portion;
        mem.set(p.memberId, ms);
        const pc = cat.get('private') ?? { key: 'private', label: 'Private (totals only)', amount: 0, transactionIds: [], color: '#94A3B8' };
        pc.amount += portion;
        cat.set('private', pc);
      }
      expenses += privateContributed;
    }
    const days = rangeLengthDays(range);
    const elapsedDays = today && inRange(today, range) ? daysBetween(range.start, today) + 1 : days;
    const sortSlices = (m: Map<string, Slice>) => [...m.values()].filter((s) => s.amount !== 0).sort((a, b) => b.amount - a.amount || a.key.localeCompare(b.key));
    return {
      range,
      income,
      expenses,
      cashOutflow,
      savingsContributions,
      netCashFlow: income - expenses,
      savingsRate: income > 0 ? (income - expenses) / income : null,
      averageDailySpend: Math.round(expenses / Math.max(1, elapsedDays)),
      privateContributed,
      byCategory: sortSlices(cat),
      byMember: sortSlices(mem),
      byMerchant: sortSlices(mer),
      transactionCount: txns.length,
      largest: txns
        .filter((t) => consumptionAmount(t) > 0)
        .sort((a, b) => b.amount - a.amount || a.id.localeCompare(b.id))
        .slice(0, 5),
      pendingCount: txns.filter((t) => t.status === 'pending').length,
      reviewCount: txns.filter((t) => t.needsReview).length,
    };
  }

  monthOverMonth(range: DateRange, today: ISODate, f: ReportFilters = {}): Comparison {
    const { current, previous, partial } = previousEquivalentRange(range, today);
    return compare(this.expensesFor(current, f), this.expensesFor(previous, f), partial, previous);
  }

  yearOverYear(range: DateRange, today: ISODate, f: ReportFilters = {}): Comparison {
    const effective = today >= range.start && today < range.end ? { start: range.start, end: today } : range;
    const prev = yearAgoRange(effective);
    return compare(this.expensesFor(effective, f), this.expensesFor(prev, f), effective !== range, prev);
  }

  /** Linear run-rate projection for an in-progress period; recurring bills not yet paid are added. */
  projection(range: DateRange, today: ISODate, upcomingBills: Cents = 0, expectedIncome: Cents = 0, f: ReportFilters = {}): Projection {
    const daysInPeriod = rangeLengthDays(range);
    const daysElapsed = today < range.start ? 0 : today > range.end ? daysInPeriod : daysBetween(range.start, today) + 1;
    const toDate = { start: range.start, end: today < range.end ? today : range.end };
    const spent = this.expensesFor(toDate, f);
    const earned = this.summary(toDate, f).income;
    // Exclude large fixed bills from the run-rate so a mortgage on the 1st isn't extrapolated.
    const variable = this.filter(toDate, f).filter((t) => !isFixedBill(t));
    const variableSpend = variable.reduce((a, t) => a + consumptionAmount(t), 0);
    const fixedSpend = spent - variableSpend;
    const projectedVariable = daysElapsed > 0 ? Math.round((variableSpend / daysElapsed) * daysInPeriod) : 0;
    const projectedExpenses = daysElapsed >= daysInPeriod ? spent : fixedSpend + projectedVariable + upcomingBills;
    const projectedIncome = Math.max(earned, earned + expectedIncome);
    return { projectedExpenses, projectedIncome, projectedNetCashFlow: projectedIncome - projectedExpenses, daysElapsed, daysInPeriod, label: 'Projection' };
  }

  monthlySeries(range: DateRange, f: ReportFilters = {}): { month: string; income: Cents; expenses: Cents }[] {
    return monthsIn(range).map((month) => {
      const r = monthRange(month);
      return { month, income: this.summary(r, f).income, expenses: this.expensesFor(r, f) };
    });
  }

  dailySeries(range: DateRange, f: ReportFilters = {}): { date: ISODate; expenses: Cents; transactionIds: string[] }[] {
    const days: { date: ISODate; expenses: Cents; transactionIds: string[] }[] = [];
    const byDay = new Map<ISODate, { expenses: Cents; ids: string[] }>();
    for (const t of this.filter(range, f)) {
      const e = byDay.get(t.date) ?? { expenses: 0, ids: [] };
      e.expenses += consumptionAmount(t);
      e.ids.push(t.id);
      byDay.set(t.date, e);
    }
    for (let d = range.start; d <= range.end; d = addDays(d, 1)) {
      const e = byDay.get(d);
      days.push({ date: d, expenses: e?.expenses ?? 0, transactionIds: e?.ids ?? [] });
    }
    return days;
  }

  /** Purchases unusually large for their category (> mean + 2.5σ over the trailing year, min 5 samples). */
  unusual(range: DateRange): { transaction: Transaction; reason: string }[] {
    const history = this.filter({ start: addDays(range.start, -365), end: range.end }).filter((t) => t.kind === 'purchase' && isCountable(t));
    const byCat = new Map<string, number[]>();
    for (const t of history) {
      const k = this.topCategoryId(t.allocations[0]?.categoryId ?? null);
      byCat.set(k, [...(byCat.get(k) ?? []), t.amount]);
    }
    const out: { transaction: Transaction; reason: string }[] = [];
    for (const t of this.filter(range)) {
      if (t.kind !== 'purchase') continue;
      const k = this.topCategoryId(t.allocations[0]?.categoryId ?? null);
      const vals = byCat.get(k) ?? [];
      if (vals.length < 5) continue;
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
      if (sd > 0 && t.amount > mean + 2.5 * sd) {
        out.push({ transaction: t, reason: `${(t.amount / mean).toFixed(1)}× the typical ${this.categoryById.get(k)?.name ?? 'category'} purchase` });
      }
    }
    return out.sort((a, b) => b.transaction.amount - a.transaction.amount);
  }

  /** Categories whose spending rose most between two ranges. */
  biggestIncreases(current: DateRange, previous: DateRange, limit = 5): { key: string; label: string; current: Cents; previous: Cents; change: Cents }[] {
    const a = new Map(this.summary(current).byCategory.map((s) => [s.key, s]));
    const b = new Map(this.summary(previous).byCategory.map((s) => [s.key, s]));
    const keys = new Set([...a.keys(), ...b.keys()]);
    return [...keys]
      .map((key) => {
        const cur = a.get(key)?.amount ?? 0;
        const prev = b.get(key)?.amount ?? 0;
        return { key, label: a.get(key)?.label ?? b.get(key)?.label ?? key, current: cur, previous: prev, change: cur - prev };
      })
      .filter((r) => r.change > 0)
      .sort((x, y) => y.change - x.change)
      .slice(0, limit);
  }
}

const FIXED_BILL_KEYWORDS = /mortgage|rent|insurance|tuition|loan|hoa/i;
function isFixedBill(t: Transaction): boolean {
  return t.amount >= 50_000 && FIXED_BILL_KEYWORDS.test(`${t.merchantName ?? ''} ${t.description ?? ''}`);
}

function compare(current: Cents, previous: Cents, partial: boolean, previousRange: DateRange): Comparison {
  return { current, previous, change: current - previous, pct: previous !== 0 ? (current - previous) / previous : null, partial, previousRange };
}

export function monthsBack(today: ISODate, n: number): DateRange {
  const end = endOfMonth(today);
  let start = startOfMonth(today);
  for (let i = 1; i < n; i++) start = startOfMonth(addDays(start, -1));
  return { start, end };
}

export { dayNumber, monthKey };
