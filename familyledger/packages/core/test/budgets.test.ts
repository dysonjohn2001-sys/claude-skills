import { describe, expect, it } from 'vitest';
import { budgetProgress, newlyCrossed, rolloverAmount } from '../src/budgets';

const dec = { start: '2026-12-01', end: '2026-12-31' };

describe('budgets', () => {
  it('computes remaining, daily allowance and projection', () => {
    const p = budgetProgress({ amount: 110_000, spent: 52_000, period: dec, today: '2026-12-13' });
    expect(p.remaining).toBe(58_000);
    expect(p.daysLeft).toBe(19); // 13th..31st inclusive
    expect(p.dailyAllowable).toBe(Math.floor(58_000 / 19));
    expect(p.projectedSpend).toBe(Math.round((52_000 / 13) * 31));
    expect(p.projectedOver).toBe(true);
    expect(p.status).toBe('on_track');
    expect(p.crossedThresholds).toEqual([]);
  });
  it('maps utilization to status with thresholds', () => {
    expect(budgetProgress({ amount: 1000, spent: 800, period: dec, today: '2026-12-13' }).status).toBe('caution');
    expect(budgetProgress({ amount: 1000, spent: 950, period: dec, today: '2026-12-13' }).status).toBe('at_risk');
    const over = budgetProgress({ amount: 1000, spent: 1200, period: dec, today: '2026-12-13' });
    expect(over.status).toBe('over');
    expect(over.dailyAllowable).toBe(0);
    expect(over.crossedThresholds).toContain(Infinity);
  });
  it('includes rollover', () => {
    expect(budgetProgress({ amount: 1000, spent: 0, period: dec, today: '2026-12-01', rolloverIn: 250 }).budgeted).toBe(1250);
    expect(rolloverAmount(1000, 1200)).toBe(0);
    expect(rolloverAmount(1000, 1200, true)).toBe(-200);
  });
  it('fires each alert once', () => {
    expect(newlyCrossed(400, 760, 1000)).toEqual([0.5, 0.75]);
    expect(newlyCrossed(760, 800, 1000)).toEqual([]);
    expect(newlyCrossed(950, 1001, 1000)).toEqual([1, Infinity]);
  });
});
