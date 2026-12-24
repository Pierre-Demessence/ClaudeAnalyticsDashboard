import { describe, expect, it } from 'vitest';

import type { FiveHourWindow } from './sessions.ts';
import type { ApiEvent, Snapshot, UsageRecord } from './types.ts';
import type { WeekHistoryInput } from './weekHistory.ts';

import { DAY_MS, WEEK_MS } from './calibration.ts';
import { createRecordIndex } from './recordIndex.ts';
import { buildWeekHistory } from './weekHistory.ts';

/** Thursday 1 Oct 2026, 07:00 UTC: the start of the running window. */
const START = Date.parse('2026-10-01T07:00:00Z');
/** Saturday 3 Oct 2026: day 3 of the running window. */
const NOW = Date.parse('2026-10-03T12:00:00Z');
/** Start of the window `i` weeks before the running one. */
const weekStart = (i: number) => START - i * WEEK_MS;
const iso = (ms: number) => new Date(ms).toISOString();

/** $20 of Opus 5.5 output by default. */
function rec(ms: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: `${ms}${JSON.stringify(extra)}`, model: 'claude-opus-5-5', output: 1_000_000, project: 'S--Dev-app', sessionId: 's1', ts: iso(ms), ...extra };
}

/** A reading in the window `i` weeks before the running one. */
function snap(i: number, weekly = 40): Snapshot {
  return { source: 'endpoint', ts: iso(weekStart(i) + 2 * DAY_MS), weekly, weeklyResetsAt: iso(weekStart(i) + WEEK_MS) };
}

function session(startMs: number, extra: Partial<FiveHourWindow> = {}): FiveHourWindow {
  return { cost: 0, end: iso(startMs + 5 * 3_600_000), messages: 1, projects: [], source: 'reading', start: iso(startMs), ...extra };
}

const base: WeekHistoryInput = {
  now: NOW,
  plan: 'max5',
  planHistory: [],
  records: [],
  shares: [],
  snapshots: [],
  weekLimitThreshold: 98,
  sessionWindowsFrom: () => [],
  weekStartOf: ms => START + Math.floor((ms - START) / WEEK_MS) * WEEK_MS,
};
const weeks = (extra: Partial<WeekHistoryInput> = {}) => buildWeekHistory({ ...base, ...extra });

describe('windows', () => {
  it('has a row for each window with a reading or a message, newest first', () => {
    const { weeks: rows } = weeks({ records: [rec(weekStart(2) + DAY_MS)], snapshots: [snap(1)] });
    expect(rows.map(w => w.start)).toEqual([iso(weekStart(1)), iso(weekStart(2))]);
    expect(rows[0]).toMatchObject({ cost: 0, end: iso(weekStart(0)), messages: 0 });
    expect(rows[1]).toMatchObject({ cost: 20, messages: 1 });
  });

  it('adds the window in progress from the current week, even without messages', () => {
    const { weeks: rows } = weeks({ current: { resetsAt: iso(START + WEEK_MS), weekly: 0 } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ end: iso(START + WEEK_MS), inProgress: true, start: iso(START) });
  });

  it('keeps the last 12', () => {
    const snapshots = Array.from({ length: 15 }, (_, i) => snap(i + 1));
    const { weeks: rows } = weeks({ snapshots });
    expect(rows).toHaveLength(12);
    expect(rows.at(-1)!.start).toBe(iso(weekStart(12)));
  });

  it('is empty without data', () => {
    expect(weeks()).toEqual({ stats: { blocked: 0, hit: 0 }, weeks: [] });
  });
});

describe('overlapping windows', () => {
  // A reset moved by readings leaves a time in the overlap of two windows to the one the start function names.
  const first = START;
  const second = START + 3 * DAY_MS;
  const weekStartOf = (ms: number) => (ms < START + 5 * DAY_MS ? first : second);

  it('counts a message only in the window its time belongs to', () => {
    const { weeks: rows } = weeks({ records: [rec(START + 4 * DAY_MS), rec(START + 6 * DAY_MS)], weekStartOf });
    expect(rows.map(w => [w.start, w.messages])).toEqual([[iso(second), 1], [iso(first), 1]]);
  });

  it('counts the same from a start list and an index given by the caller', () => {
    const records = [rec(START + 4 * DAY_MS), rec(START + 6 * DAY_MS)];
    const index = createRecordIndex(records);
    expect(weeks({ index, records, recordWeekStarts: new Set([first, second]), weekStartOf })).toEqual(weeks({ records, weekStartOf }));
  });

  it('keeps the messages of a window a clock change made 2 hours longer than 7 days', () => {
    const long = START + WEEK_MS + 3_600_000;
    const { weeks: rows } = weeks({ records: [rec(long)], weekStartOf: () => START });
    expect(rows[0]).toMatchObject({ messages: 1, start: iso(START) });
  });
});

describe('days', () => {
  it('splits the cost in 24 h blocks from the window start', () => {
    const { weeks: rows } = weeks({
      records: [rec(START + 3_600_000), rec(START + DAY_MS - 1), rec(START + DAY_MS + 1)],
      snapshots: [snap(0)],
    });
    expect(rows[0]!.days.slice(0, 3)).toEqual([40, 20, 0]);
    expect(rows[0]!.cost).toBe(60);
  });

  it('leaves the blocks that start after now empty', () => {
    const { weeks: rows } = weeks({ records: [rec(START)], snapshots: [snap(0)] });
    // Now is 2 days 5 h in: blocks 0–2 have started.
    expect(rows[0]!.days).toEqual([20, 0, 0, null, null, null, null]);
  });

  it('fills a completed window completely', () => {
    const { weeks: rows } = weeks({ records: [rec(weekStart(1) + 6 * DAY_MS)] });
    expect(rows[0]!.days).toEqual([0, 0, 0, 0, 0, 0, 20]);
  });
});

