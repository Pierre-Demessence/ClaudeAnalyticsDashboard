import { describe, expect, it } from 'vitest';

import type { RangeContext } from '@/core/range';
import type { UsageQueryRow } from '@/core/usageQuery';

import { DAY_MS } from '@/core/calibration';
import { cacheDayLabel, cacheScale, cacheTop, effortShade, labelStep, logHeight, tokensTiles, usesDayLabels } from '@/dashboard/tokensData';

describe('tokensTiles', () => {
  const NOW = Date.parse('2026-10-08T12:00:00Z');
  const ctx: RangeContext = { firstMessage: Date.parse('2026-09-01T08:00:00Z'), now: NOW, resets: [], timeZone: 'UTC' };
  /** Mon 5 Oct to Mon 12 Oct, read on Thu 8 Oct. */
  const range = { from: Date.parse('2026-10-05T00:00:00Z'), to: Date.parse('2026-10-12T00:00:00Z') };
  const previous = { from: range.from - 7 * DAY_MS, to: NOW - 7 * DAY_MS };
  const figures = (values: Partial<UsageQueryRow>): UsageQueryRow => ({ cacheRead: 0, cacheWrite: 0, conversations: 1, input: 0, output: 0, prompts: 1, uncovered: 0, ...values });
  const usage = {
    previousTotals: [figures({ cacheRead: 200, input: 50, output: 80, prompts: 4 })],
    tilesByDay: [figures({ bucket: '2026-10-05', input: 40, output: 10 }), figures({ bucket: '2026-10-07', input: 20, output: 10 })],
    totals: [figures({ cacheRead: 100, cacheWrite: 30, conversations: 2, input: 60, output: 20, prompts: 3 })],
  };
  const tile = (id: string, tiles = tokensTiles({ ctx, previous, range, usage })) => tiles.find(t => t.id === id)!;

  it('lists the range\'s sums with their change against the previous period', () => {
    expect(tokensTiles({ ctx, previous, range, usage }).map(t => [t.label, t.value, t.change])).toEqual([
      ['Input', 60, 20],
      ['Output', 20, -75],
      ['Cache read', 100, -50],
      ['Cache write', 30, undefined],
      ['Conversations', 2, 100],
      ['Prompts', 3, -25],
    ]);
  });

  it('draws each day up to today, zero where it had no call', () => {
    expect(tile('input').spark).toEqual([40, 0, 20, 0]);
  });

  it('draws each weekly window of a long range, zero where it had no call', () => {
    const long = { from: Date.parse('2026-09-14T00:00:00Z'), to: Date.parse('2026-12-07T00:00:00Z') };
    const tiles = tokensTiles({ ctx, range: long, usage: { tilesByWeek: [figures({ bucket: '2026-09-28', input: 7 })], totals: [figures({ input: 7 })] } });
    expect(tile('input', tiles).spark).toEqual([0, 0, 7, 0]);
  });

  it('shows no change without a previous period, or one with no call', () => {
    const changes = (tiles: ReturnType<typeof tokensTiles>) => tiles.map(t => t.change).filter(change => change !== undefined);
    expect(changes(tokensTiles({ ctx, range, usage }))).toEqual([]);
    expect(changes(tokensTiles({ ctx, previous, range, usage: { ...usage, previousTotals: [] } }))).toEqual([]);
  });

  it('shows no change when the previous period starts before the first stored call', () => {
    const tiles = tokensTiles({ ctx: { ...ctx, firstMessage: previous.from + 1 }, previous, range, usage });
    expect(tiles.map(t => t.change).filter(change => change !== undefined)).toEqual([]);
    expect(tile('input', tiles).value).toBe(60);
  });

  it('knows no Prompts for a range with a call read before the fields it needs', () => {
    const tiles = tokensTiles({ ctx, previous, range, usage: { ...usage, totals: [figures({ input: 60, prompts: 1, uncovered: 1 })] } });
    expect(tile('prompts', tiles)).toEqual({ id: 'prompts', label: 'Prompts' });
    expect(tile('input', tiles).change).toBe(20);
  });

  it('shows no Prompts change when the previous period has such a call', () => {
    const tiles = tokensTiles({ ctx, previous, range, usage: { ...usage, previousTotals: [figures({ input: 50, prompts: 4, uncovered: 2 })] } });
    expect(tile('prompts', tiles).value).toBe(3);
    expect(tile('prompts', tiles).change).toBeUndefined();
    expect(tile('input', tiles).change).toBe(20);
  });
});

