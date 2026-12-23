import type { CacheWriteCause } from '@/core/cacheWrites';
import type { Insights, Savings, Tip } from '@/core/insights';
import type { UsageQueryRow } from '@/core/usageQuery';
import type { Period } from '@/dashboard/usageData';

import { formatInteger, formatPercent } from '@/dashboard/format';
import { cacheHitOf, labelledStarts } from '@/dashboard/usageData';

export const plural = (count: number, one: string, many = `${one}s`) => `${formatInteger(count)} ${count === 1 ? one : many}`;

/** A tip's two lines: what was found, then what to do about it. */
export function tipText(tip: Tip): { advice: string; title: string } {
  switch (tip.kind) {
    case 'pauses':
      return { advice: 'Compact before a long break, or start a new conversation after it.', title: `${plural(tip.count, 'pause')} outlived the cache` };
    case 'switches':
      return { advice: 'Switch in a new conversation: the new model writes the whole context again.', title: `${plural(tip.count, 'model switch', 'model switches')} during a conversation` };
    case 'results':
      return { advice: 'Read large files in parts: every later call reads them again.', title: `${plural(tip.count, 'tool result')} over 10,000 tokens` };
    case 'prompts':
      return { advice: 'Use Sonnet for quick questions.', title: `${plural(tip.count, 'small prompt')} on Opus or Fable` };
    case 'project':
      return { advice: 'Look for a CLAUDE.md or an MCP server that changes during its conversations.', title: `${tip.project.name} reads ${formatPercent(tip.hit * 100)} from cache, your usual is ${formatPercent(tip.usual * 100)}` };
  }
}

/** The causes in the order shown, and whether each wrote again what the cache had held. */
const CAUSES: readonly { id: CacheWriteCause; again: boolean; label: string }[] = [
  { id: 'growth', again: false, label: 'New content' },
  { id: 'first', again: false, label: 'First call' },
  { id: 'compaction', again: false, label: 'After a compaction' },
  { id: 'idle', again: true, label: 'After a pause' },
  { id: 'model', again: true, label: 'Model switch' },
  { id: 'unexplained', again: true, label: 'Unexplained' },
];

/** A bar of a list: its share of the longest one, 0–1. */
export interface BarRow {
  id: string;
  label: string;
  share: number;
  value: number;
  /** Drawn gray: what the colored bars are read against. */
  muted: boolean;
}

export interface CauseRow extends BarRow {
  calls: number;
}

function sharesOf<T extends { value: number }>(rows: T[]) {
  const most = Math.max(0, ...rows.map(row => row.value));
  return rows.map(row => ({ ...row, share: most > 0 ? row.value / most : 0 }));
}

/** Every cause with its calls and cost; what was new to the cache is gray, what was written again is not. */
export function causeRows(causes: Insights['causes']): CauseRow[] {
  return sharesOf(CAUSES.map(({ id, again, label }) => ({ id, calls: causes[id].calls, label, muted: !again, value: causes[id].cost })));
}

/** What all cache writes cost, split into what was new to the cache and what was written again. */
export function writeTotals(rows: readonly CauseRow[]): { again: number; fresh: number; total: number } {
  const sum = (muted: boolean) => rows.filter(row => row.muted === muted).reduce((total, row) => total + row.value, 0);
  const fresh = sum(true);
  const again = sum(false);
  return { again, fresh, total: fresh + again };
}

/** The same tokens three ways, dearest setup first. */
export function savingsRows({ actual, opus, uncached }: Savings): BarRow[] {
  return sharesOf([
    { id: 'opus', label: 'All on Opus, no cache', muted: true, value: opus },
    { id: 'uncached', label: 'Your models, no cache', muted: true, value: uncached },
    { id: 'actual', label: 'Your models, with cache', muted: false, value: actual },
  ]);
}

/** The cache hit of every row summed; absent without any input. */
export function totalCacheHit(rows: readonly UsageQueryRow[]): number | undefined {
  const sum = (kind: 'cacheRead' | 'cacheWrite' | 'input') => rows.reduce((total, row) => total + (row[kind] ?? 0), 0);
  return cacheHitOf({ cacheRead: sum('cacheRead'), cacheWrite: sum('cacheWrite'), input: sum('input') });
}

export interface HitScale {
  /** The share at the chart's bottom (0–1); the top is 100%. */
  low: number;
  /** The shares of the gridlines, bottom to top. */
  ticks: number[];
}

/** A scale from just under the lowest share, on a round step, to 100%: the line fills the chart. */
export function hitScale(shares: readonly number[]): HitScale {
  const lowest = shares.length > 0 ? Math.min(...shares) : 0.9;
  const range = 1 - lowest;
  let step = 0.25;
  if (range <= 0.2)
    step = 0.05;
  else if (range <= 0.4)
    step = 0.1;
  // A point of room under the lowest share, so its dot clears the axis; the epsilons absorb the floats' rounding.
  const bottom = Math.max(0, Math.floor((lowest - 0.01) / step + 1e-9) * step);
  const low = Math.round(Math.min(bottom, 1 - step) * 100) / 100;
  const ticks: number[] = [];
  for (let n = 0; low + n * step < 1 - 1e-9; n++)
    ticks.push(Math.round((low + n * step) * 100) / 100);
  return { low, ticks: [...ticks, 1] };
}

/** A day this far under the usual cache hit says its value. */
const LOW_GAP = 0.02;
/** A dot this near the chart's bottom has no room for its value under it. */
const LOW_ROOM = 0.2;

