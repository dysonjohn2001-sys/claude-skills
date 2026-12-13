import { addMonths, budgetProgress, monthKey, monthRange, rolloverAmount, type Budget, type BudgetProgress, type DateRange } from '@familyledger/core';
import type { Ledger } from '@/data/selectors';

/** Spending that counts against a budget in a range. */
function spentFor(ledger: Ledger, b: Budget, range: DateRange) {
  return ledger.reporter.expensesFor(range, { categoryIds: b.categoryId ? [b.categoryId] : undefined, memberIds: b.memberId ? [b.memberId] : undefined, projectId: b.projectId ?? undefined });
}

export function progressFor(ledger: Ledger, b: Budget): { p: BudgetProgress; range: DateRange; rolloverIn: number } {
  const today = ledger.snap.today;
  const range = b.period === 'annual' ? { start: `${today.slice(0, 4)}-01-01`, end: `${today.slice(0, 4)}-12-31` } : monthRange(monthKey(today));
  let rolloverIn = 0;
  if (b.rollover && b.period === 'monthly') {
    const prev = monthRange(monthKey(addMonths(range.start, -1)));
    rolloverIn = rolloverAmount(b.amount, spentFor(ledger, b, prev));
  }
  return { p: budgetProgress({ amount: b.amount, spent: spentFor(ledger, b, range), period: range, today, rolloverIn, thresholds: b.alertThresholds }), range, rolloverIn };
}

