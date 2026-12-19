import { describe, expect, it } from 'vitest';

import type { FiveHourSpan, SessionsInput } from './sessions.ts';
import type { ApiEvent, PlanPeriod, Snapshot, UsageRecord } from './types.ts';

import { createCostIndex } from './aggregate.ts';
import { createRecordIndex } from './recordIndex.ts';
import { buildSessions, finishedSessions, fiveHourSpans, fiveHourWindows, RESET_MATCH_MS, restartPoint, sessionStats, sessionTailCosts, withProjects, withShifts } from './sessions.ts';

/** $20 of Opus 5.5 output by default. */
function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 1_000_000, project: 'S--Dev-app', sessionId: 's1', ts, ...extra };
}

function snap(ts: string, fiveHourResetsAt: string | undefined, fiveHour?: number): Snapshot {
  return { fiveHour, fiveHourResetsAt, source: 'endpoint', ts, weekly: 10, weeklyResetsAt: '2026-10-08T00:00:00.000Z' };
}

/** Saturday 3 Oct 2026, 14:00 in Paris (UTC+2): the range starts Sun 27 Sep 00:00 local. */
const base: Omit<SessionsInput, 'records' | 'snapshots'> = {
  limitThreshold: 95,
  now: Date.parse('2026-10-03T12:00:00Z'),
  timeZone: 'Europe/Paris',
};
function sessions(records: UsageRecord[], snapshots: Snapshot[] = [], extra: Partial<SessionsInput> = {}) {
  return buildSessions({ ...base, records, snapshots, ...extra });
}

