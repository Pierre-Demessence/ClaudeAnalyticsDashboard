import { describe, expect, it } from 'vitest';

import type { FeedCall, Insights } from '@/core/insights';

import { axisStarts, carriedRows, causeRows, feedReason, feedRows, formatPause, halfStep, hitPoints, hitScale, lineSegments, previousWords, savingsRows, shownValues, spendOf, tipText, totalCacheHit, writeTotals } from '@/dashboard/insightsData';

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

describe('lineSegments', () => {
  it('breaks the line where a bucket has no value', () => {
    expect(lineSegments([1, undefined, 2, 3, undefined])).toEqual([[{ i: 0, value: 1 }], [{ i: 2, value: 2 }, { i: 3, value: 3 }]]);
    expect(lineSegments([])).toEqual([]);
  });
});

describe('previousWords', () => {
  it('names the period before the one picked', () => {
    expect(previousWords({ back: 0, kind: 'preset', preset: 'week' }, 7)).toBe('the week before');
    expect(previousWords({ back: 1, kind: 'preset', preset: '4weeks' }, 28)).toBe('the 4 weeks before');
    expect(previousWords({ back: 0, kind: 'preset', preset: '3months' }, 92)).toBe('the 3 months before');
    expect(previousWords({ from: '2026-12-01', kind: 'custom', to: '2026-12-10' }, 10)).toBe('the 10 days before');
    expect(previousWords({ from: '2026-12-01', kind: 'custom', to: '2026-12-01' }, 1)).toBe('the day before');
  });
});

describe('carriedRows', () => {
  /** `count` tools: the `n`th added `n` thousand tokens and read them again ten times, at a cost that ranks them the other way. */
  const carrying = (count: number): Insights['carrying'] => Array.from({ length: count }, (_, i) => ({ name: `t${i + 1}`, cost: count - i, images: i === 0 ? 3 : 0, readTokens: (i + 1) * 10_000, tokens: (i + 1) * 1000 }));

  it('ranks the tools by what was read again in the unit', () => {
    expect(carriedRows(carrying(2), 'tokens').map(row => [row.label, row.added, row.value, row.share])).toEqual([['t2', 2000, 20_000, 1], ['t1', 1000, 10_000, 0.5]]);
    expect(carriedRows(carrying(2), 'cost').map(row => [row.label, row.value])).toEqual([['t1', 2], ['t2', 1]]);
  });

  it('sums the tools past the ninth into one muted row', () => {
    const rows = carriedRows(carrying(11), 'tokens');
    expect(rows).toHaveLength(10);
    expect(rows.at(-1)).toMatchObject({ added: 3000, images: 3, label: '2 more tools', muted: true, value: 30_000 });
    expect(carriedRows(carrying(9), 'tokens').every(row => !row.muted)).toBe(true);
    expect(carriedRows([], 'tokens')).toEqual([]);
  });
});

describe('spendOf', () => {
  const rows = [
    { input: 600, key: '', splitKey: 'high' },
    { input: 397, key: '', splitKey: 'xhigh' },
    { input: 3, key: '', splitKey: 'low' },
    { input: 100, key: '', splitKey: '' },
    ...['a', 'b', 'c', 'd', 'e', 'f', '?'].map((key, i) => ({ input: 100 - i, key, splitKey: 'high' })),
  ];

  it('splits the main agent, by level, from the subagents, by type', () => {
    const spend = spendOf(rows, 'tokens');
    expect(spend.main).toBe(1100);
    expect(spend.subagents).toBe(679);
    // The low level is under 0.5% of the effort, and the calls without a level are in the total only.
    expect(spend.effort.map(row => [row.label, row.value])).toEqual([['High', 600], ['Extra high', 397]]);
    expect(spend.types.map(row => [row.label, row.value, row.muted])).toEqual([['a', 100, false], ['b', 99, false], ['c', 98, false], ['d', 97, false], ['e', 96, false], ['2 more types', 189, true]]);
  });

  it('keeps a level at 0.5% of the effort, and leaves out one just under', () => {
    const levels = (low: number) => spendOf([{ input: low, key: '', splitKey: 'low' }, { input: 200_000 - low, key: '', splitKey: 'high' }], 'tokens').effort.map(row => row.label);
    expect(levels(1000)).toEqual(['High', 'Low']);
    expect(levels(999)).toEqual(['High']);
  });

  it('names a subagent of no recorded type, and reads the cost in dollars', () => {
    const spend = spendOf([{ cost: 2, input: 50, key: '?', splitKey: '' }], 'cost');
    expect(spend).toMatchObject({ effort: [], main: 0, subagents: 2 });
    expect(spend.types.map(row => [row.label, row.value])).toEqual([['Unknown', 2]]);
  });
});

/** A call far above the usual. */
const call = (extra: Partial<FeedCall> = {}): FeedCall => ({ cost: 2, project: { name: 'game', path: 'S:/game' }, reason: 'growth', sessionId: 's1', ts: 1, ...extra });

describe('feed reasons', () => {
  it('writes a pause in minutes, hours, then days', () => {
    expect(formatPause(11 * 60_000)).toBe('11 min');
    expect(formatPause(134 * 60_000)).toBe('2 h 14 min');
    expect(formatPause(42 * 3_600_000)).toBe('1 d 18 h');
    expect(formatPause(48 * 3_600_000)).toBe('2 d');
  });

  it('says why in words, with "an" before 8, 11 and 18', () => {
    expect((['cacheRead', 'compaction', 'first', 'growth', 'input', 'output', 'unexplained'] as const).map(reason => feedReason(call({ reason })))).toEqual(['Large context', 'After a compaction', 'First call', 'New content', 'Large uncached input', 'Long reply', 'Unexplained']);
    expect(feedReason(call({ pauseMs: 8 * 3_600_000, reason: 'idle' }))).toBe('After an 8 h 0 min pause');
    expect(feedReason(call({ pauseMs: 11 * 60_000, reason: 'idle' }))).toBe('After an 11 min pause');
    expect(feedReason(call({ pauseMs: 80 * 60_000, reason: 'idle' }))).toBe('After a 1 h 20 min pause');
    expect(feedReason(call({ model: 'claude-fable-5', reason: 'model' }))).toBe('Switched to Fable');
  });
});

describe('feedRows', () => {
  const feed: Insights['feed'] = {
    calls: [call({ title: 'Draw the map' }), call({ branch: 'main', sessionId: undefined })],
    conversations: [{ cost: 40, project: { name: 'game', path: 'S:/game' }, sessionId: 's2', times: 80.6, title: 'Profile the scan', ts: 2 }],
  };

  it('names a row by its title over its project, else by where it ran', () => {
    const [titled, untitled] = feedRows(feed, 'calls');
    expect(titled).toMatchObject({ name: 'Draw the map', project: 'game', sessionId: 's1', why: 'New content' });
    expect(untitled!.name).toContain('game');
    expect(untitled!.project).toBeUndefined();
    expect(untitled!.sessionId).toBeUndefined();
    expect(titled!.id).not.toBe(untitled!.id);
  });

  it('tells a conversation by how many medians it cost', () => {
    expect(feedRows(feed, 'conversations')).toEqual([{ id: 's2', name: 'Profile the scan', cost: 40, project: 'game', sessionId: 's2', ts: 2, why: '81× your median' }]);
  });
});
