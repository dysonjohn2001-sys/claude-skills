import { describe, expect, it } from 'vitest';
import { billStatus, classifyInterval, detectRecurring, duplicateSubscriptions } from '../src/recurring';

const monthly = (merchant: string, amounts: number[], startMonth = 1, day = 8) =>
  amounts.map((amount, i) => ({ id: `${merchant}-${i}`, merchantName: merchant, amount, date: `2026-${String(startMonth + i).padStart(2, '0')}-${String(day).padStart(2, '0')}` }));

describe('recurring detection', () => {
  it('classifies intervals', () => {
    expect(classifyInterval(7)).toBe('weekly');
    expect(classifyInterval(14)).toBe('biweekly');
    expect(classifyInterval(28)).toBe('monthly');
    expect(classifyInterval(31)).toBe('monthly');
    expect(classifyInterval(92)).toBe('quarterly');
    expect(classifyInterval(181)).toBe('semiannual');
    expect(classifyInterval(366)).toBe('annual');
    expect(classifyInterval(50)).toBeNull();
  });
  it('detects monthly subscriptions, annualizes and spots price increases', () => {
    const series = detectRecurring(monthly('Spectrum', [7999, 7999, 7999, 7999, 8499]), '2026-05-20');
    expect(series).toHaveLength(1);
    const s = series[0]!;
    expect(s.frequency).toBe('monthly');
    expect(s.nextExpectedDate).toBe('2026-06-08');
    expect(s.priceIncrease).toMatchObject({ from: 7999, to: 8499 });
    expect(s.annualizedCost).toBe(8499 * 12);
  });
  it('accepts variable utility bills but rejects random shopping', () => {
    expect(detectRecurring(monthly('Duke Energy', [14200, 15800, 21900, 18300]))[0]?.amountStable).toBe(false);
    expect(detectRecurring([
      { id: '1', merchantName: 'Target', amount: 1200, date: '2026-01-03' },
      { id: '2', merchantName: 'Target', amount: 9100, date: '2026-01-19' },
      { id: '3', merchantName: 'Target', amount: 4400, date: '2026-03-02' },
    ])).toEqual([]);
  });
  it('detects weekly, quarterly and annual series', () => {
    const weekly = [0, 7, 14, 21].map((d, i) => ({ id: `w${i}`, merchantName: 'Church', amount: 10000, date: `2026-01-${String(4 + d).padStart(2, '0')}` }));
    expect(detectRecurring(weekly)[0]?.frequency).toBe('weekly');
    const quarterly = ['2026-01-10', '2026-04-10', '2026-07-10'].map((date, i) => ({ id: `q${i}`, merchantName: 'State Farm', amount: 61200, date }));
    expect(detectRecurring(quarterly)[0]?.frequency).toBe('quarterly');
    const annual = ['2025-03-01', '2026-03-01'].map((date, i) => ({ id: `y${i}`, merchantName: 'Amazon Prime', amount: 13900, date }));
    expect(detectRecurring(annual)[0]?.frequency).toBe('annual');
  });
  it('reports bill status', () => {
    expect(billStatus('2026-12-20', 'monthly', '2026-12-13', false).status).toBe('upcoming');
    expect(billStatus('2026-12-15', 'monthly', '2026-12-13', false).status).toBe('due_soon');
    expect(billStatus('2026-12-01', 'monthly', '2026-12-13', false).status).toBe('missed');
    expect(billStatus('2026-12-01', 'monthly', '2026-12-13', true).status).toBe('paid');
  });
  it('flags duplicate subscriptions', () => {
    const s = detectRecurring([...monthly('Disney Plus', [1399, 1399, 1399]), ...monthly('Disney Bundle', [1999, 1999, 1999], 1, 20)]);
    expect(duplicateSubscriptions(s)).toHaveLength(1);
  });
});
