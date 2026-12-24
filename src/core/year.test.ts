// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { SummaryInput } from './summary.ts';
import type { UsageRecord } from './types.ts';
import type { UsageQueryRow } from './usageQuery.ts';
import type { KindFigures } from './year.ts';

import { startOfDay } from './aggregate.ts';
import { HOUR_MS } from './calibration.ts';
import { QUALITY_FORMAT } from './quality.ts';
import { buildRanged } from './ranged.ts';
import { callYears, openingYear, userKinds, yearRange } from './year.ts';

const PARIS = 'Europe/Paris';
const NEW_YORK = 'America/New_York';
/** 31 December in New York, already 1 January in Paris. */
const NEW_YEAR = Date.parse('2026-12-31T23:30:00Z');

describe('yearRange', () => {
  it.each([PARIS, NEW_YORK])('covers the local calendar year in %s, up to today for the current one', (timeZone) => {
    const now = Date.parse('2026-06-10T12:00:00Z');
    expect(yearRange(2025, { now, timeZone })).toEqual({ from: startOfDay('2025-01-01', timeZone), to: startOfDay('2026-01-01', timeZone) });
    expect(yearRange(2026, { now, timeZone })).toEqual({ from: startOfDay('2026-01-01', timeZone), to: startOfDay('2026-06-11', timeZone) });
    // A year still to come: the whole of it, never a reversed span.
    expect(yearRange(2027, { now, timeZone })).toEqual({ from: startOfDay('2027-01-01', timeZone), to: startOfDay('2028-01-01', timeZone) });
  });

  it('ends with the year on 31 December, and starts the next one on 1 January', () => {
    expect(yearRange(2026, { now: NEW_YEAR, timeZone: NEW_YORK }).to).toBe(startOfDay('2027-01-01', NEW_YORK));
    expect(yearRange(2026, { now: NEW_YEAR, timeZone: PARIS }).to).toBe(startOfDay('2027-01-01', PARIS));
    expect(yearRange(2027, { now: NEW_YEAR, timeZone: PARIS })).toEqual({ from: startOfDay('2027-01-01', PARIS), to: startOfDay('2027-01-02', PARIS) });
  });
});

describe('openingYear', () => {
  const days = ['2025-03-01', '2026-12-31'];

  it('lists the years with a call', () => {
    expect(callYears(['2025-03-01', '2025-04-01', '2027-01-01'])).toEqual([2025, 2027]);
  });

  it('opens on the current year, and in January on the previous one with a call', () => {
    // 31 December in New York: the current year.
    expect(openingYear(days, { now: NEW_YEAR, timeZone: NEW_YORK })).toBe(2026);
    // 1 January in Paris: the year that just ended, whether or not the new one has a call.
    expect(openingYear(days, { now: NEW_YEAR, timeZone: PARIS })).toBe(2026);
    expect(openingYear([...days, '2027-01-01'], { now: NEW_YEAR, timeZone: PARIS })).toBe(2026);
    expect(openingYear(['2027-01-01'], { now: NEW_YEAR, timeZone: PARIS })).toBe(2027);
  });

  it('opens on the latest year with a call when the one it would open on has none', () => {
    expect(openingYear(['2024-05-01', '2025-03-01'], { now: Date.parse('2027-03-01T12:00:00Z'), timeZone: PARIS })).toBe(2025);
    expect(openingYear(['2024-05-01'], { now: NEW_YEAR, timeZone: PARIS })).toBe(2024);
    expect(openingYear([], { now: NEW_YEAR, timeZone: PARIS })).toBeUndefined();
  });
});

