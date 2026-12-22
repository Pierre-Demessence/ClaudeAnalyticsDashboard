import type { Range, RangeContext } from '@/core/range';
import type { UsageAnswers } from '@/core/usageQueries';
import type { UsageQueryRow } from '@/core/usageQuery';
import type { Series } from '@/dashboard/models';
import type { Metric } from '@/dashboard/usageData';

import { familySplit, percentOf } from '@/dashboard/costSplit';
import { formatDay, formatWeekday } from '@/dashboard/format';
import { amountOf, bucketLabel, bucketStarts, tokensOf } from '@/dashboard/usageData';

/** The tiles of Tokens, in the order shown. */
const TILES = [
  ['input', 'Input'],
  ['output', 'Output'],
  ['cacheRead', 'Cache read'],
  ['cacheWrite', 'Cache write'],
  ['conversations', 'Conversations'],
  ['prompts', 'Prompts'],
] as const;

/** The measure a tile of tokens reads in API dollars; a tile of a count has none. */
const COST_MEASURES = { cacheRead: 'costCacheRead', cacheWrite: 'costCacheWrite', input: 'costInput', output: 'costOutput' } as const;

/** From this share of a period's calls read without the fields Prompts needs, its count would be too low to show. */
const UNCOVERED_LIMIT = 0.01;

export interface TokensTile {
  id: typeof TILES[number][0];
  /** In percent of the previous period's figure; absent when there is nothing to compare with. */
  change?: number;
  label: string;
  /** One figure per day or weekly window of the range so far; absent with the value. */
  spark?: number[];
  /** The day or weekly window of each of `spark`, for its readout. */
  sparkLabels?: string[];
  /** Absent when unknown: Prompts when too many calls were read without the fields it needs (`UNCOVERED_LIMIT`). */
  value?: number;
}

/** What a set of tiles is read from: the period, the one it compares with and the answers of their queries. */
interface TilesPeriod {
  ctx: RangeContext;
  previous?: Range;
  range: Range;
  usage: UsageAnswers;
}

/** The period's sum, the one it compares with and, per figure read from a row, its value, change and course. */
function periodFigures({ ctx, previous, range, usage }: TilesPeriod) {
  const rows = usage.tilesByDay ?? usage.tilesByWeek ?? [];
  const byStart = new Map(rows.map(row => [row.bucket, row]));
  const period = usage.tilesByDay ? 'day' : 'week';
  const starts = bucketStarts(range, ctx, period, rows);
  const sparkLabels = starts.map(start => bucketLabel(start, period));
  const total = usage.totals?.[0];
  // A period reaching back before the first stored call would compare with usage nobody recorded.
  const before = previous && ctx.firstMessage !== undefined && previous.from >= ctx.firstMessage ? usage.previousTotals?.[0] : undefined;
  /** `comparable` is false for a figure the previous period lacks the data of. */
  const figure = (read: (row: UsageQueryRow) => number, comparable = true) => {
    const value = total ? read(total) : 0;
    const base = comparable && before ? read(before) : 0;
    const spark = starts.map((start) => {
      const row = byStart.get(start);
      return row ? read(row) : 0;
    });
    return { change: base > 0 ? (value - base) / base * 100 : undefined, spark, sparkLabels, value };
  };
  return { before, figure, total };
}

/** Whether too many of the row's calls were read without the fields Prompts needs. */
export function lacksPrompts({ calls = 0, uncovered = 0 }: UsageQueryRow): boolean {
  return uncovered > 0 && uncovered >= calls * UNCOVERED_LIMIT;
}

export function tokensTiles({ metric = 'tokens', ...period }: TilesPeriod & { metric?: Metric }): TokensTile[] {
  const { before, figure, total } = periodFigures(period);
  const unknown = (row: UsageQueryRow | undefined, id: TokensTile['id']) => id === 'prompts' && row !== undefined && lacksPrompts(row);
  return TILES.map(([id, label]) => {
    if (unknown(total, id))
      return { id, label };
    const measure = metric === 'cost' && id !== 'conversations' && id !== 'prompts' ? COST_MEASURES[id] : id;
    return { id, label, ...figure(row => row[measure] ?? 0, !unknown(before, id)) };
  });
}

/** The figures of the week on the phone's Summary, always in tokens. */
const WEEK_TILES = [
  ['tokens', 'Tokens', tokensOf],
  ['output', 'Output', (row: UsageQueryRow) => row.output ?? 0],
  ['conversations', 'Conversations', (row: UsageQueryRow) => row.conversations ?? 0],
] as const;

export function weekTiles(period: TilesPeriod) {
  const { figure } = periodFigures(period);
  return WEEK_TILES.map(([id, label, read]) => ({ id, label, ...figure(read) }));
}

/** A project page's two figures with a change: what it used, in the unit, and its conversations. */
export function projectTiles({ metric = 'tokens', ...period }: TilesPeriod & { metric?: Metric }) {
  const { figure } = periodFigures(period);
  return [
    { id: 'amount' as const, label: metric === 'cost' ? 'Cost' : 'Tokens', ...figure(row => amountOf(row, metric)) },
    { id: 'conversations' as const, label: 'Conversations', ...figure(row => row.conversations ?? 0) },
  ];
}