/**
 * Where a flagged dot writes its value: under it (leaning away from the side the line climbs to it from), beside it near
 * the axis, or above it at the chart's end.
 */
export type ValuePlace = 'above' | 'below' | 'below-left' | 'below-right' | 'left' | 'right';

export interface HitPoint {
  bucket: string;
  /** The bucket's cache hit; absent without input. */
  share?: number;
  /** Present on a share two points or more under the usual one. */
  value?: ValuePlace;
}

/** Under a dot, clear of the line that reaches it from a lower neighbour; a dip or a level dot keeps it centered. */
function belowPlace(before: number | undefined, share: number, after: number | undefined): ValuePlace {
  const fromBefore = before !== undefined && before < share;
  const fromAfter = after !== undefined && after < share;
  if (fromBefore && (!fromAfter || after > before))
    return 'below-right';
  if (fromAfter && (!fromBefore || before > after))
    return 'below-left';
  return 'below';
}

/** A point per bucket of `starts`. */
export function hitPoints(starts: readonly string[], rows: readonly UsageQueryRow[], usual: number | undefined, low: number): HitPoint[] {
  const byBucket = new Map(rows.map(row => [row.bucket ?? '', row]));
  const shares = starts.map((bucket) => {
    const row = byBucket.get(bucket);
    return row && cacheHitOf(row);
  });
  return starts.map((bucket, i) => {
    const share = shares[i];
    if (share === undefined)
      return { bucket };
    // A gap of just 2 points must not fall under it by the floats' rounding.
    if (usual === undefined || usual - share < LOW_GAP - 1e-9)
      return { bucket, share };
    const last = i === starts.length - 1 && i > 0;
    let value: ValuePlace = last ? 'above' : belowPlace(shares[i - 1], share, shares[i + 1]);
    if ((share - low) / (1 - low) < LOW_ROOM)
      value = i > starts.length * 0.85 ? 'left' : 'right';
    return { bucket, share, value };
  });
}

/** A value's size on screen, with the air it keeps from the next one. */
const VALUE_WIDTH = 28;
const VALUE_HEIGHT = 14;

/** Where each place puts a value's top left corner from its dot, in px: `insights.css`'s transforms of `.hit-value`. */
const VALUE_OFFSETS: Record<ValuePlace, readonly [left: number, top: number]> = {
  'above': [-0.62 * VALUE_WIDTH, -20],
  'below': [-0.5 * VALUE_WIDTH, 9],
  'below-left': [-0.9 * VALUE_WIDTH, 9],
  'below-right': [-0.1 * VALUE_WIDTH, 9],
  'left': [-9 - VALUE_WIDTH, -VALUE_HEIGHT / 2],
  'right': [9, -VALUE_HEIGHT / 2],
};

/**
 * The buckets whose value has room on a plot of `width` × `height` px, each with the place it takes: one that would
 * print over another is left out, the lower share's being the one kept, and one beside a dot goes over its own where
 * another dot sits in its way.
 */
export function shownValues(points: readonly HitPoint[], low: number, { height, width }: { height: number; width: number }): ReadonlyMap<string, ValuePlace> {
  const flagged = points
    .flatMap(({ bucket, share, value }, i) => (value ? [{ bucket, share: share!, value, x: (i + 0.5) / points.length * width, y: (1 - share!) / (1 - low) * height }] : []))
    .sort((a, b) => a.share - b.share);
  const taken: { left: number; top: number }[] = [];
  const shown = new Map<string, ValuePlace>();
  for (const { bucket, value, x, y } of flagged) {
    let place = value;
    if (place === 'left' || place === 'right') {
      const start = x + VALUE_OFFSETS[place][0];
      if (flagged.some(dot => dot.x > start && dot.x < start + VALUE_WIDTH && Math.abs(dot.y - y) < VALUE_HEIGHT / 2))
        place = 'above';
    }
    const left = x + VALUE_OFFSETS[place][0];
    const top = y + VALUE_OFFSETS[place][1];
    if (taken.some(box => Math.abs(box.left - left) < VALUE_WIDTH && Math.abs(box.top - top) < VALUE_HEIGHT))
      continue;
    taken.push({ left, top });
    shown.set(bucket, place);
  }
  return shown;
}

/** A round step whose double holds the tallest column, for the gridlines at 0, the step and its double. */
export function halfStep(tallest: number): number {
  if (!(tallest > 0))
    return 1;
  const power = 10 ** Math.floor(Math.log10(tallest / 2));
  return [1, 1.25, 2, 2.5, 4, 5, 8, 10].map(mantissa => mantissa * power).find(step => step * 2 >= tallest * (1 - 1e-9))!;
}

/**
 * The buckets the charts' axis dates: those of the Tokens chart, every other one on a phone, where half as many fit. A
 * date too close to the last one, which always shows, is left out.
 */
export function axisStarts(starts: readonly string[], period: Period, phone: boolean): ReadonlySet<string> {
  const labelled = labelledStarts(starts, period);
  const last = labelled.at(-1);
  const step = labelled.length > 1 ? starts.indexOf(labelled[1]!) - starts.indexOf(labelled[0]!) : 1;
  // How many columns a date needs before the last one's: a phone's are too narrow for two neighbours. It also takes a
  // share of the chart, since the last date ends with it: two dates' widths of the narrowest one.
  const room = Math.max(phone ? Math.max(step, 2) : step / 2, starts.length * (phone ? 0.25 : 0.15));
  return new Set(labelled.filter((start, i) => start === last
    || ((!phone || i % 2 === 0) && starts.length - 1 - starts.indexOf(start) >= room)));
}