describe('final percent', () => {
  const share = (i: number, percent: number, extra = {}) => ({ estimated: false, percent, plan: 'max5' as const, resetsAt: iso(weekStart(i) + WEEK_MS), ...extra });

  it('takes a completed window\'s final reading, converted to the current plan', () => {
    const { weeks: rows } = weeks({ plan: 'max20', shares: [share(1, 80)], snapshots: [snap(1)] });
    // Ultra is twice Max.
    expect(rows[0]).toMatchObject({ percent: 40, source: 'reading' });
    expect(rows[0]!.percentEstimated).toBeUndefined();
  });

  it('keeps the % on the plan the week was read on, for the Weeks tab to show', () => {
    // A Pro week at its limit is 20% of Max; the window in progress is read on the current plan.
    const { weeks: rows } = weeks({ current: { resetsAt: iso(START + WEEK_MS), weekly: 38 }, shares: [share(1, 100, { plan: 'pro' })], snapshots: [snap(1, 100)] });
    expect(rows[1]).toMatchObject({ percent: 20, plan: 'pro', planPercent: 100 });
    expect(rows[0]).toMatchObject({ percent: 38, plan: 'max5', planPercent: 38 });
  });

  it('marks a reading extended from before the reset as estimated', () => {
    const { weeks: rows } = weeks({ shares: [share(1, 90, { estimated: true })], snapshots: [snap(1)] });
    expect(rows[0]).toMatchObject({ percent: 90, percentEstimated: true, source: 'reading' });
  });

  it('estimates a completed window without a reading from the calibration, capped at 100', () => {
    const records = [rec(weekStart(1) + DAY_MS), rec(weekStart(2) + DAY_MS)];
    const { weeks: rows } = weeks({ calibrationK: 3, records });
    expect(rows.map(w => w.percent)).toEqual([60, 60]);
    expect(rows[0]).toMatchObject({ percentEstimated: true, source: 'estimated' });
    expect(weeks({ calibrationK: 10, records }).weeks[0]!.percent).toBe(100);
  });

  it('counts a usage offer in the % and the pressure point of an estimated window, not in its cost', () => {
    // $20 a day for 5 days, the first 2 at 2×: 4 × $20 of limit dollars.
    const records = [0, 1, 2, 3, 4].map(day => rec(weekStart(1) + day * DAY_MS));
    const offers = [{ from: weekStart(1), multiplier: 2, to: weekStart(1) + 2 * DAY_MS }];
    const [row] = weeks({ calibrationK: 1.2, offers, records }).weeks;
    expect(row).toMatchObject({ cost: 100, percent: 96, planPercent: 96, pressureAt: iso(weekStart(1) + 4 * DAY_MS), pressurePercent: 96 });
    expect(weeks({ calibrationK: 1.2, offers: [], records }).weeks[0]).toMatchObject({ cost: 100, percent: 100, pressureAt: iso(weekStart(1) + 3 * DAY_MS) });
  });

  it('marks an estimated window that started before the oldest transcript with where the transcripts start', () => {
    // The transcripts start on day 3 of the window 2 weeks back; the window after it is seen whole.
    const first = weekStart(2) + 3 * DAY_MS;
    const records = [rec(first), rec(weekStart(1) + DAY_MS)];
    const { weeks: rows } = weeks({ calibrationK: 1, records });
    expect(rows.find(w => w.start === iso(weekStart(2)))!.transcriptsFrom).toBe(iso(first));
    expect(rows.find(w => w.start === iso(weekStart(1)))!.transcriptsFrom).toBeUndefined();
    // A reading sees the whole window, whatever the transcripts kept.
    const share = { estimated: false, percent: 40, plan: 'max5' as const, resetsAt: iso(weekStart(1)) };
    expect(weeks({ calibrationK: 1, records, shares: [share], snapshots: [snap(2)] }).weeks.find(w => w.start === iso(weekStart(2)))!.transcriptsFrom).toBeUndefined();
  });

  it('has no percent without a reading or a calibration', () => {
    const { weeks: rows } = weeks({ records: [rec(weekStart(1) + DAY_MS)] });
    expect(rows[0]!.percent).toBeUndefined();
    expect(rows[0]!.cost).toBe(20);
  });

  it('shows the running window\'s estimate when there is one, else its reading', () => {
    const current = { resetsAt: iso(START + WEEK_MS), weekly: 38 };
    expect(weeks({ current: { ...current, estimatedNow: 44 } }).weeks[0]).toMatchObject({ percent: 44, percentEstimated: true, source: 'reading' });
    const reading = weeks({ current }).weeks[0]!;
    expect(reading.percent).toBe(38);
    expect(reading.percentEstimated).toBeUndefined();
  });

  it('marks a running window without a reading as estimated', () => {
    const { weeks: rows } = weeks({ current: { estimatedNow: 12, resetsAt: iso(START + WEEK_MS), weekly: 0, withoutReading: true } });
    expect(rows[0]).toMatchObject({ percent: 12, percentEstimated: true, source: 'estimated' });
  });
});

