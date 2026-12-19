import { describe, expect, it } from 'vitest';

import type { ActivityInput } from './activity.ts';
import type { UsageRecord } from './types.ts';

import { buildActivity } from './activity.ts';
import { createRecordIndex } from './recordIndex.ts';

/** Opus 5.5: $20 per million output tokens, $4 input, $0.2 cache read, $5 5-minute write, $8 1-hour write. */
function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 0, project: 'S--Dev-app', sessionId: 's1', ts, ...extra };
}

/** Saturday 3 Oct 2026, 14:00 in Paris (UTC+2); the weekly window started Thursday. */
const base: Omit<ActivityInput, 'records'> = {
  chartFrom: '2026-08-30',
  now: Date.parse('2026-10-03T12:00:00Z'),
  timeZone: 'Europe/Paris',
  weekStart: Date.parse('2026-10-01T00:00:00Z'),
};
const activity = (records: UsageRecord[], extra: Partial<ActivityInput> = {}) => buildActivity({ ...base, records, ...extra });

describe('heatmap', () => {
  it('averages cost per weekday and local hour over the last 28 days', () => {
    const { heatmap } = activity([
      rec('2026-09-01T10:00:00Z', { output: 1_000_000 }), // before the range
      rec('2026-10-01T10:30:00Z', { output: 1_000_000 }), // Thu 12:30
      rec('2026-09-28T22:30:00Z', { output: 200_000 }), // Tue 00:30 local, Mon in UTC
    ]);
    expect(heatmap.from).toBe('2026-09-06');
    expect(heatmap.to).toBe('2026-10-03');
    // 28 days hold 4 of each weekday.
    expect(heatmap.cells[3]![12]).toBeCloseTo(5);
    expect(heatmap.cells[1]![0]).toBeCloseTo(1);
    expect(heatmap.cells[0]!.every(v => v === 0)).toBe(true);
  });

  it('starts at the first imported day, counting only the weekdays it holds', () => {
    const { heatmap } = activity([rec('2026-10-01T10:30:00Z', { output: 1_000_000 })]);
    expect(heatmap.from).toBe('2026-10-01');
    expect(heatmap.cells[3]![12]).toBeCloseTo(20);
    expect(heatmap.cells[0]![12]).toBe(0);
  });
});

