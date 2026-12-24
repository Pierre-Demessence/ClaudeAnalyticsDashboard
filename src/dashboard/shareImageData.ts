import type { RangeChoice, RangeContext } from '@/core/range';
import type { UsageAnswers } from '@/core/usageQueries';
import type { UsageQueryRow } from '@/core/usageQuery';
import type { SeenName } from '@/dashboard/filtersData';
import type { History } from '@/dashboard/history';
import type { PickedFilters } from '@/dashboard/tabs';
import type { Metric } from '@/dashboard/usageData';

import { dayKey } from '@/core/aggregate';
import { familyOf } from '@/core/family';
import { PRESETS, rangeLabel } from '@/core/range';
import { activityStats } from '@/dashboard/activityData';
import { formatDay, formatDayCount, formatInteger, formatPercent, formatWeekdayDay } from '@/dashboard/format';
import { modelLabel } from '@/dashboard/models';
import { modelRanking, projectRanking } from '@/dashboard/tokensData';
import { amountOf, bucketStarts, formatAmount, metricOf } from '@/dashboard/usageData';

/** A headline number and the two lines of its label, the last one on the number's own line. */
export interface ImageFigure {
  label: [string, string];
  value: string;
}

/** A model family of the period: its place in every bar, and its part of the whole. */
export interface ImageModel {
  /** CSS custom property holding the series color. */
  name: string;
  color: string;
  share: string;
}

/** A date under the chart. */
export interface ImageAxisLabel {
  /** The bar it starts under; with `end`, the bar it ends before. */
  bar: number;
  end?: boolean;
  text: string;
}

/** Everything the share image says, already worded and masked: drawing it adds nothing. */
export interface ShareImageData {
  axis: ImageAxisLabel[];
  /** One entry per day or weekly window: the amount of each of `models`, in their order. */
  bars: number[][];
  dates?: string;
  facts: { label: string; value: string }[];
  figures: ImageFigure[];
  /** The first and last day of the period, for the file's name. */
  from: string;
  models: ImageModel[];
  /** The bar with the most, and what names it. */
  peak?: { bar: number; text: string };
  /** The values of the filters picked: their names, or how many with names hidden. */
  picked?: string;
  /** `picked` with projects and branches counted, for where their names do not fit. */
  pickedCounted?: string;
  title: string;
  to: string;
}

/** Why there is no image: a period without usage, or filters that match nothing in it. */
export type NoImage = 'empty' | 'nomatch';

export interface ShareImageSource {
  choice: RangeChoice;
  ctx: RangeContext;
  filters?: PickedFilters;
  /** Names are left out: the top project goes, and picked projects and branches are counted. */
  hidden: boolean;
  /** The answer of `view=share`. */
  history: Pick<History, 'blockedDays' | 'breakdown' | 'range' | 'usage'>;
  /** The names of the picked values the period lacks. */
  seen?: ReadonlyMap<string, SeenName>;
}

/** Values of one filter named before the rest are counted: more would not fit the line. */
const PICKED_NAMED = 2;
/** Characters of a project's or a branch's name before it is cut. */
const NAME_LENGTH = 28;

export const clipName = (name: string) => (name.length > NAME_LENGTH ? `${name.slice(0, NAME_LENGTH - 1)}…` : name);

const counted = (count: number, one: string, many: string) => `${formatInteger(count)} ${count === 1 ? one : many}`;

/** The picked values of one filter: the first named, each name once, the others counted. Without any name, their count alone. */
function pickedPart(keys: readonly string[] | undefined, nameOf: (key: string) => string | undefined, one: string, many: string): string[] {
  if (!keys?.length)
    return [];
  // Two projects' branches of one name read as that name and one more.
  const names = [...new Set(keys.map(nameOf).filter(name => name !== undefined))].slice(0, PICKED_NAMED);
  const rest = keys.length - names.length;
  if (names.length === 0)
    return [counted(rest, one, many)];
  return rest > 0 ? [...names, `+${rest}`] : names;
}

function pickedLine({ filters, hidden, seen, usage }: { filters?: PickedFilters; hidden: boolean; seen?: ReadonlyMap<string, SeenName>; usage: UsageAnswers }): string | undefined {
  const named = (rows: readonly UsageQueryRow[] | undefined) => (key: string) => {
    if (hidden)
      return undefined;
    const name = rows?.find(row => row.key === key)?.name ?? seen?.get(key)?.name;
    return name === undefined ? undefined : clipName(name);
  };
  const parts = [
    ...pickedPart(filters?.projects, named(usage.byProject), 'project', 'projects'),
    ...pickedPart(filters?.models, modelLabel, 'model', 'models'),
    ...pickedPart(filters?.branches, named(usage.byBranch), 'branch', 'branches'),
  ];
  return parts.length > 0 ? parts.join(', ') : undefined;
}