/** A family's part of the period's usage. */
export interface ModelShare {
  series: Series;
  /** In percent of the whole. */
  share: number;
  total: number;
}

/** Tokens or API dollars per model family, largest first, from rows keyed by model. */
export function modelRanking(rows: readonly UsageQueryRow[], metric: Metric = 'tokens'): ModelShare[] {
  const byModel: Record<string, number> = {};
  let all = 0;
  for (const row of rows) {
    const amount = amountOf(row, metric);
    byModel[row.key ?? ''] = (byModel[row.key ?? ''] ?? 0) + amount;
    all += amount;
  }
  return familySplit(byModel)
    .map(({ cost: total, series }) => ({ series, share: percentOf(total, all), total }))
    .sort((a, b) => b.total - a.total);
}

/** A line of a ranking: one value of its dimension, or several together. */
export interface RankRow {
  id: string;
  name: string;
  /** Tokens or API dollars per model, for the bar. */
  byModel: Record<string, number>;
  /** The rest grouped and the calls without a value, in a lighter ink. */
  muted?: boolean;
  /** A project's path. */
  path?: string;
  /** The project a branch belongs to. */
  project?: string;
  total: number;
}

const PROJECTS_SHOWN = 5;
/** Lines of By branch, By entrypoint and By version before the rest is grouped. */
const SPLITS_SHOWN = 4;

const SURFACES: Record<string, string> = {
  'claude-desktop': 'Desktop',
  'claude-vscode': 'VS Code',
  'cli': 'Terminal',
  'sdk-py': 'Python SDK',
  'sdk-ts': 'TypeScript SDK',
};

/** The name of the client a call came from, as its `entrypoint` names it. */
export const surfaceName = (entrypoint: string | undefined) => (entrypoint ? SURFACES[entrypoint] ?? entrypoint : 'Unknown');

/** One line per value of the rows' dimension, largest first, from rows split by model; a value without any figure has none. */
function rankRows(rows: readonly UsageQueryRow[], nameOf: (row: UsageQueryRow) => string, metric: Metric): RankRow[] {
  const lines = new Map<string, RankRow>();
  for (const row of rows) {
    const amount = amountOf(row, metric);
    if (amount === 0)
      continue;
    const id = row.key ?? '';
    let line = lines.get(id);
    if (!line) {
      line = { id, name: nameOf(row), byModel: {}, path: row.path, project: row.projectName, total: 0 };
      lines.set(id, line);
    }
    line.byModel[row.splitKey ?? ''] = (line.byModel[row.splitKey ?? ''] ?? 0) + amount;
    line.total += amount;
  }
  return [...lines.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

/** The first `shown` lines as they are, then the others as one, named by their count. */
function withRest(lines: RankRow[], one: string, many: string, shown: number): RankRow[] {
  const rest = lines.slice(shown);
  if (rest.length === 0)
    return lines;
  const byModel: Record<string, number> = {};
  let total = 0;
  for (const line of rest) {
    for (const [model, amount] of Object.entries(line.byModel))
      byModel[model] = (byModel[model] ?? 0) + amount;
    total += line.total;
  }
  // No key, version or entrypoint holds a space, so the id is no line's.
  return [...lines.slice(0, shown), { id: 'the rest', name: `${rest.length} ${rest.length === 1 ? one : many}`, byModel, muted: true, total }];
}

/** `withRest` over the lines that have a value, then the calls without one, which its count leaves out. */
function withNoneLast(lines: RankRow[], one: string, many: string, shown = SPLITS_SHOWN): RankRow[] {
  const none = lines.find(line => line.id === '');
  const valued = withRest(lines.filter(line => line !== none), one, many, shown);
  return none ? [...valued, { ...none, muted: true }] : valued;
}

export const projectRanking = (rows: readonly UsageQueryRow[], metric: Metric = 'tokens') => rankRows(rows, row => row.name ?? '', metric).slice(0, PROJECTS_SHOWN);

export const branchRanking = (rows: readonly UsageQueryRow[], metric: Metric = 'tokens', shown?: number) => withNoneLast(rankRows(rows, row => row.name ?? 'No branch', metric), 'more branch', 'more branches', shown);

export const entrypointRanking = (rows: readonly UsageQueryRow[], metric: Metric = 'tokens') => withNoneLast(rankRows(rows, row => surfaceName(row.key), metric), 'more entrypoint', 'more entrypoints');

/** The newest versions rather than the largest, so that the lines grouped are the older ones. */
export function versionRanking(rows: readonly UsageQueryRow[], metric: Metric = 'tokens'): RankRow[] {
  const lines = rankRows(rows, row => row.key || 'Unknown', metric);
  // As numbers part by part: "2.1.99" is older than "2.1.300".
  lines.sort((a, b) => b.id.localeCompare(a.id, 'en', { numeric: true }));
  return withNoneLast(lines, 'older version', 'older versions');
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
