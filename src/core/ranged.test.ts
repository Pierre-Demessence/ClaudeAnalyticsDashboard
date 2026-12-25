import { describe, expect, it } from 'vitest';

import type { SummaryInput } from './summary.ts';
import type { Snapshot, UsageRecord } from './types.ts';
import type { UsageFilter } from './usageQuery.ts';

import { buildActivity } from './activity.ts';
import { aggregate, dayKey, startOfDay } from './aggregate.ts';
import { buildBreakdown, projectOf } from './breakdown.ts';
import { DAY_MS, WEEK_MS } from './calibration.ts';
import { modelRatios } from './modelRatio.ts';
import { addDays, resolveRange } from './range.ts';
import { buildRanged } from './ranged.ts';
import { buildSessions } from './sessions.ts';
import { buildSummary, prepareSummary } from './summary.ts';
import { textKey } from './usageQuery.ts';

const NOW = Date.parse('2026-10-20T12:00:00Z');
const RESET = '2026-10-21T20:00:00.000Z';
const WEEK_START = Date.parse(RESET) - WEEK_MS;
const TODAY = '2026-10-20';
const END_OF_TODAY = startOfDay(addDays(TODAY, 1), 'UTC');

/** $20 of Opus 5.5 output, in a conversation per day. */
function rec(ts: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  const day = new Date(ts).toISOString().slice(0, 10);
  return { cacheRead: 100, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 50, key: `${ts}`, model: 'claude-opus-5-5', output: 1_000_000, project: 'p', sessionId: day, ts: new Date(ts).toISOString(), version: '2.0.0', ...extra };
}

function snap(ts: number, weekly: number, weeklyResetsAt: string, extra: Partial<Snapshot> = {}): Snapshot {
  return { source: 'endpoint', ts: new Date(ts).toISOString(), weekly, weeklyResetsAt, ...extra };
}

/** Ninety days of one message a day, readings for the last 3 weeks, and a few 5-hour readings. */
const input: SummaryInput = {
  endpointEnabled: true,
  now: NOW,
  planHistory: [],
  records: Array.from({ length: 90 }, (_, i) => rec(NOW - (i + 1) * DAY_MS)),
  timeZone: 'UTC',
  titles: { '2026-10-19': { title: 'Yesterday' } },
  snapshots: [
    snap(WEEK_START + 2 * DAY_MS, 30, RESET, { fiveHour: 40, fiveHourResetsAt: '2026-10-18T15:00:00.000Z' }),
    snap(WEEK_START - 5 * DAY_MS, 60, new Date(WEEK_START).toISOString()),
    snap(WEEK_START - 12 * DAY_MS, 50, new Date(WEEK_START - WEEK_MS).toISOString()),
  ],
};
const summary = buildSummary(input);
const TOKENS = { view: 'tokens' } as const;
const rangedOver = (from: number, to: number) => buildRanged(input, { from, to }, undefined, TOKENS);

describe('buildRanged on the former default windows', () => {
  // The builders the summary called with its own windows before the history tabs read their ranges.
  const prepared = prepareSummary(input);
  const { index } = prepared;
  const weekStart = prepared.weekStartOf(NOW);
  const chartFrom = dayKey(NOW - 34 * DAY_MS, 'UTC');
  const former = {
    activity: buildActivity({ chartFrom, index, records: input.records, timeZone: 'UTC' }),
    breakdown: buildBreakdown(input.records, weekStart, Infinity, index),
    daily: aggregate(index.between(startOfDay(chartFrom, 'UTC') - DAY_MS, Infinity), ms => dayKey(ms, 'UTC')).filter(row => row.bucket >= chartFrom),
    sessions: buildSessions({ hits: prepared.sessionHits, index, k: prepared.fiveHourCalibration?.k, limitThreshold: prepared.limitThreshold, now: NOW, planHistory: input.planHistory, records: input.records, snapshots: prepared.snapshots, spans: prepared.sessionWindowsFrom(-Infinity), timeZone: 'UTC' }),
  };

  it('gives the Breakdown of the current weekly window', () => {
    expect(rangedOver(WEEK_START, WEEK_START + WEEK_MS).breakdown).toEqual(former.breakdown);
  });

  it('gives the 7-day Sessions', () => {
    expect(rangedOver(startOfDay('2026-10-14', 'UTC'), END_OF_TODAY).sessions).toEqual(former.sessions);
  });

  it('gives the last 12 weeks of the Weeks tab', () => {
    const weeks = summary.weekHistory.weeks;
    expect(weeks).toHaveLength(12);
    expect(rangedOver(Date.parse(weeks.at(-1)!.start), END_OF_TODAY).weekHistory).toEqual(summary.weekHistory);
  });

  it('gives the 35 days of the daily chart', () => {
    const range = rangedOver(startOfDay('2026-09-16', 'UTC'), END_OF_TODAY);
    expect(range.usage.chartByDay).toEqual(former.daily.map(({ messages, model, ...row }) => ({ ...row, calls: messages, key: model })));
    expect(range.activity.upgrades).toEqual(former.activity.upgrades);
  });
});

