import { describe, expect, it } from 'vitest';

import type { Insights } from '@/core/insights';

import { axisStarts, causeRows, halfStep, hitPoints, hitScale, savingsRows, shownValues, tipText, totalCacheHit, writeTotals } from '@/dashboard/insightsData';

/** `count` days of 2026, from the first of October. */
const days = (count: number) => Array.from({ length: count }, (_, i) => new Date(Date.UTC(2026, 9, i + 1)).toISOString().slice(0, 10));

describe('tipText', () => {
  it('counts one and many, and names the project with both cache hits', () => {
    expect(tipText({ amount: 1, count: 1, kind: 'pauses' }).title).toBe('1 pause outlived the cache');
    expect(tipText({ amount: 1, count: 2, kind: 'switches' }).title).toBe('2 model switches during a conversation');
    expect(tipText({ amount: 1, count: 1743, kind: 'results' }).title).toBe('1,743 tool results over 10,000 tokens');
    expect(tipText({ amount: 1, count: 1, kind: 'prompts' }).title).toBe('1 small prompt on Opus or Fable');
    expect(tipText({ amount: 1, hit: 0.93, kind: 'project', project: { name: 'game', key: 'k', path: 'S:/game' }, usual: 0.97 }).title).toBe('game reads 93% from cache, your usual is 97%');
  });
});

describe('cache writes by cause', () => {
  const causes: Insights['causes'] = {
    compaction: { calls: 2, cost: 1 },
    first: { calls: 3, cost: 2 },
    growth: { calls: 10, cost: 5 },
    idle: { calls: 1, cost: 1.5 },
    model: { calls: 1, cost: 0.5 },
    unexplained: { calls: 0, cost: 0 },
  };

  it('lists every cause, what was new first, each against the largest', () => {
    expect(causeRows(causes).map(row => [row.label, row.calls, row.value, row.share, row.muted])).toEqual([
      ['New content', 10, 5, 1, true],
      ['First call', 3, 2, 0.4, true],
      ['After a compaction', 2, 1, 0.2, true],
      ['After a pause', 1, 1.5, 0.3, false],
      ['Model switch', 1, 0.5, 0.1, false],
      ['Unexplained', 0, 0, 0, false],
    ]);
  });

  it('splits their cost into what was new and what was written again', () => {
    expect(writeTotals(causeRows(causes))).toEqual({ again: 2, fresh: 8, total: 10 });
  });
});

describe('savingsRows', () => {
  it('sets each cost against the dearest', () => {
    expect(savingsRows({ actual: 10, opus: 100, uncached: 50 }).map(row => [row.label, row.value, row.share])).toEqual([
      ['All on Opus, no cache', 100, 1],
      ['Your models, no cache', 50, 0.5],
      ['Your models, with cache', 10, 0.1],
    ]);
  });
});

describe('cache hit chart', () => {
  it('sums the hit over every bucket, absent without input', () => {
    expect(totalCacheHit([{ cacheRead: 90, input: 10 }, { cacheRead: 0, cacheWrite: 100 }])).toBeCloseTo(0.45);
    expect(totalCacheHit([])).toBeUndefined();
  });

  it('starts on a round step just under the lowest share', () => {
    expect(hitScale([0.91, 0.98])).toEqual({ low: 0.9, ticks: [0.9, 0.95, 1] });
    expect(hitScale([0.62])).toEqual({ low: 0.6, ticks: [0.6, 0.7, 0.8, 0.9, 1] });
    expect(hitScale([0.3])).toEqual({ low: 0.25, ticks: [0.25, 0.5, 0.75, 1] });
    expect(hitScale([0.002]).low).toBe(0);
    expect(hitScale([1])).toEqual({ low: 0.95, ticks: [0.95, 1] });
  });

  it('flags the buckets two points or more under the usual, and places their value', () => {
    const rows = [0.97, 0.935, 0.91, 0.95].map((share, i) => ({ bucket: days(4)[i]!, cacheRead: share * 1000, input: 1000 - share * 1000 }));
    expect(hitPoints(days(5), rows, 0.97, 0.9).map(point => point.value)).toEqual([undefined, 'below-left', 'right', 'below-right', undefined]);
    // Under a dip's dot, between two higher neighbours.
    expect(hitPoints(days(4), rows, 0.97, 0.5)[2]!.value).toBe('below');
    // The last bucket of the chart has no room beside it, so its value goes over the dot.
    expect(hitPoints(days(4), rows, 0.97, 0.9).at(-1)!.value).toBe('above');
    expect(hitPoints(days(5), rows, undefined, 0.9).every(point => point.value === undefined)).toBe(true);
    expect(hitPoints(days(5), rows, 0.97, 0.9).at(-1)!.share).toBeUndefined();
  });

  /**
   * The index and place of the days whose value shows on a plot `width` px wide, four weeks with `low` days from the
   * `from`th.
   */
  const placesAt = (width: number, low: number[], from = 10) => {
    const starts = days(28);
    const rows = starts.map((bucket, i) => {
      const share = low[i - from] ?? 0.97;
      return { bucket, cacheRead: share * 1000, input: 1000 - share * 1000 };
    });
    const shown = shownValues(hitPoints(starts, rows, 0.97, 0.9), 0.9, { height: 130, width });
    return starts.flatMap((start, i) => (shown.has(start) ? [[i, shown.get(start)] as const] : []));
  };
  const valuesAt = (width: number, low: number[]) => placesAt(width, low).map(([i]) => i);

  it('leaves out a value that would print over a lower day\'s', () => {
    // A phone's days are 10 px apart.
    expect(valuesAt(280, [0.932, 0.93])).toEqual([11]);
    expect(valuesAt(900, [0.932, 0.93])).toEqual([10, 11]);
    expect(valuesAt(494, [0.93, 0.932, 0.934])).toEqual([10, 11]);
    // Far enough apart in height, neighbours keep both.
    expect(valuesAt(280, [0.95, 0.91])).toEqual([10, 11]);
  });

  it('writes a value near the axis over its dot where the next day\'s dot sits beside it', () => {
    expect(placesAt(280, [0.912, 0.915])).toEqual([[10, 'above'], [11, 'right']]);
    // At the chart's end, the dot in the way is the day before's.
    expect(placesAt(280, [0.915, 0.912], 26)).toEqual([[26, 'left'], [27, 'above']]);
    // Alone, it stays beside its dot.
    expect(placesAt(280, [0.912])).toEqual([[10, 'right']]);
  });
});

describe('halfStep', () => {
  it('gives a round step whose double holds the tallest column', () => {
    expect([244, 250, 251, 19, 0.7, 0].map(halfStep)).toEqual([125, 125, 200, 10, 0.4, 1]);
  });
});

describe('axisStarts', () => {
  const dated = (count: number, phone: boolean) => {
    const starts = days(count);
    const shown = axisStarts(starts, 'day', phone);
    return starts.flatMap((start, i) => (shown.has(start) ? [i] : []));
  };

  it('dates every week of days and the last, half as many on a phone', () => {
    expect(dated(28, false)).toEqual([0, 7, 14, 21, 27]);
    expect(dated(28, true)).toEqual([0, 14, 27]);
  });

  it('leaves out a date too close to the last one', () => {
    expect(dated(30, false)).toEqual([0, 7, 14, 21, 29]);
    expect(dated(10, true)).toEqual([0, 2, 4, 6, 9]);
  });

  it('keeps more columns before the last date the more of them a date covers', () => {
    expect(dated(47, false)).toEqual([0, 7, 14, 21, 28, 35, 46]);
    expect(dated(50, true)).toEqual([0, 14, 28, 49]);
  });
});
