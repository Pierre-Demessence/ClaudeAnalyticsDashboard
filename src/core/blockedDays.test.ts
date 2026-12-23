import { describe, expect, it } from 'vitest';

import type { ApiEvent, Snapshot, UsageRecord } from './types.ts';

import { blockedDays } from './blockedDays.ts';
import { createRecordIndex } from './recordIndex.ts';
import { windowParts } from './restarts.ts';

/** Wednesday 21 Oct 2026, 22:00 in Paris. */
const RESET = '2026-10-21T20:00:00.000Z';
const NOW = Date.parse('2026-10-25T12:00:00Z');

const read = (ts: string, weekly: number): Snapshot => ({ source: 'endpoint', ts, weekly, weeklyResetsAt: RESET });
const hit = (ts: string, extra: Partial<ApiEvent> = {}): ApiEvent => ({ key: ts, kind: 'limit', limitType: 'seven_day', resetsAt: RESET, ts, ...extra });

const call = (ts: string): UsageRecord => ({ cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 1, key: ts, model: 'claude-opus-5-5', output: 1, project: 'p', sessionId: 's', ts });

interface Case {
  /** The times of the calls. */
  calls?: string[];
  hits?: ApiEvent[];
  now?: number;
  readings?: Snapshot[];
  timeZone?: string;
}

function blocked({ calls = [], hits = [], now = NOW, readings = [], timeZone = 'Europe/Paris' }: Case) {
  const resets = readings.length > 0 ? [Date.parse(RESET)] : [];
  return blockedDays({ hits, index: createRecordIndex(calls.map(call)), now, parts: windowParts(readings, []), resets, timeZone });
}
const daysOf = (input: Case) => blocked(input).map(({ day }) => day);

describe('blockedDays', () => {
  it('counts the reset day when only its evening was free', () => {
    expect(blocked({ calls: ['2026-10-20T12:20:00Z'], hits: [hit('2026-10-20T12:26:00Z')] })).toEqual([{ day: '2026-10-21', until: RESET }]);
  });

  it('needs 18 blocked hours', () => {
    const until = (resetsAt: string) => daysOf({ hits: [hit('2026-10-20T12:26:00Z', { resetsAt })] });
    expect(until('2026-10-21T16:00:00Z')).toEqual(['2026-10-21']);
    expect(until('2026-10-21T15:59:00Z')).toEqual([]);
  });

  it('counts every full day before the reset', () => {
    expect(daysOf({ hits: [hit('2026-10-18T12:00:00Z')] })).toEqual(['2026-10-19', '2026-10-20', '2026-10-21']);
  });

  it('ends at a call, which an upgrade or extra usage let through, until the next hit', () => {
    const hits = [hit('2026-10-18T12:00:00Z')];
    expect(daysOf({ calls: ['2026-10-18T13:00:00Z'], hits })).toEqual([]);
    expect(daysOf({ calls: ['2026-10-20T09:00:00Z'], hits })).toEqual(['2026-10-19']);
    expect(daysOf({ calls: ['2026-10-18T13:00:00Z'], hits: [...hits, hit('2026-10-19T20:00:00Z')] })).toEqual(['2026-10-20', '2026-10-21']);
  });

  it('holds over a call still in flight at the hit, but never on a day with one', () => {
    expect(daysOf({ calls: ['2026-10-18T12:05:00Z'], hits: [hit('2026-10-18T12:00:00Z')] })).toEqual(['2026-10-19', '2026-10-20', '2026-10-21']);
    // The hit is 5 minutes before midnight in Paris: the call lands on the 19th.
    expect(daysOf({ calls: ['2026-10-18T22:02:00Z'], hits: [hit('2026-10-18T21:55:00Z')] })).toEqual(['2026-10-20', '2026-10-21']);
  });

  it('reads the limit from a reading at 100 %, not from one just under it', () => {
    expect(daysOf({ readings: [read('2026-10-20T12:00:00Z', 100), read('2026-10-21T08:00:00Z', 100)] })).toEqual(['2026-10-21']);
    expect(daysOf({ readings: [read('2026-10-18T12:00:00Z', 99)] })).toEqual([]);
  });

  it('holds from a hit whose readings stopped short of 100 %', () => {
    expect(daysOf({ hits: [hit('2026-10-20T12:26:00Z')], readings: [read('2026-10-20T12:30:00Z', 99)] })).toEqual(['2026-10-21']);
  });

  it('ends at a restart or a credit before the reset', () => {
    for (const after of [0, 60]) {
      const readings = [read('2026-10-18T12:00:00Z', 100), read('2026-10-20T08:00:00Z', after)];
      expect(blocked({ readings }), `to ${after} %`).toEqual([{ day: '2026-10-19', until: '2026-10-20T08:00:00.000Z' }]);
    }
  });

  it('leaves out the 5-hour limit and the weekly limit of one model', () => {
    for (const limitType of ['five_hour', 'seven_day_opus', undefined])
      expect(daysOf({ hits: [hit('2026-10-18T12:00:00Z', { limitType })] }), String(limitType)).toEqual([]);
  });

  it('takes the reset of a hit that names none from the readings, and skips the hit without any', () => {
    const hits = [hit('2026-10-20T12:26:00Z', { resetsAt: undefined })];
    expect(daysOf({ hits, readings: [read('2026-10-16T12:00:00Z', 50)] })).toEqual(['2026-10-21']);
    expect(daysOf({ hits })).toEqual([]);
  });

  it('counts today as soon as its block is known, never a day to come', () => {
    expect(daysOf({ hits: [hit('2026-10-18T12:00:00Z')], now: Date.parse('2026-10-20T07:00:00Z') })).toEqual(['2026-10-19', '2026-10-20']);
  });

  it('follows the local day', () => {
    // In New York the hit is at 23:00 on the 19th and the reset at 16:00 on the 21st.
    expect(daysOf({ hits: [hit('2026-10-20T03:00:00Z')], timeZone: 'America/New_York' })).toEqual(['2026-10-20']);
  });
});