describe('pressure point', () => {
  const share = (percent: number, plan: 'max5' | 'pro' = 'max5') => ({ estimated: false, percent, plan, resetsAt: iso(weekStart(1) + WEEK_MS) });
  const reading = (weekly: number, day: number) => ({ ...snap(1, weekly), ts: iso(weekStart(1) + day * DAY_MS) });

  it('is the first reading of the window at 90%, whatever the later ones say', () => {
    const snapshots = [reading(95, 4), reading(70, 1), reading(91, 3), reading(100, 5)];
    expect(weeks({ shares: [share(100)], snapshots }).weeks[0]).toMatchObject({ pressureAt: iso(weekStart(1) + 3 * DAY_MS), pressurePercent: 91 });
  });

  it('converts the reading from the plan of the window to the current plan', () => {
    // The window was read on Pro, where 92% crossed the point; it is 18.4% of Max.
    const snapshots = [reading(92, 3)];
    expect(weeks({ plan: 'max5', shares: [share(92, 'pro')], snapshots }).weeks[0]).toMatchObject({ pressurePercent: 92 / 5 });
  });

  it('reads the reading on its own plan when a plan change in the window did not restart the usage', () => {
    // A downgrade from Max to Pro on day 4 shows as no drop: 92% of Max on day 3 is 460% of Pro.
    const planHistory = [{ from: iso(weekStart(5)), plan: 'max5' as const, source: 'manual' as const }, { from: iso(weekStart(1) + 4 * DAY_MS), plan: 'pro' as const, source: 'manual' as const }];
    const snapshots = [reading(92, 3), reading(100, 5)];
    expect(weeks({ plan: 'pro', planHistory, shares: [share(100, 'pro')], snapshots }).weeks[0]).toMatchObject({ pressureAt: iso(weekStart(1) + 3 * DAY_MS), pressurePercent: 460 });
  });

  it('is absent for a window that never reached it', () => {
    const row = weeks({ shares: [share(89)], snapshots: [reading(89, 3)] }).weeks[0]!;
    expect(row.pressureAt).toBeUndefined();
    expect(row.pressurePercent).toBeUndefined();
  });

  it('is the message where k × cost so far reaches 90% for a week estimated from transcripts', () => {
    // $20 per message at 2.4 %/$ is 48% each: the second one crosses.
    const records = [rec(weekStart(1) + 3 * DAY_MS), rec(weekStart(1) + DAY_MS), rec(weekStart(1) + 5 * DAY_MS)];
    const row = weeks({ calibrationK: 2.4, records }).weeks[0]!;
    expect(row).toMatchObject({ pressureAt: iso(weekStart(1) + 3 * DAY_MS), source: 'estimated' });
    expect(row.pressurePercent).toBeCloseTo(96);
  });

  it('is absent for an estimated week that stays under it', () => {
    expect(weeks({ calibrationK: 2.4, records: [rec(weekStart(1) + DAY_MS)] }).weeks[0]!.pressureAt).toBeUndefined();
  });

  it('reads an estimated week on its own plan: its limit and its 90%', () => {
    // 0.5 % of Max per dollar is 2.5 % of Pro: the $20 messages of a Pro week are 50% of Pro each.
    const planHistory = [{ from: iso(weekStart(5)), plan: 'pro' as const, source: 'manual' as const }, { from: iso(START), plan: 'max5' as const, source: 'manual' as const }];
    const records = [rec(weekStart(1) + DAY_MS), rec(weekStart(1) + 2 * DAY_MS), rec(weekStart(1) + 3 * DAY_MS)];
    const row = weeks({ calibrationK: 0.5, planHistory, records }).weeks.find(w => w.start === iso(weekStart(1)))!;
    // The second message crosses 90% of Pro; the third would pass the Pro limit, where usage stops.
    expect(row).toMatchObject({ percent: 20, plan: 'pro', planPercent: 100, pressureAt: iso(weekStart(1) + 2 * DAY_MS), pressurePercent: 20, source: 'estimated' });
  });
});

describe('hitAt', () => {
  const share = (percent: number) => ({ estimated: false, percent, plan: 'max5' as const, resetsAt: iso(weekStart(1) + WEEK_MS) });
  const reading = (ms: number, weekly: number): Snapshot => ({ source: 'endpoint', ts: iso(ms), weekly, weeklyResetsAt: iso(weekStart(1) + WEEK_MS) });
  const limit = (ms: number): ApiEvent => ({ key: String(ms), kind: 'limit', limitType: 'seven_day', ts: iso(ms) });
  const at = (days: number) => weekStart(1) + days * DAY_MS;

  it('is the first reading at 100% of the plan', () => {
    const row = weeks({ shares: [share(100)], snapshots: [reading(at(2), 90), reading(at(4), 100), reading(at(5), 100)] }).weeks[0]!;
    expect(row.hitAt).toBe(iso(at(4)));
  });

  it('is the weekly limit event when it came before the reading', () => {
    const row = weeks({ hits: [limit(at(3))], shares: [share(100)], snapshots: [reading(at(4), 100)] }).weeks[0]!;
    expect(row.hitAt).toBe(iso(at(3)));
    expect(weeks({ hits: [limit(at(5))], shares: [share(100)], snapshots: [reading(at(4), 100)] }).weeks[0]!.hitAt).toBe(iso(at(4)));
  });

  it('is the event alone for a week estimated from transcripts, and absent for one only estimated to reach the limit', () => {
    const estimated = { ...share(100), estimated: true };
    expect(weeks({ hits: [limit(at(3))], shares: [estimated], snapshots: [reading(at(2), 90)] }).weeks[0]!.hitAt).toBe(iso(at(3)));
    expect(weeks({ shares: [estimated], snapshots: [reading(at(2), 90)] }).weeks[0]!.hitAt).toBeUndefined();
  });

  it('ignores readings under 100%, and events of other windows', () => {
    expect(weeks({ hits: [limit(weekStart(1) - DAY_MS), limit(weekStart(0) + DAY_MS)], shares: [share(99)], snapshots: [reading(at(2), 99)] }).weeks[0]!.hitAt).toBeUndefined();
  });

  it('is told per part for a window whose usage restarted, the row taking the first', () => {
    const planHistory = [{ from: iso(weekStart(1) - WEEK_MS), plan: 'max5' as const, source: 'manual' as const }];
    const parts = [
      { percent: 100, plan: 'max5' as const, start: iso(weekStart(1)) },
      { percent: 100, plan: 'max5' as const, start: iso(at(2)) },
    ];
    const restarted = { ...share(200), parts };
    const row = weeks({ planHistory, shares: [restarted], snapshots: [reading(at(1), 100), reading(at(2) - 540_000, 100), reading(at(2), 40), reading(at(6), 100)] }).weeks[0]!;
    expect(row.parts!.map(part => part.hitAt)).toEqual([iso(at(1)), iso(at(6))]);
    expect(row.hitAt).toBe(iso(at(1)));
  });
});

