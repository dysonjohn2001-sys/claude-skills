// GENERATED from packages/core/src/money.ts by supabase/scripts/sync-core.mjs — do not edit.
/**
 * Exact money arithmetic. All stored amounts are integer minor units (cents for USD).
 * Floating point is never used for stored values; parsing goes through string math.
 */
export type Cents = number;

export class MoneyError extends Error {}

export function assertCents(value: number, label = 'amount'): Cents {
  if (!Number.isSafeInteger(value)) {
    throw new MoneyError(`${label} must be an integer number of minor units, got ${value}`);
  }
  return value;
}

/** Parse "1,234.56", "$12", "-3.5", "(4.00)" into cents without float math. */
export function parseMoney(input: string | number): Cents {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) throw new MoneyError(`Invalid amount: ${input}`);
    input = input.toFixed(2);
  }
  let s = input.trim().replace(/[$,\s]/g, '').replace(/USD$/i, '');
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  }
  if (!/^\d+(\.\d{0,})?$|^\.\d+$/.test(s)) throw new MoneyError(`Invalid amount: ${input}`);
  const [whole = '0', frac = ''] = s.split('.');
  // Round half up on the third decimal using integer math.
  const padded = (frac + '000').slice(0, 3);
  let cents = Number(whole || '0') * 100 + Number(padded.slice(0, 2));
  if (Number(padded[2]) >= 5) cents += 1;
  assertCents(cents);
  return negative ? -cents : cents;
}

export function formatMoney(
  cents: Cents,
  opts: { currency?: string; locale?: string; signed?: boolean; compact?: boolean } = {},
): string {
  const { currency = 'USD', locale = 'en-US', signed = false, compact = false } = opts;
  const fmt = new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    notation: compact ? 'compact' : 'standard',
    maximumFractionDigits: compact ? 1 : 2,
    minimumFractionDigits: compact ? 0 : 2,
  });
  const text = fmt.format(Math.abs(cents) / 100);
  if (cents < 0) return `-${text}`;
  return signed && cents > 0 ? `+${text}` : text;
}

export function sum(values: readonly Cents[]): Cents {
  let total = 0;
  for (const v of values) total += assertCents(v);
  return assertCents(total, 'sum');
}

/**
 * Split `total` across `weights` proportionally using the largest-remainder method.
 * Ties on remainder are broken by original index, so the result is deterministic.
 * The returned parts always sum exactly to `total`.
 */
export function allocateProportionally(total: Cents, weights: readonly number[]): Cents[] {
  assertCents(total, 'total');
  if (weights.length === 0) {
    if (total !== 0) throw new MoneyError('Cannot allocate a non-zero total across zero parts');
    return [];
  }
  const absWeights = weights.map((w) => {
    if (!Number.isFinite(w) || w < 0) throw new MoneyError(`Invalid weight ${w}`);
    return w;
  });
  const weightSum = absWeights.reduce((a, b) => a + b, 0);
  const effective = weightSum === 0 ? absWeights.map(() => 1) : absWeights;
  const effSum = weightSum === 0 ? effective.length : weightSum;
  const sign = total < 0 ? -1 : 1;
  const magnitude = Math.abs(total);
  const raw = effective.map((w) => (magnitude * w) / effSum);
  const floors = raw.map((r) => Math.floor(r));
  let remainder = magnitude - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; remainder > 0; k = (k + 1) % order.length, remainder--) {
    floors[order[k]!.i]! += 1;
  }
  return floors.map((f) => f * sign);
}

/** Split evenly into n parts; earlier parts receive the extra cents. */
export function splitEvenly(total: Cents, parts: number): Cents[] {
  return allocateProportionally(total, Array.from({ length: parts }, () => 1));
}

export function percentOf(part: Cents, whole: Cents): number | null {
  if (whole === 0) return null;
  return part / whole;
}