describe('cache', () => {
  it('measures the week\'s cache-read share, savings and write cost share', () => {
    const { cache } = activity([
      rec('2026-09-30T10:00:00Z', { cacheRead: 5_000_000 }), // before the week
      rec('2026-10-01T10:00:00Z', { cacheRead: 900_000, input: 100_000 }),
      rec('2026-10-02T10:00:00Z', { cacheWrite5m: 1_000_000 }),
    ]);
    expect(cache.week!.readShare).toBeCloseTo(0.45);
    // 0.9 M tokens read at $0.2 instead of $4, less the $1 more that writing 1 M tokens costs ($5 instead of $4).
    expect(cache.week!.saved).toBeCloseTo(3.42 - 1);
    expect(cache.week!.writeCostShare).toBeCloseTo(5 / 5.58);
  });

  it('gives the daily share over 14 local days, none on days without usage', () => {
    const { cache } = activity([rec('2026-10-01T10:00:00Z', { cacheRead: 300, input: 100 })]);
    expect(cache.daily).toHaveLength(14);
    expect(cache.daily[0]).toEqual({ day: '2026-09-20' });
    expect(cache.daily.find(d => d.day === '2026-10-01')).toEqual({ day: '2026-10-01', readShare: 0.75 });
  });

  it('has no week figures without usage this week', () => {
    expect(activity([rec('2026-09-30T10:00:00Z', { cacheRead: 100 })]).cache.week).toBeUndefined();
  });

  describe('flushes', () => {
    /** Ten steady turns from `start`, then a turn after a 10-minute pause that reads nothing and writes 50k tokens. */
    function flushAfterPause(start: string, sessionId: string): UsageRecord[] {
      const first = Date.parse(start);
      const steady = Array.from({ length: 10 }, (_, i) => rec(new Date(first + i * 30_000).toISOString(), { cacheRead: 20_000, cacheWrite5m: 200, sessionId }));
      return [...steady, rec(new Date(first + 270_000 + 600_000).toISOString(), { cacheWrite5m: 50_000, sessionId })];
    }
    // The previous 20.2k-token prompt written again at $5/M instead of read at $0.2/M.
    const EXTRA = 20_200 * 4.8 / 1_000_000;

    it('counts the flushes of each local day', () => {
      const { cache } = activity([...flushAfterPause('2026-09-30T10:00:00Z', 's1'), ...flushAfterPause('2026-10-01T10:00:00Z', 's2'), ...flushAfterPause('2026-10-02T21:50:00Z', 's3')]);
      const daily = (day: string) => cache.daily.find(d => d.day === day)?.flushes;
      expect(daily('2026-09-30')).toEqual({ extra: expect.closeTo(EXTRA, 6), idleGap: 1, noGap: 0 });
      expect(daily('2026-10-01')).toMatchObject({ idleGap: 1 });
      // 22:00 UTC is 00:00 local on the 3rd.
      expect(daily('2026-10-02')).toBeUndefined();
      expect(daily('2026-10-03')).toMatchObject({ idleGap: 1 });
    });

    it('counts a day with only a read collapse separately from pauses', () => {
      const steady = Array.from({ length: 10 }, (_, i) => rec(new Date(Date.parse('2026-10-01T10:00:00Z') + i * 30_000).toISOString(), { cacheRead: 20_000, cacheWrite5m: 200 }));
      const { cache } = activity([...steady, rec('2026-10-01T10:05:00Z', { cacheRead: 4000, cacheWrite5m: 18_000 })]);
      // 16.2k of the 18k written again: the previous 20.2k-token prompt less the 4k still read.
      expect(cache.daily.find(d => d.day === '2026-10-01')!.flushes).toEqual({ extra: expect.closeTo(16_200 * 4.8 / 1_000_000, 6), idleGap: 0, noGap: 1 });
    });

    it('has none without flushes', () => {
      const { cache } = activity([rec('2026-10-01T10:00:00Z', { cacheRead: 300, input: 100 })]);
      expect(cache.daily.every(d => d.flushes === undefined)).toBe(true);
    });

    it('lets a compaction excuse a read drop', () => {
      const steady = Array.from({ length: 10 }, (_, i) => rec(new Date(Date.parse('2026-10-01T10:00:00Z') + i * 30_000).toISOString(), { cacheRead: 20_000, cacheWrite5m: 200 }));
      const drop = rec('2026-10-01T10:05:00Z', { cacheRead: 4000, cacheWrite5m: 18_000 });
      const flushed = (extra: Partial<ActivityInput> = {}) => activity([...steady, drop], extra).cache.daily.some(d => d.flushes);
      expect(flushed()).toBe(true);
      const compaction = { key: 'c', kind: 'compaction' as const, sessionId: 's1', ts: '2026-10-01T10:04:30Z' };
      expect(flushed({ events: [compaction] })).toBe(false);
    });
  });
});