describe('hit', () => {
  const share = (percent: number) => ({ estimated: false, percent, plan: 'max5' as const, resetsAt: iso(weekStart(1) + WEEK_MS) });

  it('marks a window whose reading reached the threshold', () => {
    expect(weeks({ shares: [share(100)], snapshots: [snap(1)] }).weeks[0]!.hit).toBe(true);
    expect(weeks({ shares: [share(98)], snapshots: [snap(1)] }).weeks[0]!.hit).toBe(true);
    expect(weeks({ shares: [share(97)], snapshots: [snap(1)] }).weeks[0]!.hit).toBeUndefined();
    expect(weeks({ shares: [share(97)], snapshots: [snap(1)], weekLimitThreshold: 90 }).weeks[0]!.hit).toBe(true);
  });

  it('reads the threshold on the plan of the week, not on the current plan', () => {
    // A Pro week at its limit reads 20% of Max; an Ultra week at 30% reads 300% of Pro.
    const pro = weeks({ shares: [{ ...share(100), plan: 'pro' }], snapshots: [snap(1, 100)] }).weeks[0]!;
    expect(pro).toMatchObject({ hit: true, percent: 20 });
    const max20 = weeks({ plan: 'pro', shares: [{ ...share(30), plan: 'max20' }], snapshots: [snap(1, 30)] }).weeks[0]!;
    expect(max20.percent).toBe(300);
    expect(max20.hit).toBeUndefined();
  });

  it('counts an estimated peak at the threshold: a reading extended to the reset, the running estimate', () => {
    const extended = weeks({ shares: [{ ...share(100), estimated: true }], snapshots: [snap(1)] });
    expect(extended.weeks[0]).toMatchObject({ hit: true, percent: 100, percentEstimated: true });
    expect(extended.stats.hit).toBe(1);
    expect(weeks({ shares: [{ ...share(97), estimated: true }], snapshots: [snap(1)] }).weeks[0]!.hit).toBeUndefined();
    const running = weeks({ current: { estimatedNow: 100, resetsAt: iso(START + WEEK_MS), weekly: 90 } });
    expect(running.weeks[0]!.hit).toBe(true);
    expect(weeks({ current: { estimatedNow: 97, resetsAt: iso(START + WEEK_MS), weekly: 90 } }).weeks[0]!.hit).toBeUndefined();
  });

  it('counts an estimate from transcripts at the threshold of the plan it ran on', () => {
    // $20 at 5% per dollar is 100% (capped); at 4.8%, 96%.
    const atLimit = weeks({ calibrationK: 5, records: [rec(weekStart(1) + DAY_MS)] });
    expect(atLimit.weeks[0]).toMatchObject({ hit: true, percentEstimated: true, planPercent: 100, source: 'estimated' });
    expect(atLimit.stats.hit).toBe(1);
    const under = weeks({ calibrationK: 4.8, records: [rec(weekStart(1) + DAY_MS)] }).weeks[0]!;
    expect(under.planPercent).toBeCloseTo(96);
    expect(under.hit).toBeUndefined();
  });
});

describe('sessions', () => {
  it('counts the 5-hour windows started in each week, and those that hit the limit', () => {
    const { weeks: rows } = weeks({
      records: [rec(weekStart(1) + DAY_MS), rec(START + DAY_MS)],
      sessionWindowsFrom: () => [
        session(START + DAY_MS, { capped: true }),
        session(START + 2 * DAY_MS),
        session(weekStart(1) + DAY_MS),
        // Started before the window opened: belongs to the previous one.
        session(START - 3_600_000, { capped: true }),
      ],
    });
    expect(rows.map(w => [w.sessions, w.cappedSessions])).toEqual([[2, 1], [2, 1]]);
  });

  it('counts the 5-hour windows that were blocked by a rate limit seen in the transcripts', () => {
    const { weeks: rows } = weeks({
      records: [rec(START + DAY_MS)],
      sessionWindowsFrom: () => [
        session(START + DAY_MS, { limitHits: [iso(START + DAY_MS + 3_600_000)] }),
        session(START + 2 * DAY_MS),
        session(START + 3 * DAY_MS, { capped: true }),
      ],
    });
    expect(rows[0]).toMatchObject({ blockedSessions: 1, cappedSessions: 1, sessions: 3 });
  });
});

describe('weekly limit hits', () => {
  const hit = (ms: number): ApiEvent => ({ key: String(ms), kind: 'limit', limitType: 'seven_day', ts: iso(ms) });

  it('lists the weekly-limit hits that fall in each window', () => {
    const { weeks: rows } = weeks({
      hits: [hit(START + DAY_MS), hit(START + 2 * DAY_MS), hit(weekStart(1) + DAY_MS), hit(weekStart(5))],
      records: [rec(weekStart(1) + DAY_MS), rec(START + DAY_MS)],
    });
    expect(rows.map(w => w.limitHits)).toEqual([[iso(START + DAY_MS), iso(START + 2 * DAY_MS)], [iso(weekStart(1) + DAY_MS)]]);
  });

  it('has none without hits', () => {
    expect(weeks({ records: [rec(START + DAY_MS)] }).weeks[0]!.limitHits).toBeUndefined();
  });

  it('counts the weeks that a rate limit blocked, by a weekly hit or a blocked session', () => {
    const { stats } = weeks({
      hits: [hit(weekStart(1) + DAY_MS)],
      records: [rec(START + DAY_MS), rec(weekStart(1) + DAY_MS), rec(weekStart(2) + DAY_MS), rec(weekStart(3) + DAY_MS)],
      sessionWindowsFrom: () => [session(weekStart(2) + DAY_MS, { limitHits: [iso(weekStart(2) + DAY_MS)] })],
    });
    expect(stats.blocked).toBe(2);
  });
});

describe('projects', () => {
  it('lists the five costliest, with the total count', () => {
    const records = Array.from({ length: 7 }, (_, i) => rec(START + 1000 * i, { cwd: `S:\\Dev\\p${i}`, output: 1_000_000 * (i + 1), sessionId: `s${i}` }));
    const { weeks: rows } = weeks({ records });
    expect(rows[0]!.projectCount).toBe(7);
    expect(rows[0]!.projects.map(p => p.name)).toEqual(['p6', 'p5', 'p4', 'p3', 'p2']);
  });
});

