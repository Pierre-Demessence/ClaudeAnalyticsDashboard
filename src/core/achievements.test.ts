// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { TrackId } from './achievements.ts';
import type { BlockedDay } from './blockedDays.ts';
import type { UsageRecord } from './types.ts';

import { buildAchievements, TRACKS } from './achievements.ts';
import { HOUR_MS } from './calibration.ts';
import { QUALITY_FORMAT } from './quality.ts';
import { addDays } from './range.ts';
import { indexOf } from './recordIndex.ts';
import { streaks } from './streaks.ts';

const UTC = 'UTC';
const MINUTE_MS = 60_000;

let made = 0;

/** A call at noon UTC on 1 March 2026 unless it says otherwise, without any token. */
function call(over: Partial<UsageRecord> = {}): UsageRecord {
  made++;
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, format: QUALITY_FORMAT, input: 0, key: `call-${made}`, model: 'claude-sonnet-5', output: 0, project: 'p', ts: '2026-03-01T12:00:00Z', ...over };
}

/** Noon UTC, `n` days after 1 March 2026. */
const noon = (n: number) => `${addDays('2026-03-01', n)}T12:00:00Z`;

const many = (count: number, over: (n: number) => Partial<UsageRecord>) => Array.from({ length: count }, (_, n) => call(over(n)));

function tracksOf(records: readonly UsageRecord[], blocked: readonly BlockedDay[] = [], timeZone = UTC) {
  return buildAchievements(indexOf(records), blocked, timeZone).tracks;
}

function track(id: TrackId, records: readonly UsageRecord[], blocked: readonly BlockedDay[] = [], timeZone = UTC) {
  return tracksOf(records, blocked, timeZone).find(found => found.id === id);
}

/** One conversation active for `ms`, in gaps short of the idle one. */
function conversationOf(ms: number): UsageRecord[] {
  const start = Date.parse('2026-03-01T12:00:00Z');
  const step = 10 * MINUTE_MS;
  const times = Array.from({ length: Math.ceil(ms / step) }, (_, n) => n * step).concat(ms);
  return times.map(at => call({ sessionId: 's', ts: new Date(start + at).toISOString() }));
}

/** Calls that give a track the figure `n`, and how much one step under or over its first goal is. */
const FIGURES: Record<TrackId, { records: (n: number) => UsageRecord[]; step?: number }> = {
  activeDays: { records: n => many(n, i => ({ ts: noon(2 * i) })) },
  conversationHours: { records: conversationOf, step: MINUTE_MS },
  conversations: { records: n => many(n, i => ({ sessionId: `s${i}` })) },
  dayTokens: { records: n => [call({ output: n })] },
  linesAdded: { records: n => [call({ linesAdded: n })] },
  // A call at midday makes the track exist at 0 nights.
  nights: { records: n => [...many(n, i => ({ ts: `${addDays('2026-03-01', i)}T01:00:00Z` })), call({ ts: noon(30) })] },
  projects: { records: n => many(n, i => ({ cwd: `/work/p${i}` })) },
  prompts: { records: n => many(n, i => ({ promptId: `q${i}` })) },
  streak: { records: n => many(n, i => ({ ts: noon(i) })) },
  tokens: { records: n => [call({ input: n })] },
  toolCalls: { records: n => [call({ tools: { Read: n - 1, Skill: 1 } })] },
};

describe('a track at its first goal', () => {
  it.each(TRACKS)('$id is reached at the goal, not one step under', ({ id, goals }) => {
    const { records, step = 1 } = FIGURES[id];
    const [goal] = goals;
    expect(track(id, records(goal - step))).toMatchObject({ tier: 0, value: goal - step });
    expect(track(id, records(goal - step))).not.toHaveProperty('since');
    expect(track(id, records(goal))).toMatchObject({ tier: 1, value: goal });
    expect(track(id, records(goal + step))).toMatchObject({ tier: 1, value: goal + step });
  });
});

