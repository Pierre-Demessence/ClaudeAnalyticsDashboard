import type { Range, RangeContext } from '@/core/range';
import type { UsageAnswers } from '@/core/usageQueries';
import type { UsageQueryRow } from '@/core/usageQuery';

import { formatDay, formatWeekday } from '@/dashboard/format';
import { bucketStarts } from '@/dashboard/usageData';

/** The tiles of Tokens, in the order shown. */
const TILES = [
  ['input', 'Input'],
  ['output', 'Output'],
  ['cacheRead', 'Cache read'],
  ['cacheWrite', 'Cache write'],
  ['conversations', 'Conversations'],
  ['prompts', 'Prompts'],
] as const;

export interface TokensTile {
  id: typeof TILES[number][0];
  /** In percent of the previous period's figure; absent when there is nothing to compare with. */
  change?: number;
  label: string;
  /** One figure per day or weekly window of the range so far; absent with the value. */
  spark?: number[];
  /** Absent when unknown: Prompts over calls read without the fields it needs. */
  value?: number;
}

export function tokensTiles({ ctx, previous, range, usage }: { ctx: RangeContext; previous?: Range; range: Range; usage: UsageAnswers }): TokensTile[] {
  const rows = usage.tilesByDay ?? usage.tilesByWeek ?? [];
  const byStart = new Map(rows.map(row => [row.bucket, row]));
  const starts = bucketStarts(range, ctx, usage.tilesByDay ? 'day' : 'week', rows);
  const total = usage.totals?.[0];
  // A period reaching back before the first stored call would compare with usage nobody recorded.
  const before = previous && ctx.firstMessage !== undefined && previous.from >= ctx.firstMessage ? usage.previousTotals?.[0] : undefined;
  const unknown = (row: UsageQueryRow | undefined, id: TokensTile['id']) => id === 'prompts' && (row?.uncovered ?? 0) > 0;
  return TILES.map(([id, label]) => {
    if (unknown(total, id))
      return { id, label };
    const value = total?.[id] ?? 0;
    const base = unknown(before, id) ? 0 : before?.[id] ?? 0;
    return { id, change: base > 0 ? (value - base) / base * 100 : undefined, label, spark: starts.map(start => byStart.get(start)?.[id] ?? 0), value };
  });
}

/** The cache share a good day sits near: the chart's dashed line, always inside its scale. */
export const CACHE_REFERENCE = 0.9;
/** The lowest a scale starts: a chart of good days stays zoomed on the top instead of reaching down to nothing. */
const SCALE_FLOOR_CAP = 0.85;
/** Room kept under the lowest day, so its dot clears the axis. */
const SCALE_MARGIN = 0.04;

export interface CacheScale {
  /** The share at the chart's bottom (0–1); the top is 100%. */
  low: number;
  /** Shares labelled on the scale, bottom to top: the 90% reference and the 100% top always among them. */
  ticks: number[];
}

/** A scale from just under the lowest day (in 5% steps, at most 85%) to 100%, so the line fills the chart instead of the top band. */
export function cacheScale(shares: number[]): CacheScale {
  const lowest = Math.min(...shares, SCALE_FLOOR_CAP + SCALE_MARGIN);
  const low = Math.max(0, Math.floor((lowest - SCALE_MARGIN) * 20) / 20);
  const range = 1 - low;
  const step = range <= 0.25 ? 0.05 : range <= 0.5 ? 0.1 : 0.25;
  const below: number[] = [];
  for (let share = Math.round(CACHE_REFERENCE / step) * step; share >= low - 1e-9; share -= step) {
    // A label too close to the reference's would overprint it.
    if (CACHE_REFERENCE - share >= range * 0.12)
      below.push(Math.round(share * 100) / 100);
  }
  return { low, ticks: [...below.reverse(), CACHE_REFERENCE, 1] };
}

/** Where a share stands on the cache chart, in % from its top: 0 at 100%, 100 at the scale's low end; a share below the scale sits on its floor. */
export const cacheTop = (share: number, low: number) => (1 - (Math.min(1, Math.max(low, share)) - low) / (1 - low)) * 100;

/** Most buckets the cache chart's axis labels by weekday and day number ("Wed 2"); beyond that, or for weeks, a label is a date and fewer fit. */
const MAX_DAY_LABELS = 14;
const MAX_DATES = 7;

/** Whether the cache chart's axis prints each bucket as a weekday and day number (a short run of days) instead of dates. */
export const usesDayLabels = (count: number, bucket: 'day' | 'week') => bucket === 'day' && count <= MAX_DAY_LABELS;

/** "Wed 2" for a day of a short run, else its date. */
export const cacheDayLabel = (day: string, short: boolean) => (short ? `${formatWeekday(`${day}T12:00:00`)} ${Number(day.slice(8))}` : formatDay(day));

/** How many buckets apart the axis prints a label: every one of a short run of days, else enough to leave about 7 dates. */
export const labelStep = (count: number, bucket: 'day' | 'week') => (usesDayLabels(count, bucket) ? 1 : Math.ceil(count / MAX_DATES));

/** Messages of the cost-per-message chart: the bar of a bin, as a log scale so a single outlier stays visible next to thousands of cheap messages. */
export const logHeight = (count: number, max: number) => (count > 0 ? Math.max(2, Math.log10(count + 1) / Math.log10(max + 1) * 100) : 0);

/** Shade (`--heat-N`) of each effort level, lowest to highest, so a level keeps its color whatever the others in the range are. */
const EFFORT_SHADES: Record<string, number> = { high: 3, low: 1, max: 5, medium: 2, xhigh: 4 };

/** The ramp's shade of an effort level; one this app does not know takes the middle step. */
export const effortShade = (level: string) => EFFORT_SHADES[level] ?? 3;