describe('plan change', () => {
  const share = (i: number, percent: number) => ({ estimated: false, percent, plan: 'max5' as const, resetsAt: iso(weekStart(i) + WEEK_MS) });
  const planHistory = [
    { from: iso(weekStart(5)), plan: 'pro' as const, source: 'detected' as const },
    { from: iso(weekStart(2) + 3 * DAY_MS), plan: 'max5' as const, source: 'manual' as const },
  ];
  /** Week 2: Pro to 100%, then Max from day 3 to 20%: 40% of Max in all. */
  const restartedShare = {
    ...share(2, 40),
    planChange: true as const,
    parts: [
      { percent: 100, plan: 'pro' as const, start: iso(weekStart(2)) },
      { percent: 20, plan: 'max5' as const, start: iso(weekStart(2) + 3 * DAY_MS) },
    ],
  };
  const reading = (ms: number, weekly: number): Snapshot => ({ source: 'endpoint', ts: iso(ms), weekly, weeklyResetsAt: iso(weekStart(2) + WEEK_MS) });

  it('marks the window the new plan started in, with its full length and its parts', () => {
    const { weeks: rows } = weeks({ planHistory, shares: [share(1, 60), restartedShare, share(3, 50)], snapshots: [snap(1), snap(2), snap(3)] });
    expect(rows.map(w => [w.start, w.planChange])).toEqual([
      [iso(weekStart(1)), undefined],
      [iso(weekStart(2)), true],
      [iso(weekStart(3)), undefined],
    ]);
    expect(rows[1]).toMatchObject({ end: iso(weekStart(1)), percent: 40, start: iso(weekStart(2)) });
    expect(rows[1]!.parts).toEqual([
      { end: iso(weekStart(2) + 3 * DAY_MS), hit: true, percent: 20, plan: 'pro', planPercent: 100, start: iso(weekStart(2)) },
      { end: iso(weekStart(1)), percent: 20, plan: 'max5', planPercent: 20, start: iso(weekStart(2) + 3 * DAY_MS) },
    ]);
    // Each part has its plan; the row's % adds them up on the current plan, so it has no plan of its own.
    expect(rows[1]!.plan).toBeUndefined();
    expect(rows[1]!.planPercent).toBeUndefined();
    expect(rows[0]!.parts).toBeUndefined();
    expect(rows[0]).toMatchObject({ plan: 'max5', planPercent: 60 });
  });

  it('marks nothing without a change in the history', () => {
    const { weeks: rows } = weeks({ planHistory: planHistory.slice(0, 1), shares: [share(2, 20)], snapshots: [snap(2)] });
    expect(rows.some(w => w.planChange)).toBe(false);
  });

  it('keeps its percent in the median peak and its cost in the median cost', () => {
    const { stats } = weeks({
      planHistory,
      // $20, $40 (the restarted week) and $60.
      records: [rec(weekStart(1) + 1000), rec(weekStart(2) + 1000), rec(weekStart(2) + 2000), rec(weekStart(3) + 1000), rec(weekStart(3) + 2000), rec(weekStart(3) + 3000)],
      shares: [share(1, 60), restartedShare, share(3, 100)],
      snapshots: [snap(1), snap(2), snap(3)],
    });
    expect(stats).toMatchObject({ medianCost: 40, medianPercent: 60 });
  });

  it('counts a week as having hit the limit when a part ended at the threshold of its own plan', () => {
    const { stats, weeks: rows } = weeks({ planHistory, shares: [restartedShare], snapshots: [snap(2)] });
    // The Max part ended at 20%, the Pro part at 100% of Pro.
    expect(rows[0]!.hit).toBe(true);
    expect(stats.hit).toBe(1);
    // An estimated part counts the same, at the threshold of its own plan.
    const estimated = { ...restartedShare, estimated: true, parts: [{ ...restartedShare.parts[0]!, estimated: true as const }, restartedShare.parts[1]!] };
    expect(weeks({ planHistory, shares: [estimated], snapshots: [snap(2)] }).weeks[0]!.parts![0]!.hit).toBe(true);
    const under = { ...restartedShare, estimated: true, parts: [{ ...restartedShare.parts[0]!, estimated: true as const, percent: 97 }, restartedShare.parts[1]!] };
    expect(weeks({ planHistory, shares: [under], snapshots: [snap(2)] }).weeks[0]!.hit).toBeUndefined();
  });

  it('gives each part its own pressure point, and the row the first one', () => {
    const readings = [reading(weekStart(2) + DAY_MS, 92), reading(weekStart(2) + 2 * DAY_MS, 100), reading(weekStart(2) + 4 * DAY_MS, 20)];
    const { weeks: rows } = weeks({ planHistory, shares: [restartedShare], snapshots: readings });
    const [pro, max5] = rows[0]!.parts!;
    expect(pro).toMatchObject({ pressureAt: iso(weekStart(2) + DAY_MS), pressurePercent: 92 / 5 });
    expect(max5!.pressureAt).toBeUndefined();
    expect(rows[0]).toMatchObject({ pressureAt: iso(weekStart(2) + DAY_MS), pressurePercent: 92 / 5 });
  });

  it('reads a part\'s pressure point on the plan of its reading, not the part\'s last one', () => {
    // Max from day 3 restarts the usage; back to Pro on day 5 does not: the last part holds readings of both plans.
    const history = [...planHistory, { from: iso(weekStart(2) + 5 * DAY_MS), plan: 'pro' as const, source: 'manual' as const }];
    const share = {
      ...restartedShare,
      parts: [restartedShare.parts[0]!, { percent: 100, plan: 'pro' as const, start: iso(weekStart(2) + 3 * DAY_MS) }],
      percent: 200,
      plan: 'pro' as const,
    };
    const readings = [reading(weekStart(2) + DAY_MS, 50), reading(weekStart(2) + 4 * DAY_MS, 92), reading(weekStart(2) + 6 * DAY_MS, 100)];
    const { weeks: rows } = weeks({ plan: 'pro', planHistory: history, shares: [share], snapshots: readings });
    // 92% of Max is 460% of Pro.
    expect(rows[0]!.parts![1]).toMatchObject({ pressureAt: iso(weekStart(2) + 4 * DAY_MS), pressurePercent: 460 });
    expect(rows[0]).toMatchObject({ pressureAt: iso(weekStart(2) + 4 * DAY_MS), pressurePercent: 460 });
  });

  it('adds the earlier parts to the % of the window in progress', () => {
    const current = {
      estimatedNow: 8,
      resetsAt: iso(START + WEEK_MS),
      weekly: 5,
      parts: [
        { percent: 100, plan: 'pro' as const, start: iso(START) },
        { estimated: true as const, percent: 8, plan: 'max5' as const, start: iso(START + DAY_MS) },
      ],
    };
    const { weeks: rows } = weeks({ current, planHistory: [{ from: iso(START - 9 * DAY_MS), plan: 'pro', source: 'manual' }, { from: iso(START + DAY_MS), plan: 'max5', source: 'manual' }] });
    expect(rows[0]).toMatchObject({ inProgress: true, percent: 28, percentEstimated: true });
    expect(rows[0]!.parts).toHaveLength(2);
    expect(rows[0]!.plan).toBeUndefined();
    // The Pro part is a final reading at its limit.
    expect(rows[0]!.hit).toBe(true);
  });

  it('shows a reset week on one plan as parts, without the plan-change flag', () => {
    const reset = { ...share(2, 45), parts: [{ percent: 40, plan: 'max5' as const, start: iso(weekStart(2)) }, { percent: 5, plan: 'max5' as const, start: iso(weekStart(2) + 3 * DAY_MS) }] };
    const { weeks: rows } = weeks({ shares: [reset], snapshots: [snap(2)] });
    expect(rows[0]!.planChange).toBeUndefined();
    expect(rows[0]!.parts!.map(part => part.percent)).toEqual([40, 5]);
    expect(rows[0]!.percent).toBe(45);
  });
});