describe('buildAchievements', () => {
  it('lists every track in its order, and none without a call', () => {
    expect(tracksOf([call()]).map(found => found.id)).toEqual(TRACKS.map(({ id }) => id));
    expect(buildAchievements(indexOf([]), [], UTC)).toEqual({ tracks: [] });
  });

  it('dates a tier with the day the figure reached it', () => {
    const records = [call({ input: 60e6, ts: noon(0) }), call({ input: 60e6, ts: noon(1) }), call({ input: 1e6, ts: noon(2) })];
    expect(track('tokens', records)).toEqual({ id: 'tokens', since: addDays('2026-03-01', 1), tier: 1, value: 121e6 });
    // The largest day, the first of equals reaching the tier.
    expect(track('dayTokens', records)).toEqual({ id: 'dayTokens', since: '2026-03-01', tier: 1, value: 60e6 });
    expect(track('activeDays', many(31, i => ({ ts: noon(i) })))).toEqual({ id: 'activeDays', since: addDays('2026-03-01', 29), tier: 2, value: 31 });
  });

  it('counts the last tier once, past its goal', () => {
    expect(track('tokens', [call({ input: 2e12 })])).toMatchObject({ tier: 5, value: 2e12 });
  });

  it('adds up every kind of token', () => {
    expect(track('tokens', [call({ cacheRead: 1, cacheWrite1h: 2, cacheWrite5m: 3, input: 4, output: 5 })])!.value).toBe(15);
  });

  it('counts a night once, by the local hour', () => {
    const records = [call({ ts: '2026-03-01T23:30:00Z' }), call({ ts: '2026-03-02T00:30:00Z' }), call({ ts: '2026-03-02T05:00:00Z' })];
    expect(track('nights', records)!.value).toBe(1);
    // In Paris the first two are 00:30 and 01:30 on 2 March, and the third 06:00.
    expect(track('nights', records, [], 'Europe/Paris')).toEqual({ id: 'nights', since: '2026-03-02', tier: 1, value: 1 });
  });

  it('leaves out of a conversation the gaps longer than the idle one, and takes the longest', () => {
    const at = (sessionId: string, time: string) => call({ sessionId, ts: `2026-03-01T${time}:00Z` });
    const records = [at('a', '10:00'), at('a', '10:15'), at('a', '11:00'), at('a', '11:01'), at('b', '11:02'), at('b', '11:07')];
    expect(track('conversationHours', records)!.value).toBe(16 * MINUTE_MS);
    expect(track('conversations', records)!.value).toBe(2);
    expect(track('conversationHours', conversationOf(2 * HOUR_MS))).toMatchObject({ tier: 2, value: 2 * HOUR_MS });
  });

  it('counts only the prompts the user started', () => {
    const records = [call({ promptId: 'a' }), call({ promptId: 'a' }), call({ auto: true, promptId: 'b' }), call({ promptId: 'c', sidechain: true })];
    expect(track('prompts', records)!.value).toBe(1);
  });

  it('sums prompts and lines over the calls that have them, and leaves both out without any', () => {
    const old = call({ format: QUALITY_FORMAT - 1, linesAdded: 5, promptId: 'a' });
    expect(track('prompts', [old])).toBeUndefined();
    expect(track('linesAdded', [old])).toBeUndefined();
    const both = [old, call({ linesAdded: 7, promptId: 'b' })];
    expect(track('prompts', both)!.value).toBe(1);
    expect(track('linesAdded', both)!.value).toBe(7);
  });

  it('carries the streak over a day the weekly limit took, as Activity does', () => {
    const records = [0, 1, 3].map(n => call({ ts: noon(n) }));
    const blocked = [{ day: '2026-03-03', until: '2026-03-03T20:00:00Z' }];
    // Built without the blocked day first: the streak follows the blocked days without a new call.
    expect(track('streak', records)).toEqual({ id: 'streak', tier: 0, value: 2 });
    expect(track('streak', records, blocked)).toEqual({ id: 'streak', since: '2026-03-03', tier: 1, value: 4 });
    const days = ['2026-03-01', '2026-03-02', '2026-03-04'];
    expect(streaks(days, blocked, { now: Date.parse(noon(3)), timeZone: UTC }).longest!.days).toBe(4);
  });

  it('dates a streak tier in the first run that reached it, and keeps the longest run as the figure', () => {
    const records = [0, 1, 2, 10, 11, 12, 13].map(n => call({ ts: noon(n) }));
    expect(track('streak', records)).toEqual({ id: 'streak', since: '2026-03-03', tier: 1, value: 4 });
  });

  it('counts each time zone on its own over one index', () => {
    // 00:30 in Paris is a night; 23:30 in UTC is not.
    const index = indexOf([call({ ts: '2026-03-01T23:30:00Z' }), call()]);
    const nights = (timeZone: string) => buildAchievements(index, [], timeZone).tracks.find(found => found.id === 'nights')!.value;
    expect([nights(UTC), nights('Europe/Paris'), nights(UTC)]).toEqual([0, 1, 0]);
  });

  it('counts anew when calls are added', () => {
    const records = [call({ input: 1 })];
    expect(track('tokens', records)!.value).toBe(1);
    records.push(call({ input: 2, ts: noon(1) }));
    expect(track('tokens', records)!.value).toBe(3);
  });
});