describe('buildRanged over a past range', () => {
  const september = rangedOver(startOfDay('2026-09-01', 'UTC'), startOfDay('2026-10-01', 'UTC'));

  it('counts only the range\'s messages everywhere', () => {
    expect(september.breakdown.total.messages).toBe(30);
    expect(september.breakdown.total.cost).toBeCloseTo(600, 1);
    expect(september.usage.chartByDay!.reduce((sum, row) => sum + row.calls!, 0)).toBe(30);
    expect(september.weekHistory.weeks.every(w => Date.parse(w.start) >= Date.parse('2026-09-01T00:00:00Z'))).toBe(true);
    expect(september.sessions.windows.every(w => w.start >= '2026-09-01' && w.start < '2026-10-01')).toBe(true);
  });

  it('echoes the range', () => {
    expect(september.range).toEqual({ from: startOfDay('2026-09-01', 'UTC'), to: startOfDay('2026-10-01', 'UTC') });
  });

  it('buckets a long range by weekly window and leaves out the daily rows', () => {
    const long = rangedOver(startOfDay('2026-07-01', 'UTC'), END_OF_TODAY);
    expect(long.usage.chartByDay).toBeUndefined();
    expect(long.usage.chartByWeek!.length).toBeGreaterThan(10);
  });

  it('is empty for a range before the first message', () => {
    const empty = rangedOver(startOfDay('2025-01-01', 'UTC'), startOfDay('2025-02-01', 'UTC'));
    expect(empty.breakdown.total).toEqual({ conversations: 0, cost: 0, messages: 0 });
    expect(empty.planCost).toEqual({ byPlan: [], cost: 0, days: 0 });
    expect(empty.usage.chartByDay).toEqual([]);
    expect(empty.sessions.windows).toEqual([]);
    expect(empty.weekHistory.weeks).toEqual([]);
  });

  it('shows the same weekly percent as the summary for a week it holds', () => {
    const lastWeek = summary.weekHistory.weeks.find(w => !w.inProgress && w.percent !== undefined)!;
    const week = rangedOver(Date.parse(lastWeek.start), Date.parse(lastWeek.end)).weekHistory.weeks;
    expect(week).toEqual([lastWeek]);
  });
});

describe('buildRanged with a filter', () => {
  const range = { from: startOfDay('2026-09-01', 'UTC'), to: startOfDay('2026-10-01', 'UTC') };
  const filteredBy = (filter: UsageFilter) => buildRanged(input, range, filter, TOKENS);
  const open = buildRanged(input, range, undefined, TOKENS);
  const project = textKey(projectOf('S:\\Dev\\app', 'p').path);

  it('narrows usage to the matching calls and leaves every other section as it is', () => {
    expect(open.usage.chartByDay!.length).toBeGreaterThan(0);
    const filtered = filteredBy({ models: ['claude-opus-5-5'], projects: [project] });
    expect(filtered.usage).toEqual(open.usage);
    expect({ ...filtered, usage: undefined }).toEqual({ ...open, usage: undefined });
    const other = filteredBy({ models: ['claude-sonnet-5-5'] });
    expect(other.usage.chartByDay).toEqual([]);
    expect(other.breakdown).toEqual(open.breakdown);
  });

  it('matches any value of one kind and gives empty answers for one matching nothing, the filter options apart', () => {
    expect(filteredBy({ projects: ['nothing', project] }).usage).toEqual(open.usage);
    const { branchOptions, modelOptions, projectOptions, ...filtered } = filteredBy({ projects: ['nothing'] }).usage;
    expect(Object.values(filtered).flat()).toEqual([]);
    expect({ branchOptions, modelOptions, projectOptions }).toEqual({ branchOptions: open.usage.branchOptions, modelOptions: open.usage.modelOptions, projectOptions: open.usage.projectOptions });
    expect(filteredBy({ branches: [project] }).usage.chartByWeek).toEqual([]);
  });

  it('combines the kinds with and: a call must match each kind that is given', () => {
    expect(filteredBy({ models: ['claude-sonnet-5-5'], projects: [project] }).usage.chartByDay).toEqual([]);
    expect(filteredBy({ models: ['claude-opus-5-5'], projects: ['nothing'] }).usage.chartByDay).toEqual([]);
  });
});