describe('reading windows', () => {
  it('builds one window per 5-hour reset, its peak the highest reading', () => {
    const { windows } = sessions([], [
      snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z', 30),
      snap('2026-10-02T11:00:00Z', '2026-10-02T12:50:00.000Z', 60),
      snap('2026-10-02T10:00:00Z', '2026-10-02T12:50:00.000Z', 45),
    ]);
    expect(windows).toHaveLength(1);
    expect(windows[0]).toMatchObject({ cost: 0, end: '2026-10-02T12:50:00.000Z', messages: 0, peak: 60, source: 'reading', start: '2026-10-02T07:50:00.000Z' });
    expect(windows[0]!.capped).toBeUndefined();
  });

  it('has no peak without a 5-hour %, and manual readings anchor nothing', () => {
    const { windows } = sessions([rec('2026-10-02T08:00:00Z')], [
      snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z'),
      { fiveHour: 80, source: 'manual', ts: '2026-10-01T09:00:00Z', weekly: 10, weeklyResetsAt: '2026-10-08T00:00:00.000Z' },
    ]);
    expect(windows).toHaveLength(1);
    expect(windows[0]!.peak).toBeUndefined();
  });

  it('counts the limit as hit from the threshold up, read or estimated', () => {
    const readings = [snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z', 96)];
    expect(sessions([], readings).windows[0]!.capped).toBe(true);
    expect(sessions([], readings, { limitThreshold: 100 }).windows[0]!.capped).toBeUndefined();
    // An estimate at the limit counts like a reading; one under the threshold does not.
    expect(sessions([rec('2026-10-01T09:00:00Z')], [], { k: 10 }).windows[0]).toMatchObject({ capped: true, peak: 100, peakEstimated: true });
    const under = sessions([rec('2026-10-01T09:00:00Z')], [], { k: 1 }).windows[0]!;
    expect(under.peak).toBeLessThan(95);
    expect(under.capped).toBeUndefined();
  });
});

describe('cap time', () => {
  const hit = (ts: string, extra: Partial<ApiEvent> = {}): ApiEvent => ({ key: ts, kind: 'limit', limitType: 'five_hour', ts, ...extra });
  const reset = '2026-10-02T12:50:00.000Z';
  const readings = [
    snap('2026-10-02T11:00:00Z', reset, 99),
    snap('2026-10-02T09:00:00Z', reset, 80),
    snap('2026-10-02T10:00:00Z', reset, 96),
  ];

  it('is the first reading at the limit threshold, with its value', () => {
    expect(fiveHourWindows({ ...base, records: [], snapshots: readings })[0]).toMatchObject({ cappedAt: '2026-10-02T10:00:00.000Z', capPercent: 96 });
  });

  it('is the first hit, at 100%, when it comes before any reading at the threshold', () => {
    const late = [snap('2026-10-02T11:00:00Z', reset, 96)];
    const window = fiveHourWindows({ ...base, hits: [hit('2026-10-02T10:00:00Z', { resetsAt: reset })], records: [], snapshots: late })[0];
    expect(window).toMatchObject({ cappedAt: '2026-10-02T10:00:00.000Z', capPercent: 100 });
  });

  it('keeps the reading when it came before the hit', () => {
    const window = fiveHourWindows({ ...base, hits: [hit('2026-10-02T11:30:00Z', { resetsAt: reset })], records: [], snapshots: readings })[0];
    expect(window).toMatchObject({ cappedAt: '2026-10-02T10:00:00.000Z', capPercent: 96 });
  });

  it('is set by a hit on an estimated window', () => {
    const input = { ...base, hits: [hit('2026-10-02T10:00:00Z')], records: [rec('2026-10-02T08:00:00Z')], snapshots: [] };
    expect(fiveHourWindows(input)[0]).toMatchObject({ cappedAt: '2026-10-02T10:00:00.000Z', capPercent: 100, source: 'estimated' });
  });

  it('is absent for a window that never reached the limit', () => {
    const window = fiveHourWindows({ ...base, records: [], snapshots: [snap('2026-10-02T09:00:00Z', reset, 80)] })[0]!;
    expect(window.cappedAt).toBeUndefined();
    expect(window.capPercent).toBeUndefined();
  });
});

describe('empty windows', () => {
  it('drops a message-less reading window under 5%, keeps it from 5%', () => {
    const window = (peak: number) => sessions([], [snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z', peak)]).windows;
    expect(window(2)).toHaveLength(0);
    expect(window(5)).toHaveLength(1);
    // A message makes a low-% window real.
    expect(sessions([rec('2026-10-02T08:00:00Z')], [snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z', 2)]).windows).toHaveLength(1);
  });

  it('drops a reading window with no usage and no messages, keeps one with usage', () => {
    // A reset time read at 0% with no transcript message inside is noise.
    expect(sessions([], [snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z', 0)]).windows).toHaveLength(0);
    // No 5-hour % at all and no message: also nothing happened.
    expect(sessions([], [snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z')]).windows).toHaveLength(0);
    // A reading with usage but no priced messages is claude.ai use: keep it.
    expect(sessions([], [snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z', 40)]).windows).toHaveLength(1);
    // A reading at 0% but with a message inside is real: keep it.
    expect(sessions([rec('2026-10-02T08:00:00Z')], [snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z', 0)]).windows).toHaveLength(1);
  });
});

describe('estimated windows', () => {
  it('opens a window at a message outside every window, for 5 hours', () => {
    const { windows } = sessions([
      rec('2026-10-02T01:00:00Z'),
      rec('2026-10-02T05:59:00Z'),
      rec('2026-10-02T06:30:00Z'),
    ]);
    expect(windows.map(w => [w.start, w.end, w.messages, w.source])).toEqual([
      ['2026-10-02T06:30:00.000Z', '2026-10-02T11:30:00.000Z', 1, 'estimated'],
      ['2026-10-02T01:00:00.000Z', '2026-10-02T06:00:00.000Z', 2, 'estimated'],
    ]);
    expect(windows[1]!.cost).toBeCloseTo(40);
  });

  it('ends where the next reading window starts, and messages inside a reading window join it', () => {
    const { windows } = sessions(
      [rec('2026-10-02T06:00:00Z'), rec('2026-10-02T08:00:00Z'), rec('2026-10-02T12:00:00Z')],
      [snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z', 50)],
    );
    expect(windows.map(w => [w.start, w.end, w.messages, w.source])).toEqual([
      ['2026-10-02T07:50:00.000Z', '2026-10-02T12:50:00.000Z', 2, 'reading'],
      ['2026-10-02T06:00:00.000Z', '2026-10-02T07:50:00.000Z', 1, 'estimated'],
    ]);
  });

  it('ends a reading window where the next one starts when an upgrade moved the reset', () => {
    // The reset moved from 19:20 to 21:20: the new window starts at 16:20, before the old one ends.
    const hit = (ts: string): ApiEvent => ({ key: ts, kind: 'limit', limitType: 'five_hour', resetsAt: '2026-10-02T19:20:00.000Z', ts });
    const { windows } = sessions(
      [rec('2026-10-02T15:00:00Z'), rec('2026-10-02T17:00:00Z')],
      [snap('2026-10-02T15:10:00Z', '2026-10-02T19:20:00.000Z', 40), snap('2026-10-02T17:10:00Z', '2026-10-02T21:20:00.000Z', 5)],
      { hits: [hit('2026-10-02T15:30:00Z'), hit('2026-10-02T17:20:00Z')], now: Date.parse('2026-10-02T17:30:00Z') },
    );
    expect(windows.map(w => [w.start, w.end, w.messages, w.inProgress])).toEqual([
      ['2026-10-02T16:20:00.000Z', '2026-10-02T21:20:00.000Z', 1, true],
      ['2026-10-02T14:20:00.000Z', '2026-10-02T16:20:00.000Z', 1, undefined],
    ]);
    expect(windows.map(w => w.limitHits)).toEqual([['2026-10-02T17:20:00Z'], ['2026-10-02T15:30:00Z']]);
  });

  it('estimates the peak from the 5-hour calibration, without one leaves it out', () => {
    expect(sessions([rec('2026-10-01T09:00:00Z')], [], { k: 2 }).windows[0]).toMatchObject({ peak: 40, peakEstimated: true });
    const [window] = sessions([rec('2026-10-01T09:00:00Z')]).windows;
    expect(window!.peak).toBeUndefined();
    expect(window!.peakEstimated).toBeUndefined();
  });

  it('puts the estimate on the plan the window ran on, as a reading is', () => {
    // `k` is a % of the current plan's limit (Max) per dollar; the first window ran on Pro, a fifth of it.
    const planHistory: PlanPeriod[] = [{ from: '2026-09-01T00:00:00.000Z', plan: 'pro', source: 'manual' }, { from: '2026-10-02T00:00:00.000Z', plan: 'max5', source: 'manual' }];
    const { windows } = sessions([rec('2026-10-01T09:00:00Z'), rec('2026-10-02T09:00:00Z')], [], { k: 0.5, planHistory });
    // $20 × 0.5 = 10% of Max, which is 50% of Pro.
    expect(windows.map(w => [w.start, w.peak])).toEqual([['2026-10-02T09:00:00.000Z', 10], ['2026-10-01T09:00:00.000Z', 50]]);
  });
});

describe('range and details', () => {
  it('keeps the windows overlapping the last 7 local days, newest first, and marks the one in progress', () => {
    const result = sessions([
      rec('2026-09-26T15:00:00Z'), // ends 20:00 UTC, before Sun 27 Sep 00:00 Paris (26 Sep 22:00 UTC)
      rec('2026-09-26T20:00:00Z'), // runs past the range start
      rec('2026-10-03T11:00:00Z'), // in progress
    ]);
    expect(result.days).toEqual(['2026-10-03', '2026-10-02', '2026-10-01', '2026-09-30', '2026-09-29', '2026-09-28', '2026-09-27']);
    expect(result.windows.map(w => [w.start, w.inProgress])).toEqual([
      ['2026-10-03T11:00:00.000Z', true],
      ['2026-09-26T20:00:00.000Z', undefined],
    ]);
  });

  it('adds tomorrow on top while the window in progress runs past midnight', () => {
    // 22:00 Paris; the window opened at 21:30 ends at 02:30 on Sun 4 Oct.
    const result = sessions([rec('2026-10-03T19:30:00Z')], [], { now: Date.parse('2026-10-03T20:00:00Z') });
    expect(result.days).toEqual(['2026-10-04', '2026-10-03', '2026-10-02', '2026-10-01', '2026-09-30', '2026-09-29', '2026-09-28', '2026-09-27']);
    expect(result.windows[0]!.inProgress).toBe(true);
  });

  it('lists projects by cost, each conversation under the directory it started in', () => {
    const { windows } = sessions([
      rec('2026-10-02T01:00:00Z', { cwd: 'S:\\Dev\\app' }),
      rec('2026-10-02T01:10:00Z', { cwd: 'S:\\Dev\\app\\src' }),
      rec('2026-10-02T01:20:00Z', { cwd: 'S:\\Dev\\tool', output: 500_000, sessionId: 's2' }),
    ]);
    expect(windows[0]!.projects).toEqual([
      { name: 'app', cost: 40, path: 's:\\Dev\\app' },
      { name: 'tool', cost: 10, path: 's:\\Dev\\tool' },
    ]);
  });

  it('summarizes the windows, medians leaving out the one in progress', () => {
    const { windows } = sessions(
      [
        rec('2026-09-30T08:00:00Z'), // $20, estimated
        rec('2026-10-01T08:00:00Z', { output: 3_000_000 }), // $60, inside the reading window below
        rec('2026-10-03T11:00:00Z', { output: 10_000_000 }), // in progress
      ],
      [
        snap('2026-10-01T09:00:00Z', '2026-10-01T12:00:00.000Z', 97),
        snap('2026-10-02T09:00:00Z', '2026-10-02T12:00:00.000Z', 41), // claude.ai only
        snap('2026-10-03T11:30:00Z', '2026-10-03T15:00:00.000Z', 99), // in progress
      ],
    );
    // Windows: 30 Sep estimated, 1 Oct reading (97%), 2 Oct reading (41%, no message), 3 Oct reading in progress (99%).
    expect(sessionStats(windows)).toEqual({ blocked: 0, capped: 2, count: 4, medianCost: 40, medianPeak: 69 });
  });

  it('has no medians without windows', () => {
    expect(sessionStats(sessions([]).windows)).toEqual({ blocked: 0, capped: 0, count: 0, medianCost: undefined, medianPeak: undefined });
  });
});

describe('finishedSessions', () => {
  const input = { limitThreshold: 95, now: Date.parse('2026-10-03T12:00:00Z') };

  it('cuts sessions where the readings put the windows, not where messages suggest', () => {
    // A reading says the window ran 12:00–17:00: the 11:00 message belongs to an earlier window.
    const records = [rec('2026-10-02T11:00:00Z'), rec('2026-10-02T13:00:00Z')];
    const snapshots = [snap('2026-10-02T14:00:00Z', '2026-10-02T17:00:00.000Z', 20)];
    const windows = fiveHourWindows({ ...input, records, snapshots });
    // $20 each; guessing from messages alone would give one $40 session.
    expect(finishedSessions(windows, 0).map(w => w.cost)).toEqual([20, 20]);
  });

  it('leaves out windows in progress, without messages, or before `from`', () => {
    const records = [rec('2026-10-01T08:00:00Z'), rec('2026-10-03T10:00:00Z')];
    const snapshots = [snap('2026-10-02T12:00:00Z', '2026-10-02T15:00:00.000Z', 5)];
    const windows = fiveHourWindows({ ...input, records, snapshots });
    expect(finishedSessions(windows, Date.parse('2026-10-02T00:00:00Z'))).toEqual([]);
    expect(finishedSessions(windows, 0).map(w => w.cost)).toEqual([20]);
  });
});

describe('sessionTailCosts', () => {
  const input = { limitThreshold: 95, now: Date.parse('2026-10-03T12:00:00Z') };
  const hours = (n: number) => n * 3_600_000;

  it('is what each session spent from the same elapsed time to its end', () => {
    // Window 12:00–17:00 on 2 Oct: $20 at 13:00, $20 at 16:00. After 2 hours (from 14:00) only the 16:00 message is left.
    const records = [rec('2026-10-02T13:00:00Z'), rec('2026-10-02T16:00:00Z')];
    const snapshots = [snap('2026-10-02T14:00:00Z', '2026-10-02T17:00:00.000Z', 20)];
    const windows = finishedSessions(fiveHourWindows({ ...input, records, snapshots }), 0);
    expect(sessionTailCosts(windows, hours(2), createCostIndex(records))).toEqual([20]);
    expect(sessionTailCosts(windows, hours(0), createCostIndex(records))).toEqual([40]);
    expect(sessionTailCosts(windows, hours(4.5), createCostIndex(records))).toEqual([0]);
  });

  it('counts nothing from a session cut short before that elapsed time', () => {
    // An upgrade moved the reset: the first window ends at 14:00 instead of 17:00.
    const records = [rec('2026-10-02T13:00:00Z'), rec('2026-10-02T18:00:00Z')];
    const snapshots = [
      snap('2026-10-02T12:30:00Z', '2026-10-02T17:00:00.000Z', 20),
      snap('2026-10-02T14:30:00Z', '2026-10-02T19:00:00.000Z', 20),
    ];
    const windows = finishedSessions(fiveHourWindows({ ...input, records, snapshots }), 0);
    // Newest first: from 3 hours in, the second window still spends $20 at 18:00, the first ended at 14:00.
    expect(windows.map(w => w.end)).toEqual(['2026-10-02T19:00:00.000Z', '2026-10-02T14:00:00.000Z']);
    expect(sessionTailCosts(windows, hours(3), createCostIndex(records))).toEqual([20, 0]);
  });

  it('is empty without sessions', () => {
    expect(sessionTailCosts([], hours(1), () => 1)).toEqual([]);
  });
});

describe('shifts', () => {
  const shiftsOf = (records: UsageRecord[], snapshots: Snapshot[] = []) => {
    const index = createRecordIndex(records);
    return withShifts(fiveHourSpans({ index, limitThreshold: 95, now: base.now, records, snapshots }), index).map(w => w.shifts);
  };

  it('is the share of the cost saved by moving each family to each other', () => {
    const [shifts] = shiftsOf([
      rec('2026-10-02T09:00:00Z'),
      rec('2026-10-02T09:30:00Z', { model: 'claude-sonnet-5-5' }),
    ]);
    // $20 of Opus would cost $10 on Sonnet, $40 on Fable and $0.5 on Haiku; the $10 Sonnet message costs $20 on Opus.
    expect(shifts!['opus>sonnet']).toBeCloseTo(10 / 30);
    expect(shifts!['opus>fable']).toBeCloseTo(-20 / 30);
    expect(shifts!['opus>haiku']).toBeCloseTo(19.5 / 30);
    expect(shifts!['sonnet>opus']).toBeCloseTo(-10 / 30);
    expect(shifts!['sonnet>haiku']).toBeCloseTo(9.5 / 30);
  });

  it('holds only the pairs whose source ran in the window', () => {
    const [shifts] = shiftsOf([rec('2026-10-02T09:00:00Z', { model: 'claude-sonnet-5-5' })]);
    expect(Object.keys(shifts!).toSorted()).toEqual(['sonnet>fable', 'sonnet>haiku', 'sonnet>opus']);
  });

  it('is empty for a window without cost', () => {
    expect(shiftsOf([], [snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z', 30)])[0]).toEqual({});
  });
});

describe('observed limit hits', () => {
  const hit = (ts: string, extra: Partial<ApiEvent> = {}): ApiEvent => ({ key: ts, kind: 'limit', limitType: 'five_hour', ts, ...extra });
  const readingWindow = [snap('2026-10-02T09:00:00Z', '2026-10-02T12:50:00.000Z', 80)];

  it('puts a hit in the window its reset time ends', () => {
    const { windows } = sessions([rec('2026-10-02T09:00:00Z')], readingWindow, { hits: [hit('2026-10-02T12:20:00Z', { resetsAt: '2026-10-02T12:50:00.000Z' })] });
    expect(windows[0]).toMatchObject({ limitHits: ['2026-10-02T12:20:00Z'] });
    expect(sessionStats(windows).blocked).toBe(1);
  });

  it('counts a blocked window as reaching the limit: its peak reads 100%, measured', () => {
    const blocked = (snapshots: Snapshot[], extra: Partial<SessionsInput> = {}) =>
      sessions([rec('2026-10-02T09:00:00Z')], snapshots, { hits: [hit('2026-10-02T12:20:00Z', { resetsAt: '2026-10-02T12:50:00.000Z' })], ...extra }).windows;
    // A reading under the threshold, a window estimated without a calibration, and one estimated low.
    for (const windows of [blocked(readingWindow), blocked([]), blocked([], { k: 1 })]) {
      expect(windows[0]).toMatchObject({ capped: true, peak: 100 });
      expect(windows[0]!.peakEstimated).toBeUndefined();
      expect(sessionStats(windows).capped).toBe(1);
    }
    // The median peak, of reading windows, counts it at 100% too.
    expect(sessionStats(blocked(readingWindow)).medianPeak).toBe(100);
  });

  it('puts a hit in the window holding its time when no window ends at its reset time', () => {
    const { windows } = sessions([rec('2026-10-02T08:00:00Z')], [], { hits: [hit('2026-10-02T10:00:00Z', { resetsAt: '2026-10-02T13:10:00.000Z' })] });
    expect(windows[0]).toMatchObject({ limitHits: ['2026-10-02T10:00:00Z'], source: 'estimated' });
  });

  it('ignores a hit that falls in no window, and leaves other windows unmarked', () => {
    const { windows } = sessions([rec('2026-10-02T09:00:00Z')], readingWindow, { hits: [hit('2026-09-29T10:00:00Z')] });
    expect(windows[0]!.limitHits).toBeUndefined();
    expect(sessionStats(windows).blocked).toBe(0);
  });
});

describe('over a range', () => {
  const range = { from: Date.parse('2026-09-13T22:00:00Z'), to: Date.parse('2026-09-16T22:00:00Z') };

  it('lists the local days of the range, newest first, and the windows overlapping it', () => {
    const { days, windows } = sessions([
      rec('2026-09-12T10:00:00Z'), // before the range
      rec('2026-09-14T10:00:00Z'),
      rec('2026-09-15T20:00:00Z'),
      rec('2026-09-17T10:00:00Z'), // after it
    ], [], { range });
    expect(days).toEqual(['2026-09-16', '2026-09-15', '2026-09-14']);
    expect(windows.map(w => w.start)).toEqual(['2026-09-15T20:00:00.000Z', '2026-09-14T10:00:00.000Z']);
    expect(windows).toHaveLength(2);
  });

  it('keeps a window that begins before the range and ends in it', () => {
    const { windows } = sessions([rec('2026-09-13T20:00:00Z')], [], { range });
    expect(windows.map(w => w.start)).toEqual(['2026-09-13T20:00:00.000Z']);
  });

  it('stops the days at today for a range running into the future', () => {
    const { days } = sessions([], [], { range: { from: Date.parse('2026-10-01T22:00:00Z'), to: Date.parse('2026-10-09T22:00:00Z') } });
    expect(days).toEqual(['2026-10-03', '2026-10-02']);
  });

  it('matches the default window when given the last 7 local days', () => {
    const records = [rec('2026-09-26T10:00:00Z'), rec('2026-09-28T10:00:00Z'), rec('2026-10-02T21:00:00Z')];
    const week = { from: Date.parse('2026-09-26T22:00:00Z'), to: Date.parse('2026-10-03T22:00:00Z') };
    expect(sessions(records, [], { range: week })).toEqual(sessions(records));
  });

  it('is empty before the first message', () => {
    const { days, windows } = sessions([rec('2026-09-28T10:00:00Z')], [], { range: { from: Date.parse('2026-01-01T00:00:00Z'), to: Date.parse('2026-01-03T00:00:00Z') } });
    expect(days).toHaveLength(3);
    expect(windows).toEqual([]);
  });
});

describe('spans and details', () => {
  const records = [
    rec('2026-10-02T08:00:00Z', { cwd: '/home/me/a' }),
    rec('2026-10-02T09:30:00Z', { cwd: '/home/me/b', sessionId: 's2' }),
    // Exactly on the end of the first window, so the first message of the next one.
    rec('2026-10-02T13:00:00Z', { cwd: '/home/me/a' }),
    rec('2026-10-02T14:00:00Z', { cwd: '/home/me/a', model: 'claude-sonnet-5-5' }),
  ];
  const input = { limitThreshold: 95, now: Date.parse('2026-10-03T12:00:00Z'), records, snapshots: [] };

  it('puts the message on the end of a window in the next one', () => {
    const spans = fiveHourSpans(input);
    expect(spans.map(w => [w.start, w.messages])).toEqual([['2026-10-02T13:00:00.000Z', 2], ['2026-10-02T08:00:00.000Z', 2]]);
  });

  it('holds the totals without the projects and the shifts', () => {
    const [span] = fiveHourSpans(input);
    expect(span).not.toHaveProperty('projects');
    expect(span).not.toHaveProperty('shifts');
    expect(span).toMatchObject({ cost: 30, messages: 2 });
  });

  it('adds the projects by cost of the windows given, as the whole build does', () => {
    const index = createRecordIndex(records);
    const spans = fiveHourSpans({ ...input, index });
    expect(withProjects(spans, index)).toEqual(fiveHourWindows(input));
    expect(withProjects(spans, index)[1]!.projects.map(p => [p.name, p.cost])).toEqual([['a', 20], ['b', 20]]);
    expect(withProjects(spans, index)[0]!.projects.map(p => [p.name, p.cost])).toEqual([['a', 30]]);
  });

  it('builds the same sessions from spans and an index built beforehand', () => {
    const index = createRecordIndex(records);
    const given = buildSessions({ ...input, index, spans: fiveHourSpans({ ...input, index }), timeZone: 'Europe/Paris' });
    expect(given).toEqual(buildSessions({ ...input, timeZone: 'Europe/Paris' }));
  });
});

describe('restartPoint', () => {
  const HOUR = 3_600_000;
  const GAP = 5 * HOUR + RESET_MATCH_MS;

  it('is the last message at or before the time that comes 5 h and the margin after the previous one', () => {
    const times = [0, HOUR, HOUR + GAP, HOUR + GAP + HOUR, 2 * HOUR + 2 * GAP];
    expect(restartPoint(times, 3 * HOUR + GAP, [])).toBe(HOUR + GAP);
    expect(restartPoint(times, HOUR + GAP, [])).toBe(HOUR + GAP);
    expect(restartPoint(times, HOUR + GAP - 1, [])).toBe(-Infinity);
    expect(restartPoint(times, Infinity, [])).toBe(2 * HOUR + 2 * GAP);
  });

  it('asks for everything without a time, and finds nothing in a gap short of 5 h and the margin', () => {
    expect(restartPoint([0, GAP + 1], -Infinity, [])).toBe(-Infinity);
    expect(restartPoint([0, GAP - 1, 2 * GAP - 2], Infinity, [])).toBe(-Infinity);
    expect(restartPoint([], 0, [])).toBe(-Infinity);
  });

  it('skips a message held by a reading window or just after one ended, and takes an earlier one', () => {
    const times = [0, GAP, 2 * GAP + 1];
    const point = (windows: { end: number; start: number }[]) => restartPoint(times, 3 * GAP, windows);
    expect(point([])).toBe(2 * GAP + 1);
    expect(point([{ end: 2 * GAP + 1 + HOUR, start: 2 * GAP + 1 - HOUR }])).toBe(GAP);
    expect(point([{ end: 2 * GAP + 1, start: 2 * GAP + 1 - 5 * HOUR }])).toBe(GAP);
    expect(point([{ end: 2 * GAP + 1 - RESET_MATCH_MS, start: 2 * GAP + 1 - 5 * HOUR }])).toBe(2 * GAP + 1);
    // Starting after it, a window holds nothing of the older messages.
    expect(point([{ end: 2 * GAP + 1 + 5 * HOUR, start: 2 * GAP + 2 }])).toBe(2 * GAP + 1);
  });

  it('skips a message that a hit at or after it with a reset time at or before it could belong to a window before', () => {
    const times = [0, GAP, 2 * GAP + 1];
    const hit = (at: number, resetsAt?: number): ApiEvent => ({ key: String(at), kind: 'limit', ts: new Date(at).toISOString(), ...resetsAt !== undefined && { resetsAt: new Date(resetsAt).toISOString() } });
    expect(restartPoint(times, 3 * GAP, [], [hit(2 * GAP + 1, 2 * GAP + 1)])).toBe(GAP);
    expect(restartPoint(times, 3 * GAP, [], [hit(2 * GAP + 5000, GAP)])).toBe(-Infinity);
    expect(restartPoint(times, 3 * GAP, [], [hit(2 * GAP + 5000, 2 * GAP + 2)])).toBe(2 * GAP + 1);
    expect(restartPoint(times, 3 * GAP, [], [hit(2 * GAP + 5000)])).toBe(2 * GAP + 1);
    expect(restartPoint(times, 3 * GAP, [], [hit(2 * GAP, GAP)])).toBe(2 * GAP + 1);
  });

  it('never starts at an invalid time or after one', () => {
    expect(restartPoint([0, Number.NaN, 3 * GAP], Infinity, [])).toBe(-Infinity);
    expect(restartPoint([0, 3 * GAP, Number.NaN], Infinity, [])).toBe(3 * GAP);
  });
});

describe('fiveHourSpans from a time', () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const START = Date.parse('2026-09-01T00:00:00Z');
  const NOW = START + 40 * 24 * HOUR;
  const iso = (ms: number) => new Date(ms).toISOString();

  /** A small seeded generator, so a failure repeats. */
  function random(seed: number) {
    let state = seed;
    return () => {
      state = (state + 0x6D2B79F5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function scenario(seed: number) {
    const next = random(seed);
    const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]!;
    const records: UsageRecord[] = [];
    for (let t = START + Math.floor(next() * 5 * HOUR); t < NOW - 2 * HOUR && records.length < 1500;) {
      records.push(rec(iso(t), { output: Math.floor(next() * 400_000) + 1, sessionId: `s${records.length % 7}` }));
      // Gaps of exactly 5 h and of the restart's margin on both sides are the edges that matter.
      t += pick([MINUTE, 3 * MINUTE, 20 * MINUTE, 2 * HOUR, 5 * HOUR - 1, 5 * HOUR, 5 * HOUR + 59_999, 5 * HOUR + RESET_MATCH_MS, 5 * HOUR + RESET_MATCH_MS + 1, 7 * HOUR, 26 * HOUR]) + Math.floor(next() * MINUTE);
    }
    const times = records.map(r => Date.parse(r.ts));
    const snapshots: Snapshot[] = [];
    for (let i = 0; i < 25; i++) {
      const anchor = pick(times);
      // Reset times round to the minute; some land in the next window (an upgrade moves the reset).
      const resetsAt = Math.round((anchor + Math.floor(next() * 5 * HOUR)) / MINUTE) * MINUTE;
      const ts = Math.max(START, resetsAt - Math.floor(next() * 5 * HOUR));
      snapshots.push(snap(iso(ts), iso(resetsAt), Math.floor(next() * 101)));
    }
    const ends = snapshots.map(s => Date.parse(s.fiveHourResetsAt!));
    const hits: ApiEvent[] = [];
    for (let i = 0; i < 12; i++) {
      const at = pick(times) + Math.floor(next() * 4 * HOUR);
      const resetsAt = pick([undefined, pick(ends) + Math.floor(next() * 90_000) - 45_000, at + 2 * HOUR, pick(times)]);
      hits.push({ key: `h${i}`, kind: 'limit', limitType: 'five_hour', ts: iso(at), ...resetsAt !== undefined && { resetsAt: iso(resetsAt) } });
    }
    const planHistory: PlanPeriod[] = [{ from: iso(START), plan: 'max5', source: 'manual' }, { from: iso(START + 20 * 24 * HOUR), plan: 'max20', source: 'manual' }];
    return { hits, index: createRecordIndex(records), k: next() < 0.8 ? 2 : undefined, limitThreshold: 95, now: NOW - Math.floor(next() * 3 * HOUR), planHistory, records, snapshots, times };
  }

  it('gives the full build\'s newest windows, all those starting at or after the time included', () => {
    let shorter = 0;
    let checked = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const { times, ...input } = scenario(seed);
      const full = fiveHourSpans(input);
      const froms = [-Infinity, Infinity, input.now, START - HOUR, ...Array.from({ length: 16 }, (_, i) => times[Math.floor((i * 7919 + seed * 31) % times.length)]! + (i % 3) * 7 * HOUR - 3 * HOUR)];
      for (const from of froms) {
        const spans = fiveHourSpans({ ...input, from });
        expect(spans, `seed ${seed}, from ${from}`).toEqual(full.slice(0, spans.length));
        expect(spans.length, `seed ${seed}, from ${from}`).toBeGreaterThanOrEqual(full.filter(w => Date.parse(w.start) >= from).length);
        if (spans.length < full.length)
          shorter++;
        checked++;
      }
      expect(fiveHourSpans({ ...input, from: -Infinity })).toEqual(full);
    }
    // Most asks leave the oldest windows out, or the test checks nothing.
    expect(shorter).toBeGreaterThan(checked / 3);
  });
});

describe('sessionStats', () => {
  const window = (extra: Partial<FiveHourSpan> = {}): FiveHourSpan => ({ cost: 10, end: '2026-10-01T05:00:00.000Z', messages: 1, peak: 40, source: 'reading', start: '2026-10-01T00:00:00.000Z', ...extra });

  it('counts the windows and takes the medians of the finished ones', () => {
    const stats = sessionStats([window({ cost: 10, peak: 20 }), window({ cost: 30, peak: 60 }), window({ cost: 999, inProgress: true, peak: 99 }), window({ capped: true, cost: 50, limitHits: ['2026-10-01T03:00:00.000Z'], peak: 100 })]);
    expect(stats).toEqual({ blocked: 1, capped: 1, count: 4, medianCost: 30, medianPeak: 60 });
  });

  it('leaves the medians out for windows that give none: estimated, or without messages', () => {
    const stats = sessionStats([window({ messages: 0, peak: undefined }), window({ peakEstimated: true, source: 'estimated' })]);
    expect(stats).toMatchObject({ count: 2, medianCost: 10, medianPeak: undefined });
  });

  it('is empty for no window', () => {
    expect(sessionStats([])).toEqual({ blocked: 0, capped: 0, count: 0, medianCost: undefined, medianPeak: undefined });
  });
});