describe('cacheTop', () => {
  it('places 100% at the top and the lowest share at the bottom, the reference line between', () => {
    expect(cacheTop(1, 0.5)).toBe(0);
    expect(cacheTop(0.5, 0.5)).toBe(100);
    expect(cacheTop(0.9, 0.5)).toBeCloseTo(20);
    expect(cacheTop(0.9, 0.8)).toBeCloseTo(50);
  });

  it('keeps a share outside the scale on its edge', () => {
    expect(cacheTop(0.1, 0.5)).toBe(100);
    expect(cacheTop(1.2, 0.5)).toBe(0);
  });
});

describe('cacheScale', () => {
  it('starts in 5% steps just under the lowest day', () => {
    expect(cacheScale([0.62, 0.95]).low).toBe(0.55);
    expect(cacheScale([0.3]).low).toBe(0.25);
    expect(cacheScale([0.5, 0.99]).low).toBe(0.45);
  });

  it('never starts above 85%, so the reference line keeps room', () => {
    expect(cacheScale([0.97, 0.99]).low).toBe(0.85);
    expect(cacheScale([]).low).toBe(0.85);
  });

  it('labels the bottom, the 90% reference and the top, with nothing crowding the reference', () => {
    expect(cacheScale([0.97]).ticks).toEqual([0.85, 0.9, 1]);
    expect(cacheScale([0.87]).ticks).toEqual([0.8, 0.85, 0.9, 1]);
    expect(cacheScale([0.62]).ticks).toEqual([0.6, 0.7, 0.8, 0.9, 1]);
    const wide = cacheScale([0.02]);
    expect(wide.low).toBe(0);
    expect(wide.ticks).toEqual([0, 0.25, 0.5, 0.75, 0.9, 1]);
  });

  it('keeps every tick inside the scale', () => {
    for (const shares of [[0.1], [0.4, 0.9], [0.77], [0.99]]) {
      const { low, ticks } = cacheScale(shares);
      expect(ticks.every(tick => tick >= low && tick <= 1)).toBe(true);
    }
  });
});

describe('cache axis labels', () => {
  it('labels each of up to 14 days by its weekday and day number', () => {
    expect(usesDayLabels(14, 'day')).toBe(true);
    expect(labelStep(14, 'day')).toBe(1);
    expect(cacheDayLabel('2026-12-02', true)).toBe('Wed 2');
  });

  it('prints about 7 dates for more days, and for any run of weeks', () => {
    expect(usesDayLabels(15, 'day')).toBe(false);
    expect(labelStep(28, 'day')).toBe(4);
    expect(usesDayLabels(3, 'week')).toBe(false);
    expect(labelStep(14, 'week')).toBe(2);
    expect(labelStep(3, 'week')).toBe(1);
    expect(cacheDayLabel('2026-12-02', false)).toBe('2 Dec');
  });
});

describe('logHeight', () => {
  it('gives the largest bin the full height, an empty one none and a single message a visible bar', () => {
    expect(logHeight(1000, 1000)).toBeCloseTo(100);
    expect(logHeight(0, 1000)).toBe(0);
    expect(logHeight(1, 100000)).toBeGreaterThanOrEqual(2);
  });
});

describe('effortShade', () => {
  it('gives each effort level its own step of the ramp, lowest to highest', () => {
    expect(['low', 'medium', 'high', 'xhigh', 'max'].map(effortShade)).toEqual([1, 2, 3, 4, 5]);
  });

  it('puts a level it does not know in the middle', () => {
    expect(effortShade('ultra')).toBe(3);
  });
});