describe('messageCost', () => {
  it('bins the week\'s message costs, an edge going to the higher bin', () => {
    const { messageCost } = activity([
      rec('2026-10-01T10:00:00Z', { output: 250 }), // $0.005
      rec('2026-10-01T10:01:00Z', { output: 1_000 }), // $0.02
      rec('2026-10-01T10:02:00Z', { output: 25_000 }), // $0.50
      rec('2026-10-01T10:03:00Z', { output: 50_000 }), // $1
      rec('2026-10-01T10:04:00Z', { output: 750_000 }), // $15
      rec('2026-09-30T10:00:00Z', { output: 250 }), // before the week
    ]);
    expect(messageCost.bins).toEqual([1, 1, 0, 0, 1, 1, 0, 1]);
  });

  it('lists the 5 costliest messages of $1 or more, with the count', () => {
    const records = [1, 2, 3, 4, 5, 6].map(n => rec(`2026-10-01T1${n}:00:00Z`, { output: n * 100_000 }));
    records.push(rec('2026-10-02T10:00:00Z', { output: 40_000 })); // $0.80
    const { messageCost } = activity(records);
    expect(messageCost.outlierCount).toBe(6);
    expect(messageCost.outliers.map(o => o.cost)).toEqual([12, 10, 8, 6, 4].map(c => expect.closeTo(c)));
    expect(messageCost.outliers[0]).toMatchObject({ name: 'app', cause: 'output', tokens: 600_000 });
    expect(messageCost.outliers[0]!.pauseMs).toBeUndefined();
  });

  it('names the cache write that dominates and the pause that let the cache expire', () => {
    const { messageCost } = activity([
      rec('2026-10-01T10:00:00Z', { cwd: 'S:\\Dev\\app' }),
      rec('2026-10-01T13:30:00Z', { cacheWrite1h: 500_000, cwd: 'S:\\Dev\\app\\src' }),
      rec('2026-10-01T13:32:00Z', { cacheWrite5m: 300_000 }),
      rec('2026-10-01T15:00:00Z', { cacheWrite1h: 200_000, sessionId: 's2' }),
    ]);
    expect(messageCost.outliers[0]).toMatchObject({ name: 'app', cause: 'cacheWrite1h', pauseMs: 3.5 * 3_600_000, tokens: 500_000 });
    // A new conversation has no previous message; 2 minutes is within the 5-minute cache.
    expect(messageCost.outliers.slice(1).map(o => [o.cause, o.pauseMs])).toEqual([['cacheWrite1h', undefined], ['cacheWrite5m', undefined]]);
  });

  it('measures the pause on the main conversation alone: its subagents keep their own caches', () => {
    // A subagent worked from 10:05 to 11:55 while the main conversation, whose cache lives an hour, waited.
    const subagent = [5, 35, 65, 95, 115].map(minutes => rec(new Date(Date.parse('2026-10-01T10:00:00Z') + minutes * 60_000).toISOString(), { model: 'claude-haiku-4-5', output: 100, sidechain: true }));
    const { messageCost } = activity([
      rec('2026-10-01T10:00:00Z'),
      ...subagent,
      rec('2026-10-01T12:00:00Z', { cacheWrite1h: 500_000 }),
    ]);
    expect(messageCost.outliers[0]).toMatchObject({ cause: 'cacheWrite1h', pauseMs: 2 * 3_600_000 });
  });

  it('measures a subagent\'s pause on its own messages: parallel subagents keep caches of their own', () => {
    const { messageCost } = activity([
      rec('2026-10-01T10:00:00Z', { agentId: 'a', sidechain: true }),
      rec('2026-10-01T10:10:00Z', { agentId: 'b', sidechain: true }),
      rec('2026-10-01T10:20:00Z', { agentId: 'a', cacheWrite5m: 300_000, sidechain: true }),
      // A subagent's first message has no cache to lose, whatever ran before it.
      rec('2026-10-01T11:00:00Z', { agentId: 'c', cacheWrite5m: 400_000, sidechain: true }),
    ]);
    expect(messageCost.outliers.map(o => o.pauseMs)).toEqual([undefined, 20 * 60_000]);
  });
});

describe('upgrades', () => {
  it('marks the days on which the highest version seen rose, once per day', () => {
    const { upgrades } = activity([
      rec('2026-08-20T10:00:00Z', { version: '2.1.280' }), // first version: not an upgrade
      rec('2026-08-25T10:00:00Z', { version: '2.1.283' }), // before the chart
      rec('2026-09-28T10:00:00Z', { version: '2.1.284' }),
      rec('2026-09-29T10:00:00Z', { version: '2.1.281' }), // an older surface
      rec('2026-09-30T08:00:00Z', { version: '2.1.285' }),
      rec('2026-09-30T20:00:00Z', { version: '2.1.286' }),
      rec('2026-10-01T10:00:00Z', { version: undefined }),
    ]);
    expect(upgrades).toEqual([
      { day: '2026-09-28', version: '2.1.284' },
      { day: '2026-09-30', version: '2.1.286' },
    ]);
  });
});

