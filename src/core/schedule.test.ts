import { describe, expect, it } from 'vitest';

import { DAY_MS, HOUR_MS, WEEK_MS } from './calibration.ts';
import { bucketOf, buildSchedule, dailyActivePaces, sliceHours, timeAfterActiveHours } from './schedule.ts';

const MINUTE_MS = 60_000;
/** Monday 2026-10-26, midnight UTC. */
const NOW = Date.parse('2026-10-26T00:00:00Z');
/** Local Wednesday (Monday = 0) at 10:00 and 11:00. */
const WED_10 = 2 * 24 + 10;
const WED_11 = WED_10 + 1;

/** One week of empty buckets with active minutes in some of them. */
function week(minutes: Record<number, number> = {}): Float64Array {
  const buckets = new Float64Array(168);
  for (const [bucket, value] of Object.entries(minutes))
    buckets[Number(bucket)] = value * MINUTE_MS;
  return buckets;
}

describe('bucketOf', () => {
  it('numbers the local weekday from Monday and the local hour', () => {
    expect(bucketOf(Date.parse('2026-10-19T00:30:00Z'), 'UTC')).toBe(0);
    expect(bucketOf(Date.parse('2026-10-25T23:59:00Z'), 'UTC')).toBe(167);
    // 22:30 UTC on Sunday is Monday 07:30 in Tokyo.
    expect(bucketOf(Date.parse('2026-10-25T22:30:00Z'), 'Asia/Tokyo')).toBe(7);
  });

  it('gives both runs of the hour repeated when the clocks go back the same bucket', () => {
    // Paris leaves summer time on Sunday 2026-10-25: 02:30 comes once in CEST, once in CET.
    expect(bucketOf(Date.parse('2026-10-25T00:30:00Z'), 'Europe/Paris')).toBe(6 * 24 + 2);
    expect(bucketOf(Date.parse('2026-10-25T01:30:00Z'), 'Europe/Paris')).toBe(6 * 24 + 2);
  });
});

describe('buildSchedule', () => {
  const at = (iso: string) => Date.parse(iso);

  it('has no profile with under 3 whole weeks of history', () => {
    expect(buildSchedule([NOW - DAY_MS], NOW, 'UTC', NOW - 3 * WEEK_MS + 1)).toBeUndefined();
    expect(buildSchedule([NOW - DAY_MS], NOW, 'UTC', NOW - 3 * WEEK_MS)?.weeks).toHaveLength(3);
  });

  it('keeps at most 8 weeks', () => {
    expect(buildSchedule([], NOW, 'UTC', NOW - 20 * WEEK_MS)?.weeks).toHaveLength(8);
  });

  it('gives each gap to the bucket and week of the message that ends it, idle gaps left out', () => {
    const times = [
      // Last week: 10:50 to 11:05 credits 10 minutes to 10:00 and 5 to 11:00; the 30-minute pause is idle.
      at('2026-10-21T10:50:00Z'),
      at('2026-10-21T11:00:00Z'),
      at('2026-10-21T11:05:00Z'),
      at('2026-10-21T11:35:00Z'),
      // Three weeks back: 4 minutes at 10:00.
      at('2026-10-07T10:00:00Z'),
      at('2026-10-07T10:04:00Z'),
    ].sort((a, b) => a - b);
    const schedule = buildSchedule(times, NOW, 'UTC', NOW - 3 * WEEK_MS)!;
    expect(schedule.weeks[0]![WED_10]).toBe(0);
    expect(schedule.weeks[0]![WED_11]).toBe(15 * MINUTE_MS);
    expect(schedule.weeks[1]!.every(ms => ms === 0)).toBe(true);
    expect(schedule.weeks[2]![WED_10]).toBe(4 * MINUTE_MS);
  });

  it('leaves out messages at or after now', () => {
    const schedule = buildSchedule([NOW - 5 * MINUTE_MS, NOW, NOW + 5 * MINUTE_MS], NOW, 'UTC', NOW - 3 * WEEK_MS)!;
    expect(schedule.weeks.every(week => week.every(ms => ms === 0))).toBe(true);
  });

  it('counts the gap from a message before the oldest week', () => {
    const start = NOW - 3 * WEEK_MS;
    const schedule = buildSchedule([start - 5 * MINUTE_MS, start + 5 * MINUTE_MS], NOW, 'UTC', start)!;
    expect(schedule.weeks[2]![0]).toBe(10 * MINUTE_MS);
  });
});