describe('stats', () => {
  it('counts the windows that hit, and takes medians over the completed ones', () => {
    const share = (i: number, percent: number) => ({ estimated: false, percent, plan: 'max5' as const, resetsAt: iso(weekStart(i) + WEEK_MS) });
    const { stats } = weeks({
      current: { resetsAt: iso(START + WEEK_MS), weekly: 95 },
      records: [rec(START + 1000), rec(weekStart(1) + 1000), rec(weekStart(1) + 2000), rec(weekStart(2) + 1000), rec(weekStart(2) + 2000), rec(weekStart(2) + 3000)],
      shares: [share(1, 60), share(2, 100)],
      snapshots: [snap(1), snap(2)],
    });
    // The running window (95%, $20) is left out of the medians.
    expect(stats).toMatchObject({ hit: 1, medianCost: 50, medianPercent: 80 });
  });

  it('leaves the cost median without messages out of windows that had none', () => {
    const { stats } = weeks({ records: [rec(weekStart(1) + 1000)], shares: [], snapshots: [snap(1), snap(2)] });
    expect(stats.medianCost).toBe(20);
  });
});

describe('shifts', () => {
  const sonnet = (ms: number) => rec(ms, { model: 'claude-sonnet-5-5' });

  it('is the share of the cost saved by moving each family to each other', () => {
    // $20 of Opus 5.5 output would cost $10 on Sonnet 5.5 and $40 on Fable 5.2; a $10 Sonnet message stays, or costs $20 on Opus.
    const { weeks: rows } = weeks({ records: [rec(weekStart(1) + DAY_MS), sonnet(weekStart(1) + DAY_MS)], snapshots: [snap(1)] });
    expect(rows[0]!.shifts!['opus>sonnet']).toBeCloseTo(10 / 30);
    expect(rows[0]!.shifts!['opus>fable']).toBeCloseTo(-20 / 30);
    expect(rows[0]!.shifts!['sonnet>opus']).toBeCloseTo(-10 / 30);
  });

  it('holds only the pairs whose source ran, and is absent without cost', () => {
    const { weeks: rows } = weeks({ records: [sonnet(weekStart(2) + DAY_MS)], snapshots: [snap(1)] });
    expect(Object.keys(rows.find(w => w.start === iso(weekStart(2)))!.shifts!).toSorted()).toEqual(['sonnet>fable', 'sonnet>haiku', 'sonnet>opus']);
    expect(rows.find(w => w.start === iso(weekStart(1)))!.shifts).toBeUndefined();
  });
});

describe('over a range', () => {
  const snapshots = Array.from({ length: 15 }, (_, i) => snap(i));

  it('lists the windows starting in the range, without the cap of 12', () => {
    const { weeks: rows } = weeks({ range: { from: weekStart(14), to: START + WEEK_MS }, snapshots });
    expect(rows).toHaveLength(15);
    expect(rows.at(-1)!.start).toBe(iso(weekStart(14)));
  });

  it('leaves out windows starting before or after the range', () => {
    const { weeks: rows } = weeks({ range: { from: weekStart(4), to: weekStart(1) }, snapshots });
    expect(rows.map(w => w.start)).toEqual([iso(weekStart(2)), iso(weekStart(3)), iso(weekStart(4))]);
  });

  it('takes the stats from the listed windows only', () => {
    const records = [rec(weekStart(2) + DAY_MS), rec(weekStart(6) + DAY_MS, { output: 3_000_000 })];
    const { stats } = weeks({ range: { from: weekStart(3), to: weekStart(1) }, records, snapshots });
    expect(stats.medianCost).toBe(20);
  });

  it('is empty for a range with no window', () => {
    expect(weeks({ range: { from: weekStart(30), to: weekStart(20) }, snapshots }).weeks).toEqual([]);
  });
});

