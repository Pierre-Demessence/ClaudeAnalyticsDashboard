import { describe, expect, it } from 'vitest';

import type { Snapshot, UsageRecord } from './types.ts';

import { DAY_MS } from './calibration.ts';
import { createRecordIndex } from './recordIndex.ts';
import { recordWeekStarts, snapResets, weekBucketer, weekStarter, weekStartFor, weekValidUntil } from './weekWindows.ts';

describe('snapResets', () => {
  const reading = (ts: string, weeklyResetsAt: string): Snapshot => ({ source: 'endpoint', ts, weekly: 10, weeklyResetsAt });

  it('gives a reset time up to 2 minutes off the one of its window\'s first reading', () => {
    const readings = [
      reading('2026-10-08T10:00:00Z', '2026-10-14T20:00:00.000Z'),
      reading('2026-10-09T10:00:00Z', '2026-10-14T20:01:00.000Z'),
      reading('2026-10-10T10:00:00Z', '2026-10-14T19:58:00.000Z'),
      reading('2026-10-15T10:00:00Z', '2026-10-21T20:01:00.000Z'),
      reading('2026-10-16T10:00:00Z', '2026-10-21T20:00:00.000Z'),
    ];
    expect(snapResets(readings).map(s => s.weeklyResetsAt)).toEqual([
      '2026-10-14T20:00:00.000Z',
      '2026-10-14T20:00:00.000Z',
      '2026-10-14T20:00:00.000Z',
      '2026-10-21T20:01:00.000Z',
      '2026-10-21T20:01:00.000Z',
    ]);
  });

  it('keeps a reset time 3 minutes off apart', () => {
    const readings = [reading('2026-10-08T10:00:00Z', '2026-10-14T20:00:00.000Z'), reading('2026-10-09T10:00:00Z', '2026-10-14T20:03:00.000Z')];
    expect(snapResets(readings).map(s => s.weeklyResetsAt)).toEqual(['2026-10-14T20:00:00.000Z', '2026-10-14T20:03:00.000Z']);
  });

  it('writes the reset time as the first reading did, and leaves the other readings as they are', () => {
    const readings = [reading('2026-10-08T10:00:00Z', '2026-10-14T20:00:00Z'), reading('2026-10-09T10:00:00Z', '2026-10-14T20:00:00.000Z')];
    const snapped = snapResets(readings);
    expect(snapped.map(s => s.weeklyResetsAt)).toEqual(['2026-10-14T20:00:00Z', '2026-10-14T20:00:00Z']);
    expect(snapped[0]).toBe(readings[0]);
    expect(readings[1]!.weeklyResetsAt).toBe('2026-10-14T20:00:00.000Z');
  });
});

describe('weekStartFor', () => {
  const h = 3_600_000;
  // The reset moved from Wednesday 20:00 to Thursday 08:00 between two weeks.
  const resets = [Date.parse('2026-10-07T20:00:00Z'), Date.parse('2026-10-15T08:00:00Z')];

  it('uses the window of the next reset', () => {
    expect(weekStartFor(Date.parse('2026-10-05T00:00:00Z'), resets)).toBe(resets[0]! - 7 * DAY_MS);
    expect(weekStartFor(Date.parse('2026-10-10T00:00:00Z'), resets)).toBe(resets[1]! - 7 * DAY_MS);
  });

  it('steps back whole weeks before the first reading and forward after the last', () => {
    expect(weekStartFor(Date.parse('2026-09-25T00:00:00Z'), resets)).toBe(resets[0]! - 14 * DAY_MS);
    expect(weekStartFor(resets[1]! + h, resets)).toBe(resets[1]);
  });
});

describe('without readings', () => {
  const sunday = Date.parse('2026-10-18T23:00:00Z');

  it('starts the week on local Monday 00:00', () => {
    // Sunday 23:00 UTC is already Monday 01:00 in Paris.
    expect(weekStarter([], 'Europe/Paris')(sunday)).toBe(Date.parse('2026-10-18T22:00:00Z'));
    expect(weekStarter([], 'UTC')(sunday)).toBe(Date.parse('2026-10-12T00:00:00Z'));
  });

  it('labels the week by its Monday, and a window by its start once readings exist', () => {
    expect(weekBucketer([], 'UTC')(sunday)).toBe('2026-10-12');
    expect(weekBucketer([Date.parse('2026-10-22T07:00:00Z')], 'UTC')(sunday)).toBe('2026-10-15T07:00:00.000Z');
  });
});

describe('weekValidUntil', () => {
  const resets = [Date.parse('2026-10-14T20:00:00Z'), Date.parse('2026-10-21T22:00:00Z')];

  it('ends where the window holding the time ends', () => {
    const ms = Date.parse('2026-10-12T09:00:00Z');
    expect(weekValidUntil(ms, resets)).toBe(resets[0]);
    // The second reset moved the windows 2 hours: the one holding the first reset's time ends at its own end.
    expect(weekValidUntil(Date.parse('2026-10-14T20:00:00Z'), resets)).toBe(Date.parse('2026-10-14T22:00:00Z'));
  });

  it('keeps the window of every time up to it, even where a moved reset overlaps windows', () => {
    const start = (ms: number) => weekStartFor(ms, resets);
    for (let ms = Date.parse('2026-10-01T00:00:00Z'); ms < Date.parse('2026-11-10T00:00:00Z'); ms += 37 * 60_000) {
      const until = weekValidUntil(ms, resets);
      expect(until).toBeGreaterThan(ms);
      expect(start(until - 1)).toBe(start(ms));
      expect(start(Math.floor((ms + until) / 2))).toBe(start(ms));
    }
  });

  it('is only the next instant before any reading', () => {
    expect(weekValidUntil(1000, [])).toBe(1001);
  });
});

describe('recordWeekStarts', () => {
  const rec = (ts: string): UsageRecord => ({ cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: ts, model: 'claude-opus-5-5', output: 1, project: 'p', ts });
  const days = Array.from({ length: 70 }, (_, i) => rec(new Date(Date.UTC(2026, 9, 1) + i * 23 * 3_600_000).toISOString()));

  it.each([
    ['readings that moved their reset', [Date.parse('2026-10-14T20:00:00Z'), Date.parse('2026-10-21T22:00:00Z'), Date.parse('2026-10-28T22:00:00Z')]],
    ['one reading', [Date.parse('2026-10-14T20:00:00Z')]],
    ['no reading, local Mondays', []],
  ])('is the set of the starts of each record, with %s', (_, resets) => {
    const startOf = weekStarter(resets, 'Europe/Paris');
    expect(recordWeekStarts(createRecordIndex(days), resets, 'Europe/Paris')).toEqual(new Set(days.map(r => startOf(Date.parse(r.ts)))));
  });

  it('has no start without records', () => {
    expect(recordWeekStarts(createRecordIndex([]), [1000], 'UTC').size).toBe(0);
  });
});
