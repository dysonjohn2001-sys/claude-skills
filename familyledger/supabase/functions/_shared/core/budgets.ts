// GENERATED from packages/core/src/budgets.ts by supabase/scripts/sync-core.mjs — do not edit.
import { daysBetween, endOfMonth, startOfMonth, type DateRange, type ISODate } from './dates.ts';
import type { Cents } from './money.ts';

export const DEFAULT_ALERT_THRESHOLDS = [0.5, 0.75, 0.9, 1.0];

export type BudgetStatus = 'on_track' | 'caution' | 'at_risk' | 'over';

export interface BudgetProgress {
  budgeted: Cents; // includes rollover
  spent: Cents;
  remaining: Cents;
  utilization: number; // 0..n
  status: BudgetStatus;
  statusLabel: string;
  daysLeft: number;
  dailyAllowable: Cents; // remaining / days left (0 when over)
  projectedSpend: Cents; // linear run-rate projection to period end
  projectedOver: boolean;
  crossedThresholds: number[];
  isProjection: true;
}

export function budgetStatus(utilization: number): BudgetStatus {
  if (utilization > 1) return 'over';
  if (utilization >= 0.9) return 'at_risk';
  if (utilization >= 0.75) return 'caution';
  return 'on_track';
}

export const STATUS_TEXT: Record<BudgetStatus, string> = {
  on_track: 'On track',
  caution: 'Watch spending',
  at_risk: 'Near limit',
  over: 'Over budget',
};

export function budgetProgress(args: {
  amount: Cents;
  spent: Cents;
  period: DateRange;
  today: ISODate;
  rolloverIn?: Cents;
  thresholds?: number[];
}): BudgetProgress {
  const { amount, spent, period, today, rolloverIn = 0, thresholds = DEFAULT_ALERT_THRESHOLDS } = args;
  const budgeted = amount + rolloverIn;
  const remaining = budgeted - spent;
  const totalDays = daysBetween(period.start, period.end) + 1;
  // Days left includes today; elapsed includes today.
  const daysLeft = today > period.end ? 0 : today < period.start ? totalDays : daysBetween(today, period.end) + 1;
  const elapsed = today < period.start ? 0 : today > period.end ? totalDays : daysBetween(period.start, today) + 1;
  const utilization = budgeted > 0 ? spent / budgeted : spent > 0 ? Infinity : 0;
  const projectedSpend = elapsed > 0 && elapsed < totalDays ? Math.round((spent / elapsed) * totalDays) : spent;
  const status = budgetStatus(utilization);
  return {
    budgeted,
    spent,
    remaining,
    utilization,
    status,
    statusLabel: STATUS_TEXT[status],
    daysLeft,
    dailyAllowable: remaining > 0 && daysLeft > 0 ? Math.floor(remaining / daysLeft) : 0,
    projectedSpend,
    projectedOver: projectedSpend > budgeted,
    crossedThresholds: thresholds.filter((t) => utilization >= t).concat(utilization > 1 ? [Infinity] : []),
    isProjection: true,
  };
}

/** Which alert thresholds are newly crossed between two spend levels (for one-time notifications). */
export function newlyCrossed(before: Cents, after: Cents, budget: Cents, thresholds = DEFAULT_ALERT_THRESHOLDS): number[] {
  if (budget <= 0) return [];
  const crossed = thresholds.filter((t) => before / budget < t && after / budget >= t);
  if (before <= budget && after > budget) crossed.push(Infinity);
  return crossed;
}

/** Rollover: unused budget carries forward; overspending reduces next month when allowNegative. */
export function rolloverAmount(budgeted: Cents, spent: Cents, allowNegative = false): Cents {
  const left = budgeted - spent;
  return allowNegative ? left : Math.max(0, left);
}

export function monthPeriod(date: ISODate): DateRange {
  return { start: startOfMonth(date), end: endOfMonth(date) };
}
