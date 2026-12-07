import type { FitWeek, PlanFitInput } from '@/core/planFit';
import type { Plan } from '@/core/types';
import type { WeekHistory, WeekPart, WeekRow } from '@/core/weekHistory';

import { dayKey } from '@/core/aggregate';
import { DAY_MS } from '@/core/calibration';
import { convertWeekly, PLAN_LABELS } from '@/core/plans';
import { median } from '@/core/stats';
import { formatDollars, formatPercent, formatUsd } from '@/dashboard/format';
import { daysText, differs } from '@/dashboard/plansData';
import { formatSessionDay, formatTime } from '@/dashboard/sessionsData';

/** Upper bounds of heat levels 1 to 4: the costliest day split in five equal steps. Empty before any cost. */
export function heatBounds(weeks: readonly WeekRow[]): number[] {
  const max = Math.max(0, ...weeks.flatMap(w => w.days.map(cost => cost ?? 0)));
  return max > 0 ? [1, 2, 3, 4].map(i => max * i / 5) : [];
}

/** 0 for no cost, else 1 to 5 by step. */
export function heatLevel(cost: number, bounds: readonly number[]): number {
  if (cost <= 0)
    return 0;
  return 1 + bounds.filter(bound => cost >= bound).length;
}

/** "under $20", "$20–40", …, "$80 and up". */
export function heatLegend(bounds: readonly number[]): string[] {
  if (bounds.length === 0)
    return [];
  const dollars = bounds.map(formatDollars);
  return [
    `under ${dollars[0]}`,
    ...dollars.slice(0, -1).map((low, i) => `${low}–${dollars[i + 1]!.slice(1)}`),
    `${dollars.at(-1)} and up`,
  ];
}

/** "Thu 1 Oct → Thu 8 Oct", by local day. */
export function formatWeekRange(week: WeekRow, timeZone: string): string {
  const day = (iso: string) => formatSessionDay(dayKey(Date.parse(iso), timeZone));
  return `${day(week.start)} → ${day(week.end)}`;
}

const weekdayFormats = new Map<string, Intl.DateTimeFormat>();

function weekdayOf(ms: number, timeZone: string): string {
  let format = weekdayFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short' });
    weekdayFormats.set(timeZone, format);
  }
  return format.format(new Date(ms));
}

/** "Thu 07:00". */
export const resetText = (iso: string, timeZone: string) => `${weekdayOf(Date.parse(iso), timeZone)} ${formatTime(iso, timeZone)}`;

/** The 7 weekdays of a window's day blocks, from the weekday of its start. */
export function dayHeaders(startIso: string, timeZone: string): string[] {
  const start = Date.parse(startIso);
  return Array.from({ length: 7 }, (_, i) => weekdayOf(start + i * DAY_MS, timeZone));
}

/**
 * The plan a week's peak is shown on when it is not `plan`, the current one: a week shows on the plan it was read on,
 * and a restarted one adds its parts up on `plan`.
 */
const otherPlan = (week: WeekRow, plan: Plan): Plan | undefined => (week.plan !== undefined && week.plan !== plan ? week.plan : undefined);

/** "47%", "~47%" when estimated, "–" without a percent; on the week's own plan. */
export function percentText(week: WeekRow): string {
  const percent = week.planPercent ?? week.percent;
  if (percent === undefined)
    return '–';
  return `${week.percentEstimated ? '~' : ''}${formatPercent(percent)}`;
}

/** A restarted week's part: "100%", "~40%" when estimated; on the part's own plan. */
export const partText = (part: WeekPart) => `${part.percentEstimated ? '~' : ''}${formatPercent(part.planPercent)}`;

/** "$4.62", "~$4.62" when estimated; empty without a value or when it rounds to $0.00. */
export function unusedText(week: WeekRow): string {
  if (week.unusedValue === undefined || week.unusedValue < 0.005)
    return '';
  return `${week.unusedEstimated ? '~' : ''}${formatUsd(week.unusedValue)}`;
}

/** The Weeks tile's total: whole dollars, "~" when estimated; "–" when only the week in progress has a value. */
export function unusedTotalText(stats: WeekHistory['stats']): string {
  const total = stats.unusedValue;
  return total ? `${total.estimated ? '~' : ''}${formatDollars(total.amount)}` : '–';
}

/**
 * The estimate without the limit for a finished week, when it exceeds the reading at the displayed precision. On the
 * week's own plan like its peak. The Plans tab shows the reading on the plan a week ran on, so only its other plans
 * show this estimate.
 */
export function uncappedOf(planFit: PlanFitInput, week: WeekRow): FitWeek | undefined {
  if (week.inProgress || week.percent === undefined)
    return undefined;
  const fit = planFit.weeks.find(w => w.start === week.start);
  if (!fit)
    return undefined;
  const plan = week.plan ?? planFit.plan;
  const shown = { ...fit, demand: convertWeekly(fit.demand, planFit.plan, plan), floor: convertWeekly(fit.floor, planFit.plan, plan) };
  return differs(shown.demand, week.planPercent ?? week.percent) ? shown : undefined;
}

/** "≈ 212%". */
export const uncappedText = (percent: number) => `≈ ${formatPercent(percent)}`;

/** What "without the limit" means, for the Weeks and Activity tabs' column headers. */
export const UNCAPPED_HINT = 'How much of the limit you\'d have used if it hadn\'t stopped you.';

