import type { BlockedDay } from '@/core/blockedDays';
import type { Range, RangeContext } from '@/core/range';
import type { UsageQueryRow } from '@/core/usageQuery';
import type { Metric } from '@/dashboard/usageData';

import { dayKey } from '@/core/aggregate';
import { addDays, resolveRange } from '@/core/range';
import { formatWeekday } from '@/dashboard/format';
import { amountOf, bucketStarts } from '@/dashboard/usageData';

/** Monday first, as the hour grid's rows and the calendar's run; 5 Jan 2026 is a Monday. */
export const WEEKDAYS = Array.from({ length: 7 }, (_, i) => formatWeekday(new Date(2026, 0, 5 + i, 12).getTime()));

export const clock = (hour: number) => `${String(hour % 24).padStart(2, '0')}:00`;
/** "14:00–15:00". */
export const hourSpan = (hour: number) => `${clock(hour)}–${clock(hour + 1)}`;

/** Monday 0 to Sunday 6, of a local day. */
const weekdayOf = (day: string) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;

/**
 * The average tokens or API dollars of each weekday (Monday first) and local hour: the sum over the range's days,
 * divided by the number of that weekday among them up to today, from the `hours` query's rows.
 */
export function hourGrid(rows: readonly UsageQueryRow[], range: Range, ctx: RangeContext, metric: Metric = 'tokens'): number[][] {
  const weekdays = Array.from<number>({ length: 7 }).fill(0);
  for (const day of bucketStarts(range, ctx, 'day', []))
    weekdays[weekdayOf(day)]!++;
  const grid = weekdays.map(() => Array.from<number>({ length: 24 }).fill(0));
  for (const row of rows) {
    const [weekday, hour] = row.bucket!.split('-').map(Number) as [number, number];
    // A call dated past "now" has a weekday the count may not hold yet.
    grid[weekday]![hour] = amountOf(row, metric) / Math.max(1, weekdays[weekday]!);
  }
  return grid;
}

/** Days in a row with a call, or that the weekly limit took after one. */
export interface Streak {
  days: number;
  from: string;
  to: string;
}

export interface Streaks {
  /** The streak that reaches today, or yesterday while today has no call. */
  current?: Streak;
  /** The longest of all the stored days, the latest of equals. */
  longest?: Streak;
}

/** The streaks of the stored days with a call, given oldest first. A blocked day carries a streak on and counts in it, but starts none. */
export function streaks(days: readonly string[], blocked: readonly BlockedDay[], { now, timeZone }: Pick<RangeContext, 'now' | 'timeZone'>): Streaks {
  const blockedDays = new Set(blocked.map(({ day }) => day));
  let run: Streak | undefined;
  let longest: Streak | undefined;
  for (const day of days) {
    run = run && addDays(run.to, 1) === day ? { days: run.days + 1, from: run.from, to: day } : { days: 1, from: day, to: day };
    for (let next = addDays(run.to, 1); blockedDays.has(next); next = addDays(next, 1))
      run = { days: run.days + 1, from: run.from, to: next };
    if (!longest || run.days >= longest.days)
      longest = run;
  }
  const yesterday = addDays(dayKey(now, timeZone), -1);
  return { current: run && run.to >= yesterday ? run : undefined, longest };
}

export interface ActivityStats extends Streaks {
  /** Days of the range with a call. */
  activeDays: number;
  /** The range's day with the most tokens or API dollars, the latest of equals. */
  busiestDay?: { amount: number; day: string };
  /** The weekday hour with the highest average. */
  busiestHour?: { hour: number; weekday: number };
  /** The range's days up to today. */
  rangeDays: number;
}

/** The figures over the grid: `days` are the rows of the `days` query, every stored day with a call, oldest first. */
export function activityStats(days: readonly UsageQueryRow[], grid: readonly (readonly number[])[], range: Range, ctx: RangeContext, metric: Metric = 'tokens', blocked: readonly BlockedDay[] = []): ActivityStats {
  const starts = bucketStarts(range, ctx, 'day', []);
  const inRange = new Set(starts);
  let activeDays = 0;
  let busiestDay: ActivityStats['busiestDay'];
  for (const row of days) {
    const day = row.bucket!;
    if (inRange.has(day)) {
      activeDays++;
      const amount = amountOf(row, metric);
      if (!busiestDay || amount >= busiestDay.amount)
        busiestDay = { amount, day };
    }
  }

  let busiestHour: ActivityStats['busiestHour'];
  let highest = 0;
  grid.forEach((hours, weekday) => hours.forEach((value, hour) => {
    if (value > highest) {
      highest = value;
      busiestHour = { hour, weekday };
    }
  }));

  return { activeDays, busiestDay, busiestHour, ...streaks(days.map(row => row.bucket!), blocked, ctx), rangeDays: starts.length };
}

export interface YearCalendar {
  /** A cell per day, a week at a time from Monday; absent for the days of the first week before the 12 months. `blockedUntil` (ISO) is set on a day the weekly limit took. */
  cells: ({ amount: number; blockedUntil?: string; day: string } | undefined)[];
  /** The week each month is labelled at, with a day of that month. */
  months: { column: number; day: string }[];
  /** The first stored day, when the 12 months start before it. */
  since?: string;
  total: number;
  weeks: number;
}

/** Fewer weeks than this between two month labels and they run into each other. */
const LABEL_WEEKS = 3;

/** The 12 months to today, as the "Last 12 months" range has them, from the rows of the `days` query. */
export function yearCalendar(rows: readonly UsageQueryRow[], ctx: RangeContext, metric: Metric = 'tokens', blocked: readonly BlockedDay[] = []): YearCalendar {
  const year = resolveRange({ back: 0, kind: 'preset', preset: '12months' }, ctx);
  const days = bucketStarts(year, ctx, 'day', []);
  const amounts = new Map(rows.map(row => [row.bucket!, amountOf(row, metric)]));
  const untils = new Map(blocked.map(({ day, until }) => [day, until]));
  const blanks = weekdayOf(days[0]!);
  const cells: YearCalendar['cells'] = Array.from({ length: blanks });
  const months: YearCalendar['months'] = [];
  let total = 0;
  days.forEach((day, i) => {
    const amount = amounts.get(day) ?? 0;
    total += amount;
    if (i === 0 || day.endsWith('-01'))
      months.push({ column: Math.floor((blanks + i) / 7), day });
    cells.push({ amount, blockedUntil: untils.get(day), day });
  });
  if (months.length > 1 && months[1]!.column - months[0]!.column < LABEL_WEEKS)
    months.shift();
  const first = rows[0]?.bucket;
  return { cells, months, since: first !== undefined && first > days[0]! ? first : undefined, total, weeks: Math.ceil(cells.length / 7) };
}
