import type { Activity, Outlier } from '@/core/activity';
import type { Family } from '@/core/family';
import type { UsageQueryRow } from '@/core/usageQuery';

import { familyOf } from '@/core/family';
import { formatDay, formatDuration, formatTokens } from '@/dashboard/format';

const HEAT_STEPS = 5;

export type Period = 'day' | 'week';
export type Metric = 'cost' | 'tokens';

/** The chart queries ask every token measure; a row of another query lacks some. */
const tokensOf = (row: UsageQueryRow) => (row.input ?? 0) + (row.output ?? 0) + (row.cacheWrite ?? 0) + (row.cacheRead ?? 0);

export interface Bucket {
  bucket: string;
  label: string;
  total: number;
  /** Claude Code version reached on this day, when it rose. */
  upgrade?: string;
  values: Partial<Record<Family, number>>;
}

export function toBuckets(rows: readonly UsageQueryRow[], metric: Metric, period: Period, upgrades: Activity['upgrades']): Bucket[] {
  const buckets = new Map<string, Bucket>();
  for (const row of rows) {
    const start = row.bucket ?? '';
    let bucket = buckets.get(start);
    if (!bucket) {
      bucket = {
        bucket: start,
        label: period === 'week' ? `from ${formatDay(start)}` : formatDay(start),
        total: 0,
        upgrade: period === 'day' ? upgrades.find(u => u.day === start)?.version : undefined,
        values: {},
      };
      buckets.set(start, bucket);
    }
    const value = metric === 'cost' ? row.cost ?? 0 : tokensOf(row);
    const family = familyOf(row.key ?? '');
    bucket.values[family] = (bucket.values[family] ?? 0) + value;
    bucket.total += value;
  }
  return [...buckets.values()];
}

/** 0 for no usage, else 1–5 by share of the busiest cell. */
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