/** "73%", and "<1%" for a share that would round to nothing. */
export const shareText = (share: number) => (share > 0 && share < 0.5 ? '<1%' : formatPercent(share));

/** The bars, their models and the busiest of them, from the chart's rows. */
export function chartOf(rows: readonly UsageQueryRow[], starts: readonly string[], period: 'day' | 'week', metric: Metric) {
  const ranking = modelRanking(rows, metric);
  const slots = new Map(ranking.map(({ series }, slot) => [series.family, slot]));
  const bars = new Map(starts.map(start => [start, ranking.map(() => 0)]));
  for (const row of rows) {
    const slot = slots.get(familyOf(row.key ?? ''));
    const bar = bars.get(row.bucket ?? '');
    if (slot !== undefined && bar)
      bar[slot]! += amountOf(row, metric);
  }
  let peak: ShareImageData['peak'];
  let most = 0;
  [...bars].forEach(([start, values], bar) => {
    const total = values.reduce((sum, value) => sum + value, 0);
    // The latest of equals, as Activity's busiest day.
    if (total > 0 && total >= most) {
      most = total;
      const when = period === 'week' ? `Week of ${formatDay(start)}` : formatWeekdayDay(start);
      peak = { bar, text: `${when}, ${formatAmount(metric)(total)}` };
    }
  });
  return {
    bars: [...bars.values()],
    models: ranking.map(({ series, share }): ImageModel => ({ name: series.label, color: series.color, share: shareText(share) })),
    peak,
  };
}

/** What the image of the period shows, from the answer of `view=share`; the figures are those of Tokens and Activity. */
export function shareImageData({ choice, ctx, filters, hidden, history, seen }: ShareImageSource): NoImage | ShareImageData {
  const { blockedDays, breakdown, range, usage } = history;
  if (breakdown.total.messages === 0)
    return 'empty';
  const total = usage.totals?.[0];
  if (!total)
    return 'nomatch';

  const metric = metricOf(filters?.unit);
  const period = usage.chartByDay ? 'day' : 'week';
  const rows = usage.chartByDay ?? usage.chartByWeek ?? [];
  const chart = chartOf(rows, bucketStarts(range, ctx, period, rows), period, metric);
  const stats = activityStats(usage.days ?? [], [], range, ctx, metric, blockedDays);
  const streak = stats.current ?? stats.longest;
  const topProject = hidden || filters?.projects?.length ? undefined : projectRanking(usage.byProject ?? [], metric)[0]?.name;
  const conversations = total.conversations ?? 0;

  // A running period stops at today: others read the image, and no usage can be dated later.
  const shown = { from: range.from, to: Math.min(range.to, ctx.now + 1) };
  const from = dayKey(shown.from, ctx.timeZone);
  const to = dayKey(shown.to - 1, ctx.timeZone);
  // A preset stepped back or a custom range is no longer "Last …": its dates name it.
  const preset = choice.kind === 'preset' && choice.back === 0 ? PRESETS.find(known => known.id === choice.preset)?.label : undefined;
  const picked = pickedLine({ filters, hidden, seen, usage });
  const pickedCounted = pickedLine({ filters, hidden: true, seen, usage });

  return {
    ...chart,
    axis: [
      { bar: 0, text: formatDay(from) },
      ...(to === from ? [] : [{ bar: chart.bars.length, end: true, text: formatDay(to) }]),
    ],
    ...preset !== undefined && { dates: rangeLabel(shown, ctx.timeZone) },
    from,
    facts: [
      { label: stats.current ? 'Current streak' : 'Longest streak', value: formatDayCount(streak?.days ?? 0) },
      ...(topProject === undefined ? [] : [{ label: 'Top project', value: clipName(topProject) }]),
    ],
    figures: [
      metric === 'cost'
        ? { label: ['at API', 'prices'], value: formatAmount(metric)(amountOf(total, metric)) }
        : { label: ['', 'tokens'], value: formatAmount(metric)(amountOf(total, metric)) },
      { label: ['', conversations === 1 ? 'conversation' : 'conversations'], value: formatInteger(conversations) },
      { label: ['active', stats.activeDays === 1 ? 'day' : 'days'], value: formatInteger(stats.activeDays) },
    ],
    ...picked !== undefined && { picked, pickedCounted },
    title: preset ?? rangeLabel(shown, ctx.timeZone),
    to,
  };
}
