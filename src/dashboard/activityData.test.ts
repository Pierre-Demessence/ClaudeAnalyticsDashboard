import { describe, expect, it } from 'vitest';

import type { RangeContext } from '@/core/range';
import type { UsageQueryRow } from '@/core/usageQuery';

import { activityStats, hourGrid, streaks, yearCalendar } from '@/dashboard/activityData';

/** Wednesday 9 Dec 2026. */
const ctx: RangeContext = { now: Date.parse('2026-12-09T12:00:00Z'), resets: [], timeZone: 'UTC' };
/** Monday 30 Nov to Sunday 13 Dec: two weeks, of which 10 days are up to today. */
const range = { from: Date.parse('2026-11-30T00:00:00Z'), to: Date.parse('2026-12-14T00:00:00Z') };

const day = (bucket: string, input = 1): UsageQueryRow => ({ bucket, calls: 1, input });
const stats = (days: UsageQueryRow[], hours: UsageQueryRow[] = []) => activityStats(days, hourGrid(hours, range, ctx), range, ctx);

describe('hourGrid', () => {
  it('divides each weekday hour\'s tokens by the number of that weekday in the range up to today', () => {
    // Two Mondays, but one Thursday: the second is after today.
    const grid = hourGrid([{ bucket: '0-14', cacheRead: 40, cacheWrite: 30, input: 20, output: 10 }, { bucket: '3-09', output: 30 }], range, ctx);
    expect(grid).toHaveLength(7);
    expect(grid[0]).toHaveLength(24);
    expect(grid[0]![14]).toBe(50);
    expect(grid[3]![9]).toBe(30);
    expect(grid[1]!.every(value => value === 0)).toBe(true);
  });
});

describe('activityStats', () => {
  it('counts the active days of the range against its days up to today', () => {
    const { activeDays, rangeDays } = stats([day('2026-11-29'), day('2026-11-30'), day('2026-12-02'), day('2026-12-09')]);
    expect([activeDays, rangeDays]).toEqual([3, 10]);
  });

  it('takes the busiest day of the range, the latest of equals', () => {
    expect(stats([day('2026-11-20', 900), day('2026-12-01', 500), day('2026-12-03', 500), day('2026-12-04', 2)]).busiestDay).toEqual({ amount: 500, day: '2026-12-03' });
    expect(stats([day('2026-11-20', 900)]).busiestDay).toBeUndefined();
  });

  it('names the weekday hour with the highest average', () => {
    // Monday's 80 tokens over two Mondays are less than Thursday's 50 over one.
    const { busiestHour } = stats([], [{ bucket: '0-10', input: 80 }, { bucket: '3-14', input: 50 }]);
    expect(busiestHour).toEqual({ hour: 14, weekday: 3 });
    expect(stats([]).busiestHour).toBeUndefined();
  });

  it('counts the current streak up to today, or up to yesterday while today has no call', () => {
    const before = [day('2026-12-06'), day('2026-12-07'), day('2026-12-08')];
    expect(stats(before).current).toEqual({ days: 3, from: '2026-12-06', to: '2026-12-08' });
    expect(stats([...before, day('2026-12-09')]).current).toEqual({ days: 4, from: '2026-12-06', to: '2026-12-09' });
    expect(stats([day('2026-12-06'), day('2026-12-07')]).current).toBeUndefined();
  });

  it('takes the longest streak of all the stored days, the latest of equals, across a month\'s end', () => {
    const rows = ['2026-08-30', '2026-08-31', '2026-09-01', '2026-10-10', '2026-10-11', '2026-10-12', '2026-12-09'].map(bucket => day(bucket));
    expect(stats(rows).longest).toEqual({ days: 3, from: '2026-10-10', to: '2026-10-12' });
    expect(stats([]).longest).toBeUndefined();
  });
});

describe('streaks', () => {
  const over = (days: string[], ...blocked: string[]) => streaks(days, blocked.map(day => ({ day, until: `${day}T20:00:00Z` })), ctx);

  it('goes on over the days the weekly limit took, and counts them', () => {
    const days = ['2026-12-04', '2026-12-05', '2026-12-08', '2026-12-09'];
    expect(over(days).current).toEqual({ days: 2, from: '2026-12-08', to: '2026-12-09' });
    expect(over(days, '2026-12-06', '2026-12-07')).toEqual({ current: { days: 6, from: '2026-12-04', to: '2026-12-09' }, longest: { days: 6, from: '2026-12-04', to: '2026-12-09' } });
    expect(over(days, '2026-12-06').current?.days).toBe(2);
  });

  it('stays current while the limit still holds', () => {
    expect(over(['2026-12-06', '2026-12-07'], '2026-12-08', '2026-12-09').current).toEqual({ days: 4, from: '2026-12-06', to: '2026-12-09' });
  });

  it('never starts on a blocked day', () => {
    expect(over([], '2026-12-08')).toEqual({ current: undefined, longest: undefined });
    expect(over(['2026-12-09'], '2026-12-08').current?.days).toBe(1);
  });
});

describe('yearCalendar', () => {
  it('holds the 12 months to today in weeks from Monday', () => {
    const calendar = yearCalendar([day('2025-12-09', 100), day('2025-12-10', 5), day('2026-12-09', 7)], ctx);
    // 10 Dec 2025 is a Wednesday: two blanks come before it.
    expect(calendar.cells.slice(0, 3)).toEqual([undefined, undefined, { amount: 5, day: '2025-12-10' }]);
    expect(calendar.cells).toHaveLength(2 + 365);
    expect(calendar.cells.at(-1)).toEqual({ amount: 7, day: '2026-12-09' });
    expect(calendar.weeks).toBe(53);
    expect(calendar.total).toBe(12);
    // Stored days go back further than the calendar: the total is not "since" a day.
    expect(calendar.since).toBeUndefined();
  });

  it('says until when the weekly limit took a day', () => {
    const { cells } = yearCalendar([day('2026-12-09', 7)], ctx, 'tokens', [{ day: '2026-12-08', until: '2026-12-08T20:00:00Z' }]);
    expect(cells.slice(-2)).toEqual([{ amount: 0, blockedUntil: '2026-12-08T20:00:00Z', day: '2026-12-08' }, { amount: 7, day: '2026-12-09' }]);
  });

  it('dates the total from the first stored day when the calendar starts before it', () => {
    expect(yearCalendar([day('2026-09-04', 5), day('2026-09-06', 5)], ctx)).toMatchObject({ since: '2026-09-04', total: 10 });
    expect(yearCalendar([], ctx).since).toBeUndefined();
  });

  it('labels each month at the week holding its first day, and the first one only with room for it', () => {
    const { months } = yearCalendar([], ctx);
    expect(months.slice(0, 2)).toEqual([{ column: 0, day: '2025-12-10' }, { column: 3, day: '2026-01-01' }]);
    expect(months).toHaveLength(13);
    expect(months.at(-1)).toEqual({ column: 51, day: '2026-12-01' });
    // From 26 Dec, January starts in the second week: December's label would run into it.
    expect(yearCalendar([], { ...ctx, now: Date.parse('2026-12-25T12:00:00Z') }).months[0]).toEqual({ column: 1, day: '2026-01-01' });
  });
});