describe('unused value', () => {
  /** A Max 5x week at its list price: $100 × 12 / 52. */
  const MAX5_WEEK = 100 * 12 / 52;
  const PRO_WEEK = 20 * 12 / 52;
  const share = (i: number, percent: number, extra = {}) => ({ estimated: false, percent, plan: 'max5' as const, resetsAt: iso(weekStart(i) + WEEK_MS), ...extra });
  const row = (rows: ReturnType<typeof weeks>['weeks'], i: number) => rows.find(w => w.start === iso(weekStart(i)))!;
  const limit = (ms: number): ApiEvent => ({ key: String(ms), kind: 'limit', limitType: 'seven_day', ts: iso(ms) });
  const planHistory = [
    { from: iso(weekStart(5)), plan: 'pro' as const, source: 'detected' as const },
    { from: iso(weekStart(2) + 3 * DAY_MS), plan: 'max5' as const, source: 'manual' as const },
  ];
  /** Week 2: Pro to 50% for 3 days, then Max to 20%. */
  const upgrade = share(2, 40, {
    parts: [
      { percent: 50, plan: 'pro' as const, start: iso(weekStart(2)) },
      { percent: 20, plan: 'max5' as const, start: iso(weekStart(2) + 3 * DAY_MS) },
    ],
  });

  it('values the % left of a finished week at the weekly price of its own plan (AC1)', () => {
    const { weeks: rows } = weeks({ plan: 'max20', shares: [share(1, 40), share(2, 50, { plan: 'pro' })], snapshots: [snap(1), snap(2)] });
    expect(row(rows, 1).unusedValue).toBeCloseTo(MAX5_WEEK * 0.6);
    expect(row(rows, 2).unusedValue).toBeCloseTo(PRO_WEEK * 0.5);
  });

  it('values a week the limit stopped at exactly 0, even when its reading stopped short of 100% (AC1)', () => {
    const { stats, weeks: rows } = weeks({ hits: [limit(weekStart(2) + 3 * DAY_MS)], shares: [share(1, 100), share(2, 97, { estimated: true })], snapshots: [snap(1, 100), snap(2)] });
    expect(rows.map(w => w.unusedValue)).toEqual([0, 0]);
    // No value above 0 is estimated: no "~".
    expect(stats.unusedValue).toEqual({ amount: 0, price: expect.closeTo(2 * MAX5_WEEK), weeks: 2 });
  });

  it('values the % left of a week that only reached the hit threshold', () => {
    const { stats, weeks: rows } = weeks({ shares: [share(1, 95), share(2, 98), share(3, 99.5, { estimated: true })], snapshots: [snap(1), snap(2), snap(3)] });
    expect(row(rows, 2).unusedValue).toBeCloseTo(MAX5_WEEK * 0.02);
    expect(row(rows, 3).unusedValue).toBeCloseTo(MAX5_WEEK * 0.005);
    expect(stats.unusedValue!.amount).toBeCloseTo(MAX5_WEEK * (0.05 + 0.02 + 0.005));
  });

  it('adds up the parts of an upgrade, each at its own plan prorated to its length (AC2)', () => {
    const { weeks: rows } = weeks({ planHistory, shares: [upgrade], snapshots: [snap(2)] });
    expect(rows[0]!.unusedValue).toBeCloseTo(PRO_WEEK * (3 / 7) * 0.5 + MAX5_WEEK * (4 / 7) * 0.8);
  });

  describe('with a free reset', () => {
    /** Week 2 on Max 5x: `before` % for 3 days, a free reset, then `after` %; `estimated` marks one side. */
    const reset = (before: number, after: number, estimated?: 'after' | 'before') => share(2, before + after, {
      parts: [
        { percent: before, plan: 'max5' as const, start: iso(weekStart(2)), ...estimated === 'before' && { estimated: true as const } },
        { percent: after, plan: 'max5' as const, start: iso(weekStart(2) + 3 * DAY_MS), ...estimated === 'after' && { estimated: true as const } },
      ],
    });

    it.each([[100, 0], [99.9, 54.9], [60, 40]])('is worth 0 once the usage before and after it adds up to the one limit paid for (%s then %s)', (before, after) => {
      const { stats, weeks: rows } = weeks({ shares: [reset(before, after)], snapshots: [snap(2)] });
      expect(rows[0]!.unusedValue).toBe(0);
      // The week is still paid in full.
      expect(stats.unusedValue).toEqual({ amount: 0, price: expect.closeTo(MAX5_WEEK), weeks: 1 });
    });

    it('values what is missing to reach the limit when the usage before and after it falls short', () => {
      expect(weeks({ shares: [reset(60, 30)], snapshots: [snap(2)] }).weeks[0]!.unusedValue).toBeCloseTo(MAX5_WEEK * 0.1);
    });

    it('is estimated when either side of it is', () => {
      for (const side of ['before', 'after'] as const) {
        const { stats, weeks: rows } = weeks({ shares: [reset(60, 30, side)], snapshots: [snap(2)] });
        expect(rows[0]!.unusedEstimated).toBe(true);
        expect(stats.unusedValue!.estimated).toBe(true);
      }
    });

    it('is worth 0 when the limit stopped a part, even with a reading short of 100%', () => {
      expect(weeks({ hits: [limit(weekStart(2) + DAY_MS)], shares: [reset(97, 1)], snapshots: [snap(2)] }).weeks[0]!.unusedValue).toBe(0);
    });

    it('keeps the plan before an upgrade apart from a reset after it', () => {
      const both = share(2, 100, {
        parts: [
          { percent: 50, plan: 'pro' as const, start: iso(weekStart(2)) },
          { percent: 70, plan: 'max5' as const, start: iso(weekStart(2) + 3 * DAY_MS) },
          { percent: 20, plan: 'max5' as const, start: iso(weekStart(2) + 5 * DAY_MS) },
        ],
      });
      expect(weeks({ planHistory, shares: [both], snapshots: [snap(2)] }).weeks[0]!.unusedValue).toBeCloseTo(PRO_WEEK * (3 / 7) * 0.5 + MAX5_WEEK * (4 / 7) * 0.1);
    });

    it('counts the usage before it in the window in progress too', () => {
      const current = (before: number, after: number) => ({
        parts: [{ percent: before, plan: 'max5' as const, start: iso(START) }, { percent: after, plan: 'max5' as const, start: iso(START + DAY_MS) }],
        resetsAt: iso(START + WEEK_MS),
        weekly: after,
      });
      expect(weeks({ current: current(100, 0) }).weeks[0]!.unusedValue).toBe(0);
      expect(weeks({ current: current(60, 10) }).weeks[0]!.unusedValue).toBeCloseTo(MAX5_WEEK * 0.3);
    });
  });

  it('counts only the time from the subscription start (AC3)', () => {
    const { weeks: rows } = weeks({ shares: [share(1, 40)], snapshots: [snap(1)], subscriptionStart: weekStart(1) + 3 * DAY_MS });
    expect(rows[0]!.unusedValue).toBeCloseTo(MAX5_WEEK * (4 / 7) * 0.6);
  });

  it('drops the parts that end before the subscription start, and clips the one it falls in (AC3)', () => {
    const { weeks: rows } = weeks({ planHistory, shares: [upgrade], snapshots: [snap(2)], subscriptionStart: weekStart(2) + 4 * DAY_MS });
    expect(rows[0]!.unusedValue).toBeCloseTo(MAX5_WEEK * (3 / 7) * 0.8);
  });

  it('gives no value to a week that ends before the subscription start, nor counts it (AC3)', () => {
    const { stats, weeks: rows } = weeks({ shares: [share(2, 40)], snapshots: [snap(2)], subscriptionStart: weekStart(1) });
    expect(rows[0]!.unusedValue).toBeUndefined();
    expect(stats.unusedValue).toBeUndefined();
  });

  it('gives no value to a week estimated from transcripts that start after its start (AC4)', () => {
    const records = [rec(weekStart(2) + 2 * DAY_MS), rec(weekStart(1) + DAY_MS)];
    const { stats, weeks: rows } = weeks({ calibrationK: 1, records });
    expect(row(rows, 2).transcriptsFrom).toBeDefined();
    expect(row(rows, 2).unusedValue).toBeUndefined();
    expect(row(rows, 1).unusedValue).toBeCloseTo(MAX5_WEEK * 0.8);
    // The week left is estimated from transcripts: the total carries the "~".
    expect(stats.unusedValue).toMatchObject({ estimated: true, weeks: 1 });
  });

  it('gives no value to a week without a %, and no total when no week has one (AC4)', () => {
    const { stats, weeks: rows } = weeks({ records: [rec(weekStart(1) + DAY_MS)] });
    expect(rows[0]!.percent).toBeUndefined();
    expect(rows[0]!.unusedValue).toBeUndefined();
    expect(stats.unusedValue).toBeUndefined();
  });

  it('totals the finished weeks that have a value, and counts them', () => {
    const { stats } = weeks({ records: [rec(weekStart(3) + DAY_MS)], shares: [share(1, 40), share(2, 60)], snapshots: [snap(1), snap(2), snap(3)] });
    expect(stats.unusedValue!.amount).toBeCloseTo(MAX5_WEEK * 0.6 + MAX5_WEEK * 0.4);
    expect(stats.unusedValue!.weeks).toBe(2);
  });

  it('prices the time the total counts, each part at its own plan, from the subscription start, left out the window in progress', () => {
    const current = { resetsAt: iso(START + WEEK_MS), weekly: 30 };
    const stopped = [limit(weekStart(1) + DAY_MS)];
    const { stats } = weeks({ current, hits: stopped, planHistory, shares: [share(1, 100), upgrade], snapshots: [snap(1, 100), snap(2)], subscriptionStart: weekStart(2) + DAY_MS });
    // Week 1 stopped by the limit still costs its price; week 2 from the subscription start: 2 days of Pro, 4 of Max 5x.
    expect(stats.unusedValue!.price).toBeCloseTo(MAX5_WEEK + PRO_WEEK * (2 / 7) + MAX5_WEEK * (4 / 7));
    expect(stats.unusedValue!.weeks).toBe(2);
  });

  it('flags the total as estimated only for an estimated week with a value above 0', () => {
    expect(weeks({ shares: [share(1, 40)], snapshots: [snap(1)] }).stats.unusedValue!.estimated).toBeUndefined();
    expect(weeks({ shares: [share(1, 40), share(2, 90, { estimated: true })], snapshots: [snap(1), snap(2)] }).stats.unusedValue!.estimated).toBe(true);
    // An estimated week the limit stopped is worth 0 and does not mark the total.
    const stopped = [limit(weekStart(2) + DAY_MS)];
    expect(weeks({ hits: stopped, shares: [share(1, 40), share(2, 99, { estimated: true })], snapshots: [snap(1), snap(2)] }).stats.unusedValue!.estimated).toBeUndefined();
    // Nor does an estimated part the limit stopped next to a final one.
    const mixed = share(2, 100, { estimated: true, parts: [{ estimated: true as const, percent: 90, plan: 'max5' as const, start: iso(weekStart(2)) }, { percent: 5, plan: 'max5' as const, start: iso(weekStart(2) + 3 * DAY_MS) }] });
    expect(weeks({ hits: stopped, shares: [mixed], snapshots: [snap(2)] }).stats.unusedValue!.estimated).toBeUndefined();
  });

  it('flags a week\'s own value as estimated by the same rule as the total', () => {
    const { weeks: rows } = weeks({ hits: [limit(weekStart(3) + DAY_MS)], shares: [share(1, 40), share(2, 90, { estimated: true }), share(3, 99, { estimated: true })], snapshots: [snap(1), snap(2), snap(3)] });
    expect([1, 2, 3].map(n => row(rows, n).unusedEstimated)).toEqual([undefined, true, undefined]);
    const mixed = share(2, 100, { estimated: true, parts: [{ estimated: true as const, percent: 90, plan: 'max5' as const, start: iso(weekStart(2)) }, { percent: 5, plan: 'max5' as const, start: iso(weekStart(2) + 3 * DAY_MS) }] });
    expect(row(weeks({ hits: [limit(weekStart(2) + DAY_MS)], shares: [mixed], snapshots: [snap(2)] }).weeks, 2).unusedEstimated).toBeUndefined();
  });

  it('values the room left of the window in progress, and leaves it out of the total', () => {
    const { stats, weeks: rows } = weeks({ current: { resetsAt: iso(START + WEEK_MS), weekly: 30 }, shares: [share(1, 40)], snapshots: [snap(1)] });
    expect(rows[0]).toMatchObject({ inProgress: true });
    expect(rows[0]!.unusedValue).toBeCloseTo(MAX5_WEEK * 0.7);
    expect(stats.unusedValue).toMatchObject({ weeks: 1 });
    expect(stats.unusedValue!.amount).toBeCloseTo(MAX5_WEEK * 0.6);
    // Only the week in progress has a value: no total.
    expect(weeks({ current: { resetsAt: iso(START + WEEK_MS), weekly: 30 } }).stats.unusedValue).toBeUndefined();
  });

  it('counts the room left of the window in progress from the subscription start, and none once the limit stopped it', () => {
    const current = { resetsAt: iso(START + WEEK_MS), weekly: 30 };
    expect(weeks({ current, subscriptionStart: START + DAY_MS }).weeks[0]!.unusedValue).toBeCloseTo(MAX5_WEEK * (6 / 7) * 0.7);
    expect(weeks({ current: { ...current, weekly: 99 } }).weeks[0]!.unusedValue).toBeCloseTo(MAX5_WEEK * 0.01);
    expect(weeks({ current: { ...current, weekly: 99 }, hits: [limit(START + DAY_MS)] }).weeks[0]!.unusedValue).toBe(0);
  });

  it('values only the running plan of the window in progress', () => {
    const current = {
      estimatedNow: 8,
      resetsAt: iso(START + WEEK_MS),
      weekly: 5,
      parts: [
        { percent: 50, plan: 'pro' as const, start: iso(START) },
        { estimated: true as const, percent: 8, plan: 'max5' as const, start: iso(START + DAY_MS) },
      ],
    };
    const { weeks: rows } = weeks({ current, planHistory: [{ from: iso(START - 9 * DAY_MS), plan: 'pro', source: 'manual' }, { from: iso(START + DAY_MS), plan: 'max5', source: 'manual' }] });
    expect(rows[0]!.unusedValue).toBeCloseTo(MAX5_WEEK * (6 / 7) * 0.92);
  });
});