describe('sliceHours', () => {
  const schedule = { timeZone: 'UTC', weeks: [week({ [WED_10]: 60 }), week(), week({ [WED_10]: 30, [WED_11]: 12 })] };
  const wednesday = Date.parse('2026-10-28T00:00:00Z');

  it('sums each week\'s buckets in the slice, the partial hours pro-rata', () => {
    const hours = sliceHours(schedule, wednesday + 10.5 * HOUR_MS, wednesday + 11.5 * HOUR_MS);
    expect(hours[0]).toBeCloseTo(0.5);
    expect(hours[1]).toBe(0);
    expect(hours[2]).toBeCloseTo(0.25 + 0.1);
  });

  it('counts the hour repeated when the clocks go back twice', () => {
    const paris = { timeZone: 'Europe/Paris', weeks: [week({ [6 * 24 + 2]: 30 })] };
    // 00:00–02:00 UTC is 02:00–03:00 summer time, then 02:00–03:00 again.
    expect(sliceHours(paris, Date.parse('2026-10-25T00:00:00Z'), Date.parse('2026-10-25T02:00:00Z'))).toEqual([1]);
  });
});

describe('timeAfterActiveHours', () => {
  // A mean of 30 active minutes at 10:00 on Wednesdays.
  const schedule = { timeZone: 'UTC', weeks: [week({ [WED_10]: 60 }), week()] };
  const wednesday = Date.parse('2026-10-28T00:00:00Z');

  it('walks the mean week forward until it has added the hours', () => {
    expect(timeAfterActiveHours(schedule, wednesday, wednesday + DAY_MS, 0.25)).toBe(wednesday + 10.5 * HOUR_MS);
  });

  it('carries what is left across buckets', () => {
    const twoHours = { timeZone: 'UTC', weeks: [week({ [WED_10]: 30, [WED_11]: 60 })] };
    // 30 minutes during 10:00, then the remaining 15 at 11:00's full rate.
    expect(timeAfterActiveHours(twoHours, wednesday, wednesday + DAY_MS, 0.75)).toBe(wednesday + 11.25 * HOUR_MS);
  });

  it('gives nothing when the hours are not reached before the end', () => {
    expect(timeAfterActiveHours(schedule, wednesday, wednesday + DAY_MS, 1)).toBeUndefined();
  });
});

describe('the active hours of a usage offer', () => {
  const schedule = { timeZone: 'UTC', weeks: [week({ [WED_10]: 60, [WED_11]: 60 })] };
  const wednesday = Date.parse('2026-10-28T00:00:00Z');
  // Its end falls inside a 15-minute slot.
  const offers = [{ from: wednesday, multiplier: 2, to: wednesday + 10.6 * HOUR_MS }];

  it('count at half in a slice, on each side of its end', () => {
    expect(sliceHours(schedule, wednesday, wednesday + DAY_MS, offers)[0]).toBeCloseTo(0.3 + 1.4);
    expect(sliceHours(schedule, wednesday, wednesday + DAY_MS, [])[0]).toBeCloseTo(2);
  });

  it('take twice as long to add up', () => {
    const after = (hours: number) => (timeAfterActiveHours(schedule, wednesday, wednesday + DAY_MS, hours, offers)! - wednesday) / HOUR_MS;
    expect(after(0.25)).toBeCloseTo(10.5);
    expect(after(0.3 + 0.1)).toBeCloseTo(10.7);
    expect(after(1.5)).toBeCloseTo(11.8);
    expect(timeAfterActiveHours(schedule, wednesday, wednesday + DAY_MS, 1.8, offers)).toBeUndefined();
  });
});

describe('dailyActivePaces', () => {
  it('divides each day\'s cost by its active hours and leaves out days with under 15 active minutes', () => {
    const day = Date.parse('2026-10-20T10:00:00Z');
    // 20 active minutes for $6 after a 30-minute pause; the next day has 20 seconds, the one after a single message.
    const times = [day - 30 * MINUTE_MS, day, day + 10 * MINUTE_MS, day + 20 * MINUTE_MS, day + DAY_MS, day + DAY_MS + 20_000, day + 2 * DAY_MS];
    const paces = dailyActivePaces(times, [0, 1, 2, 3, 5, 5, 5], day - DAY_MS, day + 3 * DAY_MS, 'UTC');
    expect([...paces.keys()]).toEqual(['2026-10-20']);
    expect(paces.get('2026-10-20')).toBeCloseTo(18);
  });
});