describe('buildRanged per view', () => {
  const range = { from: startOfDay('2026-09-01', 'UTC'), to: startOfDay('2026-10-01', 'UTC') };
  const previous = { from: startOfDay('2026-08-02', 'UTC'), to: range.from };

  it('answers no usage query without a view', () => {
    expect(buildRanged(input, range).usage).toEqual({});
  });

  it('answers the view asked, the period before it for Tokens only when given', () => {
    const tokens = buildRanged(input, range, undefined, { previous, view: 'tokens' }).usage;
    expect(tokens.totals![0]!.calls).toBe(30);
    expect(tokens.previousTotals![0]!.calls).toBe(30);
    expect(tokens).not.toHaveProperty('days');
    expect(buildRanged(input, range, undefined, TOKENS).usage).not.toHaveProperty('previousTotals');

    const activity = buildRanged(input, range, undefined, { previous, view: 'activity' }).usage;
    // Every stored day, whatever the range.
    expect(activity.days).toHaveLength(90);
    expect(activity.hours!.reduce((sum, row) => sum + row.cost!, 0)).toBeCloseTo(600, 1);
    expect(activity).not.toHaveProperty('totals');
    expect(activity).not.toHaveProperty('chartByDay');
  });
});

describe('buildRanged insights', () => {
  const range = { from: startOfDay('2026-09-01', 'UTC'), to: startOfDay('2026-10-01', 'UTC') };
  const previous = { from: startOfDay('2026-08-02', 'UTC'), to: range.from };
  const open = buildRanged(input, range, undefined, { previous, view: 'insights' });

  it('adds the section for its view alone', () => {
    expect(open.insights!.cost).toBeCloseTo(600, 1);
    expect(open.insights!.feed.calls).toHaveLength(30);
    expect(open.insights!.baseline.previous).toEqual({ cost: expect.any(Number), tokens: 150 });
    expect(buildRanged(input, range, undefined, TOKENS).insights).toBeUndefined();
    expect(buildRanged(input, range).insights).toBeUndefined();
  });

  it('narrows the section to the filter and leaves every other section as it is', () => {
    const other = buildRanged(input, range, { models: ['claude-sonnet-5-5'] }, { previous, view: 'insights' });
    expect(other.insights!.cost).toBe(0);
    expect(other.insights!.feed.calls).toEqual([]);
    expect(other.breakdown).toEqual(open.breakdown);
    expect(other.activity).toEqual(open.activity);
  });

  it('names a conversation by its stored title', () => {
    const titled = buildRanged(input, { from: startOfDay('2026-10-19', 'UTC'), to: END_OF_TODAY }, undefined, { view: 'insights' });
    expect(titled.insights!.feed.calls.map(call => call.title)).toContain('Yesterday');
  });
});

describe('buildRanged tools', () => {
  const range = { from: startOfDay('2026-09-01', 'UTC'), to: startOfDay('2026-10-01', 'UTC') };
  const previous = { from: startOfDay('2026-08-02', 'UTC'), to: range.from };
  const open = buildRanged(input, range, undefined, { previous, view: 'tools' });

  it('adds the section for its view alone', () => {
    // The calls were read without tool detail: all their output is untracked.
    expect(open.tools!.output.untracked.tokens).toBe(30_000_000);
    expect(open.usage).toHaveProperty('toolTotals');
    expect(buildRanged(input, range, undefined, TOKENS).tools).toBeUndefined();
    expect(buildRanged(input, range).tools).toBeUndefined();
  });

  it('narrows the section to the filter and leaves every other section as it is', () => {
    const other = buildRanged(input, range, { models: ['claude-sonnet-5-5'] }, { previous, view: 'tools' });
    expect(other.tools!.output.untracked.tokens).toBe(0);
    expect(other.breakdown).toEqual(open.breakdown);
    expect(other.activity).toEqual(open.activity);
  });
});

