import { describe, expect, it } from 'vitest';
import { addMonths, daysInMonth, localDateOf, monthsIn, previousEquivalentRange, resolvePeriod, yearAgoRange } from '../src/dates';

describe('dates', () => {
  it('handles leap years', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(1900, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
  });
  it('clamps month addition', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2026-03-31', -13)).toBe('2025-02-28');
  });
  it('resolves presets', () => {
    const today = '2026-12-13';
    expect(resolvePeriod('this_month', today)).toEqual({ start: '2026-12-01', end: '2026-12-31' });
    expect(resolvePeriod('last_month', today)).toEqual({ start: '2026-11-01', end: '2026-11-30' });
    expect(resolvePeriod('last_3_months', today)).toEqual({ start: '2026-10-01', end: '2026-12-31' });
    expect(resolvePeriod('year_to_date', today)).toEqual({ start: '2026-01-01', end: today });
    expect(resolvePeriod('previous_year', today)).toEqual({ start: '2025-01-01', end: '2025-12-31' });
    expect(resolvePeriod('this_week', today)).toEqual({ start: '2026-12-13', end: '2026-12-19' }); // Sunday start
    expect(resolvePeriod('last_12_months', today).start).toBe('2026-01-01');
    expect(() => resolvePeriod('custom', today, { start: '2026-02-01', end: '2026-01-01' })).toThrow();
  });
  it('compares incomplete months against the equivalent elapsed period', () => {
    const r = previousEquivalentRange({ start: '2026-12-01', end: '2026-12-31' }, '2026-12-13');
    expect(r.partial).toBe(true);
    expect(r.current).toEqual({ start: '2026-12-01', end: '2026-12-13' });
    expect(r.previous).toEqual({ start: '2026-11-01', end: '2026-11-13' });
    const mar = previousEquivalentRange({ start: '2026-03-01', end: '2026-03-31' }, '2026-03-30');
    expect(mar.previous).toEqual({ start: '2026-02-01', end: '2026-02-28' }); // clamped to Feb length
  });
  it('year-ago of Feb 29 clamps', () => {
    expect(yearAgoRange({ start: '2028-02-01', end: '2028-02-29' })).toEqual({ start: '2027-02-01', end: '2027-02-28' });
  });
  it('uses household timezone for month boundaries', () => {
    // 2026-12-01T03:30Z is still Nov 30 in New York
    expect(localDateOf('2026-12-01T03:30:00Z', 'America/New_York')).toBe('2026-11-30');
    expect(localDateOf('2026-12-01T03:30:00Z', 'UTC')).toBe('2026-12-01');
  });
  it('lists months in a range', () => {
    expect(monthsIn({ start: '2026-11-15', end: '2027-01-02' })).toEqual(['2026-11', '2026-12', '2027-01']);
  });
});
