import type { Activity, Outlier } from '@/core/activity';
import type { Family } from '@/core/family';
import type { Range, RangeContext } from '@/core/range';
import type { UsageQueryRow } from '@/core/usageQuery';

import { dayKey } from '@/core/aggregate';
import { DAY_MS } from '@/core/calibration';
import { familyOf } from '@/core/family';
import { addDays } from '@/core/range';
import { weekBucketer } from '@/core/weekWindows';
import { csvText } from '@/dashboard/csv';
import { formatDay, formatDuration, formatPercent, formatTokenCount, formatTokens, formatUsdAmount } from '@/dashboard/format';

const HEAT_STEPS = 4;

export type Period = 'day' | 'week';
export type Metric = 'cost' | 'tokens';

/** What the usage views count in, from the unit picked: tokens unless API dollars are. */
export const metricOf = (unit: 'usd' | undefined): Metric => (unit === 'usd' ? 'cost' : 'tokens');

/** A row's tokens of every kind. The chart and ranking queries ask them all; a row of another query lacks some. */
export const tokensOf = (row: UsageQueryRow) => (row.input ?? 0) + (row.output ?? 0) + (row.cacheWrite ?? 0) + (row.cacheRead ?? 0);

/** A row's figure in the metric: its tokens of every kind, or its cost at API prices. */
export const amountOf = (row: UsageQueryRow, metric: Metric) => (metric === 'cost' ? row.cost ?? 0 : tokensOf(row));

/** A figure of the metric as the usage views write it. */
export const formatAmount = (metric: Metric) => (metric === 'cost' ? formatUsdAmount : formatTokenCount);

/** Share (0–1) of a row's input read from the cache; absent without any input. */
export function cacheHitOf({ cacheRead = 0, cacheWrite = 0, input = 0 }: UsageQueryRow): number | undefined {
  const all = input + cacheWrite + cacheRead;
  return all > 0 ? cacheRead / all : undefined;
}

export const cacheHitText = ({ cacheHit }: { cacheHit?: number }) => (cacheHit === undefined ? '—' : formatPercent(cacheHit * 100));

export interface Bucket {
  bucket: string;
  label: string;
  total: number;
  /** Claude Code version reached on this day or in this week, when it rose. */
  upgrade?: string;
  values: Partial<Record<Family, number>>;
}

/**
 * The days or weekly windows of `range` up to today, keyed as the queries key their buckets, so that one without a
 * call still has its place; a bucket only the rows hold (newer than `ctx.now`) is kept too. In time order.
 */
export function bucketStarts(range: Range, ctx: Pick<RangeContext, 'now' | 'resets' | 'timeZone'>, period: Period, rows: readonly UsageQueryRow[]): string[] {
  const starts = new Set(rows.map(row => row.bucket ?? ''));
  const end = Math.min(range.to - 1, ctx.now);
  if (end >= range.from) {
    if (period === 'day') {
      const last = dayKey(end, ctx.timeZone);
      for (let day = dayKey(range.from, ctx.timeZone); day <= last; day = addDays(day, 1))
        starts.add(day);
    }
    else {
      const startOf = weekBucketer(ctx.resets, ctx.timeZone);
      // A day at a time: a moved reset makes a window shorter than a week.
      for (let ms = range.from; ms < end; ms += DAY_MS)
        starts.add(startOf(ms));
      starts.add(startOf(end));
    }
  }
  return [...starts].sort();
}

/** Most bars whose dates all fit under the chart. */
const MAX_LABELLED_BARS = 10;

/** The buckets the chart's axis dates: all of a few, else one a week of days or about four weekly windows, and the last. */
export function labelledStarts(starts: readonly string[], period: Period): string[] {
  let step = 1;
  if (starts.length > MAX_LABELLED_BARS)
    step = period === 'day' ? 7 : Math.ceil(starts.length / 4);
  return starts.filter((_, i) => i % step === 0 || i === starts.length - 1);
}

/** The local day a bucket starts on: a weekly window is keyed by its start's instant once readings give reset times. */
const startDay = (start: string, timeZone: string) => (start.includes('T') ? dayKey(Date.parse(start), timeZone) : start);

/** What a bucket's readout is titled: its day, or the first day of its weekly window. */
export const bucketLabel = (start: string, period: Period) => (period === 'week' ? `from ${formatDay(start)}` : formatDay(start));

/** One bar per bucket of `rows`, and an empty one for each of `starts` without a row. */
export function toBuckets(rows: readonly UsageQueryRow[], metric: Metric, period: Period, upgrades: Activity['upgrades'], timeZone: string, starts: readonly string[] = []): Bucket[] {
  const buckets = new Map<string, Bucket>();
  const bucketAt = (start: string) => {
    let bucket = buckets.get(start);
    if (!bucket) {
      bucket = {
        bucket: start,
        label: bucketLabel(start, period),
        total: 0,
        values: {},
      };
      buckets.set(start, bucket);
    }
    return bucket;
  };
  starts.forEach(bucketAt);
  for (const row of rows) {
    const bucket = bucketAt(row.bucket ?? '');
    const value = amountOf(row, metric);
    const family = familyOf(row.key ?? '');
    bucket.values[family] = (bucket.values[family] ?? 0) + value;
    bucket.total += value;
  }
  // A weekly window holds the days from its start to the next one's. Upgrades come oldest first: the latest stays.
  const inOrder = [...buckets.keys()].sort();
  for (const { day, version } of upgrades) {
    const holding = period === 'day' ? day : inOrder.findLast(start => startDay(start, timeZone) <= day);
    const bucket = buckets.get(holding ?? '');
    if (bucket)
      bucket.upgrade = version;
  }
  return [...buckets.values()];
}

/** The chart's rows as CSV: a line per day or weekly window and model, with its tokens by kind and its API cost. */
export function usageCsv(rows: readonly UsageQueryRow[], period: Period, timeZone: string): string {
  const head = [period === 'day' ? 'date' : 'week_start', 'model', 'input', 'output', 'cache_read', 'cache_write', 'api_cost_usd'];
  const lines = rows.map(row => [startDay(row.bucket ?? '', timeZone), row.key ?? '', row.input ?? 0, row.output ?? 0, row.cacheRead ?? 0, row.cacheWrite ?? 0, (row.cost ?? 0).toFixed(4)]);
  return csvText([head, ...lines]);
}

/** 0 for no usage, else 1–4 by share of the busiest cell. */
export function heatStep(value: number, max: number): number {
  return value > 0 && max > 0 ? Math.max(1, Math.ceil(value / max * HEAT_STEPS)) : 0;
}

const CAUSES: Record<Outlier['cause'], string> = {
  cacheRead: 'cache read',
  cacheWrite1h: '1h cache write',
  cacheWrite5m: '5m cache write',
  input: 'input',
  output: 'output',
};

/** "1h cache write, 554k tokens, after a 3 h 30 min pause". */
export function causeText(outlier: Outlier): string {
  const pause = outlier.pauseMs === undefined ? '' : `, after a ${formatDuration(outlier.pauseMs)} pause`;
  return `${CAUSES[outlier.cause]}, ${formatTokens(outlier.tokens)} tokens${pause}`;
}