describe('buildRanged models', () => {
  const range = resolveRange({ back: 0, kind: 'preset', preset: '4weeks' }, { firstMessage: undefined, now: NOW, resets: [], timeZone: 'UTC' });
  /** An hour of calls every 10 minutes on each of the last 5 days, per model: enough use for a ratio. */
  const records = [1, 2, 3, 4, 5].flatMap(day => ['claude-opus-5-5', 'claude-sonnet-5-5'].flatMap((model, m) =>
    Array.from({ length: 7 }, (_, i) => rec(NOW - day * DAY_MS + (m * 120 + i * 10) * 60_000 - 5 * 3_600_000, { key: `${day}-${model}-${i}`, model, sessionId: `${day}-${model}` }))));
  const used: SummaryInput = { ...input, records };
  const open = buildRanged(used, range, undefined, { view: 'models' });

  it('adds the section for its view alone, with the Project and Branch options and no Model ones', () => {
    expect(open.models!.models.map(model => model.calls)).toEqual([35, 35]);
    expect(Object.keys(open.usage)).toEqual(expect.arrayContaining(['branchOptions', 'projectOptions']));
    expect(Object.keys(open.usage)).toHaveLength(2);
    expect(buildRanged(used, range, undefined, TOKENS).models).toBeUndefined();
    expect(buildRanged(used, range).models).toBeUndefined();
  });

  it('gives the hours of one model that equal an hour of another, `modelRatios` of the last 4 weeks', () => {
    expect(open.models!.ratios).toHaveLength(1);
    expect(open.models!.ratios[0]).toMatchObject({ from: 'opus', to: 'sonnet' });
    // The same tokens in the same time: an hour weighs what the two prices say, $20 against $10 per 1M output.
    expect(open.models!.ratios[0]!.hours).toBeCloseTo(2);
    expect(open.models!.ratios).toEqual(modelRatios(records, range.from, range.to, 'UTC'));
  });

  it('narrows the section to the filter and leaves every other section as it is', () => {
    const none = buildRanged(used, range, { branches: ['nothing'] }, { view: 'models' });
    expect(none.models).toEqual({ models: [], ratios: [], types: [] });
    expect(none.breakdown).toEqual(open.breakdown);
    expect(none.activity).toEqual(open.activity);
  });
});

describe('buildRanged plan cost', () => {
  // The subscription started on 2026-10-01, 20 days before the end of today.
  const subscribed: SummaryInput = { ...input, planHistory: [{ from: new Date(NOW - 100 * DAY_MS).toISOString(), plan: 'max5', source: 'detected' }], subscriptionStart: startOfDay('2026-10-01', 'UTC') };
  const DAY_PRICE = 100 * 12 / 52 / 7;

  it('prices the days from the subscription start to now, whatever the range holds before', () => {
    const ranged = buildRanged(subscribed, { from: startOfDay('2026-09-01', 'UTC'), to: END_OF_TODAY });
    expect(ranged.planCost.days).toBe(20);
    expect(ranged.planCost.cost).toBeCloseTo(20 * DAY_PRICE);
    expect(ranged.planCost.plan).toBe('max5');
    expect(ranged.planCost.ratio).toBeCloseTo(ranged.breakdown.total.cost / (20 * DAY_PRICE));
  });

  it('prices the days of a range inside the subscription, and none for one before it', () => {
    expect(buildRanged(subscribed, { from: startOfDay('2026-10-05', 'UTC'), to: startOfDay('2026-10-12', 'UTC') }).planCost.days).toBe(7);
    expect(buildRanged(subscribed, { from: startOfDay('2026-09-01', 'UTC'), to: startOfDay('2026-09-20', 'UTC') }).planCost).toEqual({ byPlan: [], cost: 0, days: 0 });
  });

  it('starts at the first message without a subscription start', () => {
    const ranged = buildRanged({ ...subscribed, subscriptionStart: undefined }, { from: startOfDay('2025-01-01', 'UTC'), to: END_OF_TODAY });
    // The oldest message is 90 days before now: 90 days, and today.
    expect(ranged.planCost.days).toBe(91);
  });

  it('takes the subscription start from the first manual plan period', () => {
    const manual: SummaryInput = { ...subscribed, planHistory: [{ from: new Date(startOfDay('2026-10-10', 'UTC')).toISOString(), plan: 'pro', source: 'manual' }] };
    expect(buildRanged(manual, { from: startOfDay('2026-09-01', 'UTC'), to: END_OF_TODAY }).planCost.days).toBe(11);
  });
});

