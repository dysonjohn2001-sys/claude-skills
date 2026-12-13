import { describe, expect, it } from 'vitest';
import { allocateProportionally, formatMoney, parseMoney, splitEvenly, sum } from '../src/money';

describe('money', () => {
  it('parses strings without float error', () => {
    expect(parseMoney('0.1')).toBe(10);
    expect(parseMoney('$1,234.56')).toBe(123456);
    expect(parseMoney('(4.00)')).toBe(-400);
    expect(parseMoney('19.995')).toBe(2000); // half-up on third decimal
    expect(parseMoney('.99')).toBe(99);
    expect(parseMoney(0.1 + 0.2)).toBe(30);
  });
  it('rejects garbage', () => {
    expect(() => parseMoney('abc')).toThrow();
    expect(() => parseMoney('1.2.3')).toThrow();
  });
  it('formats USD', () => {
    expect(formatMoney(123456)).toBe('$1,234.56');
    expect(formatMoney(-500)).toBe('-$5.00');
    expect(formatMoney(500, { signed: true })).toBe('+$5.00');
  });
  it('allocates proportionally and always reconciles', () => {
    expect(allocateProportionally(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateProportionally(1000, [0, 0])).toEqual([500, 500]);
    expect(allocateProportionally(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    for (let total = 0; total < 500; total += 7) {
      const weights = [3.3, 1.1, 0, 7.7, 2];
      expect(sum(allocateProportionally(total, weights))).toBe(total);
    }
  });
  it('is deterministic on ties', () => {
    expect(splitEvenly(5, 3)).toEqual([2, 2, 1]);
    expect(splitEvenly(5, 3)).toEqual(splitEvenly(5, 3));
  });
});