describe('userKinds', () => {
  const tokens = (amount: number) => ({ cacheRead: amount, cacheWrite: 0, input: 0, output: 0 });
  /** 100 tokens: those at the weekday hours given, the rest on a Wednesday evening, which no kind reads. */
  const hours = (...at: [string, number][]): UsageQueryRow[] => [
    ...at.map(([bucket, amount]) => ({ bucket, ...tokens(amount) })),
    { bucket: '2-20', ...tokens(100 - at.reduce((sum, [, amount]) => sum + amount, 0)) },
  ];
  const models = (opus: number): UsageQueryRow[] => [{ key: 'claude-opus-5-5', ...tokens(opus) }, { key: 'claude-sonnet-5-5', ...tokens(100 - opus) }];
  const projects = (...sizes: number[]): UsageQueryRow[] => sizes.map((size, i) => ({ key: `p${i}`, ...tokens(size) }));
  const totals = (subagentTokens: number, thinking: number, output = 100): UsageQueryRow => ({ output, subagentTokens, thinking });
  /** Figures that make no kind, and come near none. */
  const figures = (extra: Partial<KindFigures> = {}): KindFigures => ({ conversationsPerDay: 1, hours: hours(), longestConversationMs: 0, models: models(50), projects: projects(25, 25, 25, 25), totals: totals(0, 0), ...extra });
  const kinds = (extra: Partial<KindFigures> = {}) => userKinds(figures(extra));
  const ids = (extra: Partial<KindFigures>) => kinds(extra).map(kind => kind.id);

  it.each<[string, number, Partial<KindFigures>, number, Partial<KindFigures>]>([
    ['night-owl', 25, { hours: hours(['0-00', 10], ['3-04', 15]) }, 24, { hours: hours(['0-00', 24], ['0-05', 1]) }],
    ['early-bird', 25, { hours: hours(['0-05', 10], ['3-08', 15]) }, 24, { hours: hours(['0-05', 24], ['0-09', 1]) }],
    ['nine-to-fiver', 45, { hours: hours(['0-09', 20], ['4-17', 25]) }, 44, { hours: hours(['0-09', 44], ['0-18', 3], ['5-10', 3]) }],
    ['weekender', 40, { hours: hours(['5-20', 30], ['6-20', 10]) }, 39, { hours: hours(['5-20', 39], ['4-20', 1]) }],
    ['homebody', 60, { projects: projects(60, 10, 10, 10, 10) }, 59, { projects: projects(59, 11, 10, 10, 10) }],
    // A project of exactly 1 % is not above it.
    ['explorer', 10, { projects: projects(...Array.from<number>({ length: 10 }).fill(10)) }, 9, { projects: projects(...Array.from<number>({ length: 9 }).fill(10), ...Array.from<number>({ length: 10 }).fill(1)) }],
    ['juggler', 10, { conversationsPerDay: 10 }, 9.5, { conversationsPerDay: 9.5 }],
    ['marathoner', 8, { longestConversationMs: 8 * HOUR_MS }, 7.5, { longestConversationMs: 7.5 * HOUR_MS }],
    ['conductor', 40, { totals: totals(40, 0) }, 39, { totals: totals(39, 0) }],
    ['deep-thinker', 50, { totals: totals(0, 50) }, 49, { totals: totals(0, 49) }],
    ['one-model', 80, { models: models(80) }, 79, { models: models(79) }],
  ])('names %s from %d, and almost under it', (id, start, at, short, under) => {
    expect(kinds(at)).toEqual([{ id, value: start }]);
    expect(kinds(under)).toEqual([{ id: 'all-rounder', value: 0 }, { id, almost: true, value: short }]);
  });

  it('takes the three strongest, whatever their order in the table', () => {
    // Marathoner is at its end, Night owl 60 % of the way, Juggler 30 %, Conductor 26 %.
    expect(ids({ conversationsPerDay: 19, hours: hours(['0-00', 40]), longestConversationMs: 24 * HOUR_MS, totals: totals(53, 0) })).toEqual(['marathoner', 'night-owl', 'juggler']);
  });

  it('lets a strength pass 1', () => {
    expect(ids({ longestConversationMs: 48 * HOUR_MS, projects: projects(100) })).toEqual(['marathoner', 'homebody']);
    // Both are past their end: the one further past it comes first, though it is the later row.
    expect(ids({ hours: hours(['0-00', 60]), longestConversationMs: 48 * HOUR_MS })).toEqual(['marathoner', 'night-owl']);
  });

  it('gives a tie to the earlier row of the table', () => {
    // Both are a fifth of the way.
    expect(ids({ hours: hours(['0-00', 30], ['1-10', 53]) })).toEqual(['night-owl', 'nine-to-fiver']);
  });

  it('makes an All-rounder of who nothing stands out for, with the two kinds nearest', () => {
    expect(kinds()).toEqual([{ id: 'all-rounder', value: 0 }]);
    expect(ids({ conversationsPerDay: 9, longestConversationMs: 7 * HOUR_MS, totals: totals(30, 0) })).toEqual(['all-rounder', 'juggler', 'marathoner']);
  });

  it('puts the nearest of the almost kinds first, not the earlier row of the table', () => {
    expect(ids({ conversationsPerDay: 8, longestConversationMs: 7.5 * HOUR_MS })).toEqual(['all-rounder', 'marathoner', 'juggler']);
  });

  it('calls almost a kind at three quarters of its start, and not under', () => {
    expect(ids({ conversationsPerDay: 7.5 })).toEqual(['all-rounder', 'juggler']);
    expect(ids({ conversationsPerDay: 7 })).toEqual(['all-rounder']);
  });

  it('makes no One-model fan of the unknown models, and no Deep thinker without output', () => {
    expect(ids({ models: [{ key: 'mystery', ...tokens(100) }] })).toEqual(['all-rounder']);
    expect(ids({ totals: totals(0, 0, 0) })).toEqual(['all-rounder']);
  });

  it('names none without a token', () => {
    expect(userKinds({ conversationsPerDay: 0, hours: [], longestConversationMs: 0, models: [], projects: [] })).toEqual([]);
  });
});