/** The median of the compared weeks' estimates without the limit, on the current plan, when it exceeds `medianPercent`. */
export function uncappedMedian(planFit: PlanFitInput, medianPercent: number | undefined): number | undefined {
  if (medianPercent === undefined)
    return undefined;
  const typical = median(planFit.weeks.map(week => week.demand));
  return typical !== undefined && differs(typical, medianPercent) ? typical : undefined;
}

/** Why a week's estimate (from `uncappedOf`) is above its reading: how long was hidden, and from when (the sessions pill lists the blocked sessions). */
export function uncappedTip(week: WeekRow, fit: FitWeek, plan: Plan, timeZone: string): string {
  const when = (iso: string) => `${formatSessionDay(dayKey(Date.parse(iso), timeZone))} ${formatTime(iso, timeZone)}`;
  const limitedAt = week.pressureAt ?? week.limitHits?.[0];
  const why = limitedAt
    ? `after ${when(limitedAt)}`
    : week.blockedSessions > 0 ? 'by 5-hour limits' : week.transcriptsFrom ? 'before the oldest transcript' : 'before you subscribed';
  const other = otherPlan(week, plan);
  return `At least ${formatPercent(fit.floor)}${other ? ` of ${PLAN_LABELS[other]}` : ''}.\n${daysText(fit.hiddenHours)} hidden ${why}, filled at your typical pace.`;
}

/**
 * A restarted week's parts, one line each: its plan, its span and its %. The pill says whether it was a reset or a
 * plan change; the chart's column adds the parts' total. Only for a week with `parts` or a plan change.
 */
export function restartTip(week: WeekRow, timeZone: string): string {
  const parts = week.parts;
  if (!parts || parts.length < 2)
    return 'No usage reset: the % covers the whole week on the new plan.';
  const when = (iso: string) => `${formatSessionDay(dayKey(Date.parse(iso), timeZone))} ${formatTime(iso, timeZone)}`;
  return parts.map((part, i) => {
    const span = i < parts.length - 1 ? `until ${when(part.end)}` : `from ${when(part.start)}`;
    return `${PLAN_LABELS[part.plan]} ${span}: ${partText(part)}`;
  }).join('\n');
}

/** Up to two project names, then "+n". */
export function projectsText(week: WeekRow): string {
  const names = week.projects.map(p => p.name);
  if (names.length === 0)
    return '–';
  return week.projectCount > 2 ? `${names.slice(0, 2).join(', ')} +${week.projectCount - 2}` : names.join(', ');
}

/** The Peak per week chart's top, in % of the weekly limit: room for a label above a bar at the limit; a bar past it is cut there. */
export const CHART_TOP = 110;

/** The % scale beside the Peak per week chart: a peak stops at the limit, so the scale does too. */
export const PEAK_TICKS = [0, 50, 100];

/** "Wed 2 Dec" without its weekday: "2 Dec". */
const dayOf = (iso: string, timeZone: string) => formatSessionDay(dayKey(Date.parse(iso), timeZone)).replace(/^\S+ /, '');

/** "16 Sept – 9 Dec": from the first listed week's reset to the last one's. */
export function weeksSpan(weeks: readonly WeekRow[], timeZone: string): string {
  const [newest] = weeks;
  const oldest = weeks.at(-1);
  return newest && oldest ? `${dayOf(oldest.start, timeZone)} – ${dayOf(newest.end, timeZone)}` : '';
}

/** "2 Dec", the label under a bar. */
export const barDate = dayOf;

/** Width in px a bar needs for its value label, and for its date under the plot. */
export const VALUE_WIDTH = 36;
export const DATE_WIDTH = 52;
/** The % scale beside a week chart's plot. */
export const SCALE_TICKS = [0, 50, 100, 150];

/** Side margin of a bar in its column, as a share of the column: the 14% insets of `.wk-bar` and `.wk-parts`. */
const BAR_INSET = 0.14;
/** Width in px of a value label without the room around it: a label over a restarted week's last part starts at that part's left edge. */
const PART_VALUE_WIDTH = 28;

/**
 * Whether the label over a restarted week's last part fits before the next column's bar, for columns `perBar` px
 * wide split in `parts`; the last column always has room, at the plot's edge.
 */
export function partLabelFits(perBar: number | undefined, parts: number, isLast: boolean): boolean {
  if (perBar === undefined || isLast)
    return true;
  const lastPartLeft = BAR_INSET + (1 - 2 * BAR_INSET) * (parts - 1) / parts;
  return perBar * (1 - lastPartLeft + BAR_INSET) >= PART_VALUE_WIDTH;
}

/** Every how-many-th label fits when each bar is `perBar` px wide and a label needs `width` px; 1 when all fit. */
export const labelStep = (perBar: number | undefined, width: number) => (perBar === undefined || perBar <= 0 ? 1 : Math.max(1, Math.ceil(width / perBar)));

/** How many 5-hour sessions of a week hit the limit and how many were blocked. Weekly-limit hits count as blocked, like the chart's tooltip. */
export const sessionsCounts = (week: WeekRow) => ({ blocked: week.blockedSessions + (week.limitHits?.length ?? 0), hit: week.cappedSessions });

/** "2 hit the limit, 1 blocked"; empty when neither happened. */
export function sessionsFlag(week: WeekRow): string {
  const { blocked, hit } = sessionsCounts(week);
  return [hit > 0 && `${hit} hit the limit`, blocked > 0 && `${blocked} blocked`].filter(Boolean).join(', ');
}