describe('over a past range', () => {
  const september = { from: Date.parse('2026-08-31T22:00:00Z'), to: Date.parse('2026-09-30T22:00:00Z') };

  it('averages the heatmap over the days of the range only', () => {
    const { heatmap } = activity([
      rec('2026-09-01T10:00:00Z', { output: 0 }), // the first imported day
      rec('2026-09-10T10:00:00Z', { output: 1_000_000 }), // Thu 10 Sep 12:00
      rec('2026-10-01T10:00:00Z', { output: 1_000_000 }), // after
    ], { heatmap: september });
    expect(heatmap.from).toBe('2026-09-01');
    expect(heatmap.to).toBe('2026-09-30');
    // Thursdays in September 2026: 3, 10, 17, 24.
    expect(heatmap.cells[3]![12]).toBeCloseTo(5);
  });

  it('measures the cache stats and cost bins over the messages range', () => {
    const records = [
      rec('2026-09-10T10:00:00Z', { cacheRead: 900_000, input: 100_000 }),
      rec('2026-10-01T10:00:00Z', { output: 1_000_000 }),
    ];
    const { cache, messageCost } = activity(records, { messages: september });
    expect(cache.week!.readShare).toBeCloseTo(0.9);
    expect(messageCost.bins.reduce((a, b) => a + b)).toBe(1);
  });

  it('gives one cache bucket per local day for a range of 62 days or fewer', () => {
    const { cache } = activity([rec('2026-09-10T10:00:00Z', { cacheRead: 300, input: 100 })], { cache: september });
    expect(cache.bucket).toBe('day');
    expect(cache.daily).toHaveLength(30);
    expect(cache.daily.find(d => d.day === '2026-09-10')!.readShare).toBeCloseTo(0.75);
  });

  it('gives one bucket per weekly window beyond 62 days, named by the day it starts', () => {
    const range = { from: Date.parse('2026-07-01T22:00:00Z'), to: Date.parse('2026-09-30T22:00:00Z') };
    const { cache } = activity([
      rec('2026-09-10T10:00:00Z', { cacheRead: 300, input: 100 }),
      rec('2026-09-11T10:00:00Z', { cacheRead: 100, input: 100 }),
    ], { cache: range });
    expect(cache.bucket).toBe('week');
    // Local Mondays by default: 7 Sep.
    expect(cache.daily.find(d => d.day === '2026-09-07')!.readShare).toBeCloseTo(400 / 600);
    expect(cache.daily.length).toBeGreaterThan(12);
  });

  it('detects the flush of a range in a conversation that started before it', () => {
    // Ten steady turns end 4.5 minutes before the range; the turn that comes 10 minutes after the last rewrites the cache inside it.
    const before = Array.from({ length: 10 }, (_, i) => rec(new Date(Date.parse('2026-08-31T21:55:00Z') - (9 - i) * 30_000).toISOString(), { cacheRead: 20_000, cacheWrite5m: 200 }));
    const flush = rec('2026-08-31T22:05:00Z', { cacheWrite5m: 50_000 });
    const { cache } = activity([...before, flush], { cache: september });
    expect(cache.daily.find(d => d.day === '2026-09-01')!.flushes).toMatchObject({ idleGap: 1 });
  });

  it('counts a message on the first instant of the range, not one on its end, in the heatmap, cache and costs', () => {
    const records = [
      rec('2026-08-31T21:59:59Z', { cacheRead: 100, input: 100, output: 1_000_000 }),
      rec('2026-08-31T22:00:00Z', { cacheRead: 300, input: 100, output: 1_000_000 }),
      rec('2026-09-30T22:00:00Z', { cacheRead: 900, input: 100, output: 1_000_000 }),
    ];
    const { cache, heatmap, messageCost } = activity(records, { cache: september, heatmap: september, messages: september });
    expect(cache.week!.readShare).toBeCloseTo(300 / 400);
    expect(cache.daily[0]).toMatchObject({ day: '2026-09-01' });
    expect(cache.daily[0]!.readShare).toBeCloseTo(0.75);
    expect(messageCost.bins.reduce((a, b) => a + b)).toBe(1);
    expect(heatmap.cells.flat().reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });

  it('ignores a version that does not compare with the highest', () => {
    const { upgrades } = activity([
      rec('2026-10-01T10:00:00Z', { version: '2.1.0' }),
      rec('2026-10-02T10:00:00Z', { version: '2.1.0-beta' }),
      rec('2026-10-03T10:00:00Z', { version: '2.1.1' }),
    ]);
    expect(upgrades).toEqual([{ day: '2026-10-03', version: '2.1.1' }]);
  });

  it('keeps the upgrades within the chart days', () => {
    const { upgrades } = activity([
      rec('2026-08-20T10:00:00Z', { version: '2.0.1' }),
      rec('2026-09-10T10:00:00Z', { version: '2.0.2' }),
      rec('2026-10-01T10:00:00Z', { version: '2.0.3' }),
    ], { chartFrom: '2026-09-01', chartTo: '2026-09-30' });
    expect(upgrades).toEqual([{ day: '2026-09-10', version: '2.0.2' }]);
  });

  it('gives the days of each time zone from the same index', () => {
    const records = [
      rec('2026-09-10T10:00:00Z', { version: '2.0.1' }),
      rec('2026-09-10T23:00:00Z', { version: '2.0.2' }),
    ];
    const index = createRecordIndex(records);
    expect(activity(records, { index }).upgrades).toEqual([{ day: '2026-09-11', version: '2.0.2' }]);
    expect(activity(records, { index, timeZone: 'UTC' }).upgrades).toEqual([{ day: '2026-09-10', version: '2.0.2' }]);
    expect(activity(records, { chartFrom: '2026-09-11', index }).upgrades).toEqual([{ day: '2026-09-11', version: '2.0.2' }]);
  });
});
