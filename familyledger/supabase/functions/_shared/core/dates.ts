// GENERATED from packages/core/src/dates.ts by supabase/scripts/sync-core.mjs — do not edit.
/**
 * Calendar math on household-local dates. Transactions carry a local calendar date
 * (YYYY-MM-DD) in the household's timezone, so month boundaries never depend on UTC.
 */
export type ISODate = string; // YYYY-MM-DD

export const DEFAULT_TIMEZONE = 'America/New_York';

export interface DateRange {
  start: ISODate; // inclusive
  end: ISODate; // inclusive
}

export type PeriodPreset =
  | 'today'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'last_3_months'
  | 'last_6_months'
  | 'year_to_date'
  | 'last_12_months'
  | 'previous_year'
  | 'custom';

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  today: 'Today',
  this_week: 'This week',
  this_month: 'This month',
  last_month: 'Last month',
  last_3_months: 'Last 3 months',
  last_6_months: 'Last 6 months',
  year_to_date: 'Year to date',
  last_12_months: 'Last 12 months',
  previous_year: 'Previous year',
  custom: 'Custom range',
};

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(year: number, month1: number): number {
  return [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month1 - 1]!;
}

export function parseISODate(d: ISODate): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!match) throw new Error(`Invalid date ${d}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const day = Number(match[3]);
  if (m < 1 || m > 12 || day < 1 || day > daysInMonth(y, m)) throw new Error(`Invalid date ${d}`);
  return { y, m, d: day };
}

export function toISODate(y: number, m: number, d: number): ISODate {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Day number since epoch for a calendar date (timezone free). */
export function dayNumber(date: ISODate): number {
  const { y, m, d } = parseISODate(date);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

export function fromDayNumber(n: number): ISODate {
  const dt = new Date(n * 86_400_000);
  return toISODate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(date: ISODate, days: number): ISODate {
  return fromDayNumber(dayNumber(date) + days);
}

export function daysBetween(a: ISODate, b: ISODate): number {
  return dayNumber(b) - dayNumber(a);
}

/** Add months, clamping the day (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date: ISODate, months: number): ISODate {
  const { y, m, d } = parseISODate(date);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return toISODate(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

export function startOfMonth(date: ISODate): ISODate {
  const { y, m } = parseISODate(date);
  return toISODate(y, m, 1);
}

export function endOfMonth(date: ISODate): ISODate {
  const { y, m } = parseISODate(date);
  return toISODate(y, m, daysInMonth(y, m));
}

export function monthKey(date: ISODate): string {
  return date.slice(0, 7);
}

/** 0 = Sunday ... 6 = Saturday */
export function dayOfWeek(date: ISODate): number {
  return (((dayNumber(date) + 4) % 7) + 7) % 7;
}

/** The current calendar date in the given IANA timezone. */
export function todayIn(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): ISODate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Convert an instant to the household-local calendar date. */
export function localDateOf(instant: Date | string, timeZone: string = DEFAULT_TIMEZONE): ISODate {
  return todayIn(timeZone, typeof instant === 'string' ? new Date(instant) : instant);
}

export function resolvePeriod(
  preset: PeriodPreset,
  today: ISODate,
  custom?: DateRange,
  weekStartsOn: 0 | 1 = 0,
): DateRange {
  const { y } = parseISODate(today);
  switch (preset) {
    case 'today':
      return { start: today, end: today };
    case 'this_week': {
      const offset = (dayOfWeek(today) - weekStartsOn + 7) % 7;
      const start = addDays(today, -offset);
      return { start, end: addDays(start, 6) };
    }
    case 'this_month':
      return { start: startOfMonth(today), end: endOfMonth(today) };
    case 'last_month': {
      const prev = addMonths(startOfMonth(today), -1);
      return { start: prev, end: endOfMonth(prev) };
    }
    case 'last_3_months':
      return { start: addMonths(startOfMonth(today), -2), end: endOfMonth(today) };
    case 'last_6_months':
      return { start: addMonths(startOfMonth(today), -5), end: endOfMonth(today) };
    case 'year_to_date':
      return { start: toISODate(y, 1, 1), end: today };
    case 'last_12_months':
      return { start: addMonths(startOfMonth(today), -11), end: endOfMonth(today) };
    case 'previous_year':
      return { start: toISODate(y - 1, 1, 1), end: toISODate(y - 1, 12, 31) };
    case 'custom':
      if (!custom) throw new Error('Custom period requires a range');
      if (custom.start > custom.end) throw new Error('Custom range start is after end');
      return custom;
  }
}

export function inRange(date: ISODate, range: DateRange): boolean {
  return date >= range.start && date <= range.end;
}

export function rangeLengthDays(range: DateRange): number {
  return daysBetween(range.start, range.end) + 1;
}

/** Monthly range for a given YYYY-MM key. */
export function monthRange(key: string): DateRange {
  const start = `${key}-01`;
  return { start, end: endOfMonth(start) };
}

/** List YYYY-MM keys covering a range. */
export function monthsIn(range: DateRange): string[] {
  const keys: string[] = [];
  let cursor = startOfMonth(range.start);
  while (cursor <= range.end) {
    keys.push(monthKey(cursor));
    cursor = addMonths(cursor, 1);
  }
  return keys;
}

/**
 * The comparison range for month-over-month. For an incomplete current month we compare
 * against the same number of elapsed days in the previous month (clamped to its length),
 * so "Dec 1-13" compares with "Nov 1-13", and "Mar 1-31" compares with all of February.
 */
export function previousEquivalentRange(range: DateRange, today: ISODate): {
  current: DateRange;
  previous: DateRange;
  partial: boolean;
} {
  const isFullMonth = range.start === startOfMonth(range.start) && range.end === endOfMonth(range.start);
  if (isFullMonth && today >= range.start && today < range.end) {
    const elapsed = daysBetween(range.start, today) + 1;
    const prevStart = addMonths(range.start, -1);
    const prevLen = daysBetween(prevStart, endOfMonth(prevStart)) + 1;
    return {
      current: { start: range.start, end: today },
      previous: { start: prevStart, end: addDays(prevStart, Math.min(elapsed, prevLen) - 1) },
      partial: true,
    };
  }
  if (isFullMonth) {
    const prevStart = addMonths(range.start, -1);
    return { current: range, previous: { start: prevStart, end: endOfMonth(prevStart) }, partial: false };
  }
  const len = rangeLengthDays(range);
  return {
    current: range,
    previous: { start: addDays(range.start, -len), end: addDays(range.start, -1) },
    partial: false,
  };
}

/** Same range one year earlier (Feb 29 clamps to Feb 28). */
export function yearAgoRange(range: DateRange): DateRange {
  return { start: addMonths(range.start, -12), end: addMonths(range.end, -12) };
}

export function formatMonthLabel(key: string, locale = 'en-US'): string {
  const { y, m } = parseISODate(`${key}-01`);
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}
