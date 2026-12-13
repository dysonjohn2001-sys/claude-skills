// GENERATED from packages/core/src/recurring.ts by supabase/scripts/sync-core.mjs — do not edit.
import { addDays, addMonths, daysBetween, type ISODate } from './dates.ts';
import type { Cents } from './money.ts';
import { normalizeMerchant } from './categorize.ts';

export type Frequency = 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'semiannual' | 'annual';

export const FREQUENCY_DAYS: Record<Frequency, number> = {
  weekly: 7,
  biweekly: 14,
  monthly: 30.44,
  quarterly: 91.31,
  semiannual: 182.62,
  annual: 365.25,
};

export const PER_YEAR: Record<Frequency, number> = {
  weekly: 52,
  biweekly: 26,
  monthly: 12,
  quarterly: 4,
  semiannual: 2,
  annual: 1,
};

const TOLERANCE: Record<Frequency, number> = {
  weekly: 1,
  biweekly: 2,
  monthly: 4,
  quarterly: 10,
  semiannual: 15,
  annual: 20,
};

export interface Charge {
  id: string;
  merchantName: string;
  amount: Cents;
  date: ISODate;
  paymentLast4?: string | null;
}

export interface RecurringSeries {
  merchantKey: string;
  merchantName: string;
  frequency: Frequency;
  occurrences: number;
  chargeIds: string[];
  lastDate: ISODate;
  lastAmount: Cents;
  previousAmount: Cents | null;
  expectedAmount: Cents; // median of recent charges
  nextExpectedDate: ISODate;
  annualizedCost: Cents;
  priceIncrease: { from: Cents; to: Cents; pct: number } | null;
  confidence: number;
  amountStable: boolean;
}

function median(nums: number[]): number {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

export function classifyInterval(days: number): Frequency | null {
  let best: Frequency | null = null;
  let bestErr = Infinity;
  for (const f of Object.keys(FREQUENCY_DAYS) as Frequency[]) {
    const err = Math.abs(days - FREQUENCY_DAYS[f]);
    if (err <= TOLERANCE[f] && err < bestErr) {
      best = f;
      bestErr = err;
    }
  }
  return best;
}

export function nextDate(last: ISODate, f: Frequency): ISODate {
  switch (f) {
    case 'weekly':
      return addDays(last, 7);
    case 'biweekly':
      return addDays(last, 14);
    case 'monthly':
      return addMonths(last, 1);
    case 'quarterly':
      return addMonths(last, 3);
    case 'semiannual':
      return addMonths(last, 6);
    case 'annual':
      return addMonths(last, 12);
  }
}

/**
 * Detect recurring series per merchant. A series needs ≥3 charges (≥2 for annual/semiannual)
 * whose intervals mostly agree on one frequency, and amounts within 40% of the median
 * (variable utility bills still qualify; amountStable reports whether it's fixed-price).
 */
export function detectRecurring(charges: readonly Charge[], today?: ISODate): RecurringSeries[] {
  const groups = new Map<string, Charge[]>();
  for (const c of charges) {
    const key = normalizeMerchant(c.merchantName);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const out: RecurringSeries[] = [];
  for (const [key, list] of groups) {
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    // Collapse same-day duplicates (e.g. split charges) by summing.
    const byDay: Charge[] = [];
    for (const c of sorted) {
      const prev = byDay[byDay.length - 1];
      if (prev && prev.date === c.date) byDay[byDay.length - 1] = { ...prev, amount: prev.amount + c.amount };
      else byDay.push(c);
    }
    if (byDay.length < 2) continue;
    const intervals = byDay.slice(1).map((c, i) => daysBetween(byDay[i]!.date, c.date));
    const votes = new Map<Frequency, number>();
    for (const d of intervals) {
      const f = classifyInterval(d);
      if (f) votes.set(f, (votes.get(f) ?? 0) + 1);
    }
    const top = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    if (!top) continue;
    const [frequency, count] = top;
    const minOccurrences = frequency === 'annual' || frequency === 'semiannual' ? 2 : 3;
    if (byDay.length < minOccurrences) continue;
    const agreement = count / intervals.length;
    if (agreement < 0.7) continue;
    const recent = byDay.slice(-6).map((c) => c.amount);
    const med = median(recent);
    // Wide band so variable utility bills qualify; frequency agreement does the real filtering.
    const withinBand = recent.every((a) => Math.abs(a - med) <= Math.max(100, med * 0.4));
    if (!withinBand) continue;
    const amountStable = recent.every((a) => Math.abs(a - med) <= Math.max(50, med * 0.02));
    const last = byDay[byDay.length - 1]!;
    const prev = byDay[byDay.length - 2]!;
    let priceIncrease: RecurringSeries['priceIncrease'] = null;
    if (last.amount > prev.amount && (last.amount - prev.amount) / prev.amount >= 0.03) {
      priceIncrease = { from: prev.amount, to: last.amount, pct: (last.amount - prev.amount) / prev.amount };
    }
    let next = nextDate(last.date, frequency);
    if (today) while (next < today && daysBetween(next, today) > TOLERANCE[frequency]) next = nextDate(next, frequency);
    // After a price increase the new price is the expectation; otherwise fixed price or median.
    const expected = amountStable || priceIncrease ? last.amount : med;
    out.push({
      merchantKey: key,
      merchantName: last.merchantName,
      frequency,
      occurrences: byDay.length,
      chargeIds: sorted.map((c) => c.id),
      lastDate: last.date,
      lastAmount: last.amount,
      previousAmount: prev.amount,
      expectedAmount: expected,
      nextExpectedDate: next,
      annualizedCost: Math.round(expected * PER_YEAR[frequency]),
      priceIncrease,
      confidence: Math.min(0.99, 0.5 + 0.1 * byDay.length * agreement),
      amountStable,
    });
  }
  return out.sort((a, b) => b.annualizedCost - a.annualizedCost);
}

export interface BillStatus {
  status: 'upcoming' | 'due_soon' | 'paid' | 'missed';
  daysUntil: number;
}

/** A predicted bill is "missed" once its tolerance window passes with no matching payment. */
export function billStatus(expectedDate: ISODate, frequency: Frequency, today: ISODate, paid: boolean): BillStatus {
  const daysUntil = daysBetween(today, expectedDate);
  if (paid) return { status: 'paid', daysUntil };
  if (daysUntil < -TOLERANCE[frequency]) return { status: 'missed', daysUntil };
  if (daysUntil <= 3) return { status: 'due_soon', daysUntil };
  return { status: 'upcoming', daysUntil };
}

/** Flag likely duplicate subscriptions (two services in the same family, e.g. two streaming plans of one brand). */
export function duplicateSubscriptions(series: readonly RecurringSeries[]): [RecurringSeries, RecurringSeries][] {
  const pairs: [RecurringSeries, RecurringSeries][] = [];
  for (let i = 0; i < series.length; i++)
    for (let j = i + 1; j < series.length; j++) {
      const a = series[i]!;
      const b = series[j]!;
      const sameBrand = a.merchantKey.split(' ')[0] === b.merchantKey.split(' ')[0];
      if (sameBrand && a.frequency === b.frequency) pairs.push([a, b]);
    }
  return pairs;
}