describe('buildRanged unused value', () => {
  it('values the weeks from the subscription start, as the summary does', () => {
    const weeks = summary.weekHistory.weeks;
    const range = { from: Date.parse(weeks.at(-1)!.start), to: END_OF_TODAY };
    expect(summary.weekHistory.stats.unusedValue).toBeDefined();
    // Subscribed at the last reset: no finished week is worth anything.
    const late: SummaryInput = { ...input, subscriptionStart: WEEK_START };
    expect(buildSummary(late).weekHistory.stats.unusedValue).toBeUndefined();
    expect(buildRanged(late, range).weekHistory.stats.unusedValue).toBeUndefined();
  });
});

describe('buildRanged plan fit', () => {
  it('is built from the weeks of the range, with the summary\'s figures for the same weeks', () => {
    const weeks = summary.weekHistory.weeks;
    const ranged = rangedOver(Date.parse(weeks.at(-1)!.start), END_OF_TODAY);
    expect(ranged.planFit).toEqual(summary.planFit);
  });

  it('holds only the weeks of a shorter range, each with its without-the-limit figures', () => {
    const lastWeek = summary.weekHistory.weeks.find(w => !w.inProgress && w.percent !== undefined)!;
    const ranged = rangedOver(Date.parse(lastWeek.start), Date.parse(lastWeek.end));
    expect(ranged.planFit.weeks.map(w => w.start)).toEqual([lastWeek.start]);
    expect(ranged.planFit.weeks[0]!.demand).toBeGreaterThanOrEqual(ranged.planFit.weeks[0]!.floor);
  });

  it('is empty for a range before the first message', () => {
    const ranged = rangedOver(startOfDay('2025-01-01', 'UTC'), startOfDay('2025-02-01', 'UTC'));
    expect(ranged.planFit).toMatchObject({ sessions: [], thisWeekSessions: [], weeks: [] });
  });
});

describe('buildRanged with a plan change', () => {
  it('flags the week the new plan started in, with its parts, as the summary does', () => {
    // The Max reading two days before the reset is 10%: the window's usage restarted at the upgrade.
    const restartedReading = snap(WEEK_START - 2 * DAY_MS, 10, new Date(WEEK_START).toISOString());
    const upgraded: SummaryInput = { ...input, planHistory: [{ from: new Date(WEEK_START - 20 * DAY_MS).toISOString(), plan: 'pro', source: 'detected' }, { from: new Date(WEEK_START - 3 * DAY_MS).toISOString(), plan: 'max5', source: 'manual' }], snapshots: [...input.snapshots, restartedReading] };
    const flagged = buildSummary(upgraded).weekHistory.weeks.find(w => w.planChange)!;
    expect(flagged.start).toBe(new Date(WEEK_START - WEEK_MS).toISOString());
    expect(flagged.parts?.map(part => part.plan)).toEqual(['pro', 'max5']);
    expect(buildRanged(upgraded, { from: Date.parse(flagged.start), to: Date.parse(flagged.end) }).weekHistory.weeks).toEqual([flagged]);
  });
});

describe('buildRanged across a DST change', () => {
  // Paris springs forward on 2026-03-29: the local day of the 29th lasts 23 hours.
  const paris: SummaryInput = {
    ...input,
    now: Date.parse('2026-04-02T12:00:00Z'),
    records: Array.from({ length: 10 }, (_, i) => rec(Date.parse('2026-03-25T12:00:00Z') + i * DAY_MS)),
    snapshots: [],
    timeZone: 'Europe/Paris',
  };

  it('counts each message once, on its local day', () => {
    const ranged = buildRanged(paris, { from: startOfDay('2026-03-27', 'Europe/Paris'), to: startOfDay('2026-03-31', 'Europe/Paris') }, undefined, TOKENS);
    expect(ranged.usage.chartByDay!.map(row => [row.bucket, row.calls])).toEqual([['2026-03-27', 1], ['2026-03-28', 1], ['2026-03-29', 1], ['2026-03-30', 1]]);
    expect(ranged.breakdown.total.messages).toBe(4);
  });
});

describe('buildRanged over All time', () => {
  it('lists the weekly window holding the first message, which opened the week before', () => {
    const ctx = { firstMessage: summary.rangeBasis.firstMessage, now: NOW, resets: summary.rangeBasis.resets, timeZone: 'UTC' };
    const weeks = buildRanged(input, resolveRange({ back: 0, kind: 'preset', preset: 'all' }, ctx)).weekHistory.weeks;
    // The first message, Wednesday 22 Jul at noon, falls in the window opened Wednesday 15 Jul at 20:00.
    expect(weeks.at(-1)!.start).toBe('2026-07-15T20:00:00.000Z');
  });
});
