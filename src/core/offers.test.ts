import { describe, expect, it } from 'vitest';

import type { Offer } from './offers.ts';

import { afterLimitMs, clockMs, limitCost, limitMs, limitWeight, offerAt, OFFERS, offerWithin } from './offers.ts';

const HOUR = 3_600_000;
/** Hours 10 to 20 at 2×, hours 30 to 40 at 4×. */
const offers: Offer[] = [
  { from: 10 * HOUR, multiplier: 2, to: 20 * HOUR },
  { from: 30 * HOUR, multiplier: 4, to: 40 * HOUR },
];
/** $1 an hour. */
const costBetween = (from: number, to: number) => (to - from) / HOUR;
const cost = (from: number, to: number) => limitCost(costBetween, offers)(from * HOUR, to * HOUR);
const hours = (from: number, to: number) => limitMs(from * HOUR, to * HOUR, offers) / HOUR;

describe('offers', () => {
  it('knows the holiday 2026 offer, its end excluded', () => {
    expect(offerAt(Date.parse('2026-12-21T18:59:59Z'))).toBeUndefined();
    expect(offerAt(Date.parse('2026-12-21T19:00:00Z'))).toBe(OFFERS[0]);
    expect(offerAt(Date.parse('2027-01-03T23:59:59Z'))?.multiplier).toBe(2);
    expect(offerAt(Date.parse('2027-01-04T00:00:00Z'))).toBeUndefined();
  });

  it('weighs a dollar by the offer it is spent in', () => {
    expect([9, 10, 20, 35].map(hour => limitWeight(hour * HOUR, offers))).toEqual([1, 0.5, 1, 0.25]);
  });

  it('finds the offer a span shares time with, not one it only touches', () => {
    expect(offerWithin(0, 10 * HOUR, offers)).toBeUndefined();
    expect(offerWithin(20 * HOUR, 30 * HOUR, offers)).toBeUndefined();
    expect(offerWithin(0, 11 * HOUR, offers)).toBe(offers[0]);
    expect(offerWithin(39 * HOUR, 50 * HOUR, offers)).toBe(offers[1]);
  });

  it.each([
    ['before any offer', 0, 10, 10],
    ['between two offers', 20, 30, 10],
    ['inside one', 12, 16, 2],
    ['across a start', 8, 12, 3],
    ['across an end', 18, 22, 3],
    ['across both ends', 5, 25, 15],
    ['across two offers', 0, 50, 37.5],
    ['empty', 12, 12, 0],
  ])('weighs the cost and the time of a span %s', (_, from, to, expected) => {
    expect(cost(from, to)).toBeCloseTo(expected, 10);
    expect(hours(from, to)).toBeCloseTo(expected, 10);
  });

  it('leaves a span outside every offer exactly as it is', () => {
    const uneven = () => 0.1 + 0.2;
    expect(limitCost(uneven, offers)(20 * HOUR, 30 * HOUR)).toBe(uneven());
    expect(limitCost(uneven, [])(0, 50 * HOUR)).toBe(uneven());
    expect(limitMs(1, 10, offers)).toBe(9);
    expect(afterLimitMs(1, 9, offers)).toBe(10);
    expect(clockMs(Date.parse('2026-11-01T00:00:00Z'), 0.1)).toBe(0.1);
  });

  it('finds the instant a weighted time ends at, the inverse of the weighing', () => {
    for (const from of [0, 5, 10, 15, 20, 25, 35, 45]) {
      for (const to of [from, from + 1, from + 6, from + 12, from + 30, from + 60])
        expect(afterLimitMs(from * HOUR, limitMs(from * HOUR, to * HOUR, offers), offers) / HOUR).toBeCloseTo(to, 6);
    }
    expect(afterLimitMs(0, Infinity, offers)).toBe(Infinity);
  });
});