describe('the year of /api/range', () => {
  let serial = 0;
  function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
    serial++;
    return { cacheRead: 6000, cacheWrite1h: 0, cacheWrite5m: 2000, cwd: 'S:\\Dev\\app', format: QUALITY_FORMAT, input: 1000, key: `k${serial}`, linesAdded: 4, linesRemoved: 1, model: 'claude-opus-5-5', output: 1000, project: 'p', promptId: `p${serial}`, sessionId: 's', tools: { Read: 2 }, ts, ...extra };
  }
  const input: SummaryInput = {
    endpointEnabled: false,
    events: [],
    limitThreshold: 95,
    now: Date.parse('2026-12-09T12:00:00Z'),
    planHistory: [],
    snapshots: [],
    timeZone: 'UTC',
    titles: {},
    records: [
      // One conversation across New Year: only its part of 2026 counts.
      rec('2025-12-31T23:50:00Z'),
      rec('2026-01-01T00:00:00Z'),
      rec('2026-01-01T00:10:00Z'),
      rec('2026-03-05T10:00:00Z', { cwd: 'S:\\Dev\\tool', model: 'claude-sonnet-5-5', sessionId: 't' }),
      rec('2026-12-09T11:00:00Z', { sessionId: 'u' }),
      rec('2026-12-09T11:05:00Z', { sessionId: 'u' }),
    ],
  };
  const range = yearRange(2026, input);
  const year = buildRanged(input, range, undefined, { view: 'year' });

  it('has the totals of Tokens, Tools and Conversations over the same dates', () => {
    const tokens = buildRanged(input, range, undefined, { view: 'tokens' }).usage.totals![0]!;
    const tools = buildRanged(input, range, undefined, { view: 'tools' }).usage.toolTotals![0]!;
    const conversations = buildRanged(input, range, undefined, { view: 'conversations' }).usage.conversationList!;
    const totals = year.usage.yearTotals![0]!;
    for (const measure of ['cacheRead', 'cacheWrite', 'calls', 'conversations', 'cost', 'input', 'output', 'prompts', 'uncovered'] as const)
      expect(totals[measure], measure).toBe(tokens[measure]);
    for (const measure of ['linesAdded', 'linesRemoved', 'toolCalls'] as const)
      expect(totals[measure], measure).toBe(tools[measure]);
    // 10 minutes in January and 5 today: the pauses between conversations are not active time.
    expect(totals.activeMs).toBe(15 * 60_000);
    expect(year.year!.longestConversationMs).toBe(Math.max(...conversations.map(row => row.activeMs!)));
    expect(year.year!.longestConversationMs).toBe(10 * 60_000);
  });

  it('has its days by model, however long the year, its hours, projects and every stored day', () => {
    expect(year.usage.yearByDay!.map(row => row.bucket)).toEqual(['2026-01-01', '2026-03-05', '2026-12-09']);
    expect(year.usage.hours!.length).toBeGreaterThan(0);
    expect(year.usage.projectList!.map(row => row.name).sort()).toEqual(['app', 'tool']);
    expect(year.usage.days!.map(row => row.bucket)).toEqual(['2025-12-31', '2026-01-01', '2026-03-05', '2026-12-09']);
    expect(year.blockedDays).toEqual([]);
    // 2 of its 5 calls run between midnight and 5, 3 in weekday office hours, and 4 are on one project.
    expect(year.year!.kinds.map(kind => kind.id)).toEqual(['night-owl', 'nine-to-fiver', 'homebody']);
  });

  it('counts the conversations of a usual day without those of scripts', () => {
    const on = (day: string, count: number, extra: Partial<UsageRecord> = {}) => Array.from({ length: count }, (_, i) => rec(`${day}T20:00:00Z`, { sessionId: `${day}-${extra.entrypoint}-${i}`, ...extra }));
    const records = [
      ...on('2026-03-02', 12),
      ...on('2026-03-02', 30, { entrypoint: 'sdk-cli' }),
      ...on('2026-03-03', 8, { entrypoint: 'cli' }),
      // A day of scripts alone is no active day.
      ...on('2026-03-04', 50, { entrypoint: 'sdk-ts' }),
      // Two calls of one conversation, and a call of none.
      ...on('2026-03-03', 1, { entrypoint: 'cli' }),
      rec('2026-03-03T20:00:00Z', { sessionId: undefined }),
    ];
    const found = buildRanged({ ...input, records }, range, undefined, { view: 'year' }).year!.kinds;
    expect(found.find(kind => kind.id === 'juggler')).toEqual({ id: 'juggler', value: 10 });
  });

  it('takes the median of the conversations of the local days of the year', () => {
    const on = (ts: string, count: number) => Array.from({ length: count }, (_, i) => rec(ts, { sessionId: `${ts}-${i}` }));
    const records = [
      // The year before counts for nothing.
      ...on('2025-03-03T20:00:00Z', 50),
      ...on('2026-03-02T20:00:00Z', 12),
      // Already 3 March in Paris.
      ...on('2026-03-02T23:30:00Z', 1),
      ...on('2026-03-03T20:00:00Z', 10),
      ...on('2026-03-05T20:00:00Z', 30),
    ];
    const paris = { ...input, records, timeZone: PARIS };
    const found = buildRanged(paris, yearRange(2026, paris), undefined, { view: 'year' }).year!.kinds;
    // Days of 12, 11 and 30.
    expect(found.find(kind => kind.id === 'juggler')).toEqual({ id: 'juggler', value: 12 });
  });

  it('reads the tokens of subagents and the thinking of the year', () => {
    const records = [
      rec('2026-03-02T12:00:00Z', { output: 1000, thinking: 900 }),
      // More thinking than output counts as all of it.
      rec('2026-03-02T12:01:00Z', { cacheRead: 36_000, output: 1000, sidechain: true, thinking: 5000 }),
    ];
    const answer = buildRanged({ ...input, records }, range, undefined, { view: 'year' });
    expect(answer.usage.yearTotals![0]).toMatchObject({ output: 2000, subagentTokens: 40_000, thinking: 1900 });
    expect(answer.year!.kinds).toContainEqual({ id: 'deep-thinker', value: 95 });
    expect(answer.year!.kinds).toContainEqual({ id: 'conductor', value: 80 });
  });

  it('is answered to its view alone, without a filter option', () => {
    expect(Object.keys(year.usage).sort()).toEqual(['days', 'hours', 'projectList', 'yearByDay', 'yearTotals']);
    expect(buildRanged(input, range, undefined, { view: 'tokens' })).not.toHaveProperty('year.kinds');
  });
});
