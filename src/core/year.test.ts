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
import { callYears, openingYear, userKind, yearRange } from './year.ts';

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

describe('userKind', () => {
  const tokens = (amount: number) => ({ cacheRead: amount, cacheWrite: 0, input: 0, output: 0 });
  /** 100 tokens spread over the weekday hours given, the rest on a Wednesday afternoon. */
  const hours = (...at: [string, number][]): UsageQueryRow[] => {
    const rows = at.map(([bucket, amount]) => ({ bucket, ...tokens(amount) }));
    return [...rows, { bucket: '2-14', ...tokens(100 - at.reduce((sum, [, amount]) => sum + amount, 0)) }];
  };
  const models = (opus: number): UsageQueryRow[] => [{ key: 'claude-opus-5-5', ...tokens(opus) }, { key: 'claude-sonnet-5-5', ...tokens(100 - opus) }];
  const kind = (figures: Partial<KindFigures>) => userKind({ hours: hours(), longestConversationMs: 0, models: models(50), projects: 1, ...figures });

  it.each<[string, Partial<KindFigures>, Partial<KindFigures>]>([
    ['night-owl', { hours: hours(['0-00', 10], ['3-04', 15]) }, { hours: hours(['0-00', 24], ['0-05', 1]) }],
    ['early-bird', { hours: hours(['0-05', 10], ['3-08', 15]) }, { hours: hours(['0-05', 24], ['0-09', 1]) }],
    ['weekender', { hours: hours(['5-12', 30], ['6-12', 10]) }, { hours: hours(['5-12', 39], ['4-12', 1]) }],
    ['marathoner', { longestConversationMs: 8 * HOUR_MS }, { longestConversationMs: 8 * HOUR_MS - 1 }],
    ['explorer', { projects: 20 }, { projects: 19 }],
    ['one-model', { models: models(80) }, { models: models(79) }],
  ])('names %s at its threshold, and not under it', (name, at, under) => {
    expect(kind(at)).toBe(name);
    expect(kind(under)).toBeUndefined();
  });

  it('takes the first rule that holds', () => {
    const all: Partial<KindFigures> = { hours: hours(['5-00', 40], ['6-05', 30]), longestConversationMs: 9 * HOUR_MS, models: models(100), projects: 30 };
    expect(kind(all)).toBe('night-owl');
    expect(kind({ ...all, hours: hours(['6-05', 40]) })).toBe('early-bird');
    expect(kind({ ...all, hours: hours(['6-12', 40]) })).toBe('weekender');
    expect(kind({ ...all, hours: hours() })).toBe('marathoner');
    expect(kind({ ...all, hours: hours(), longestConversationMs: 0 })).toBe('explorer');
    expect(kind({ ...all, hours: hours(), longestConversationMs: 0, projects: 1 })).toBe('one-model');
  });

  it('names none without a token', () => {
    expect(userKind({ hours: [], longestConversationMs: 0, models: [], projects: 0 })).toBeUndefined();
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
    records: [
      // One conversation across New Year: only its part of 2026 counts.
      rec('2025-12-31T23:50:00Z'),
      rec('2026-01-01T00:00:00Z'),
      rec('2026-01-01T00:10:00Z'),
      rec('2026-03-05T10:00:00Z', { cwd: 'S:\\Dev\\tool', model: 'claude-sonnet-5-5', sessionId: 't' }),
      rec('2026-12-09T11:00:00Z', { sessionId: 'u' }),
      rec('2026-12-09T11:05:00Z', { sessionId: 'u' }),
    ],
    snapshots: [],
    timeZone: 'UTC',
    titles: {},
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
    // 2 of its 5 calls run between midnight and 5.
    expect(year.year!.kind).toBe('night-owl');
  });

  it('is answered to its view alone, without a filter option', () => {
    expect(Object.keys(year.usage).sort()).toEqual(['days', 'hours', 'projectList', 'yearByDay', 'yearTotals']);
    expect(buildRanged(input, range, undefined, { view: 'tokens' })).not.toHaveProperty('year.kind');
  });
});
