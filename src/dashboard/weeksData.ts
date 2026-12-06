import type { FitWeek, PlanFitInput } from '@/core/planFit';
import type { Plan } from '@/core/types';
import type { WeekPart, WeekRow } from '@/core/weekHistory';

import { dayKey } from '@/core/aggregate';
import { DAY_MS } from '@/core/calibration';
import { evaluatePlans } from '@/core/planFit';
import { convertWeekly, PLAN_LABELS } from '@/core/plans';
import { formatDollars, formatPercent } from '@/dashboard/format';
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

/**
 * The Plans tab's estimate for a finished week, when it exceeds the reading at the displayed precision. On the week's
 * own plan like its peak: a week of the current plan has the same numbers as the Plans chart.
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

/** Where the typical week (`median`, on `plan`) falls on a week's bar, which shows the week's own plan; capped at the bar's end. */
export function typicalTick(week: WeekRow, median: number, plan: Plan): { left: number; text: string } {
  const other = otherPlan(week, plan);
  if (!other)
    return { left: Math.min(median, 100), text: `Typical week: ${formatPercent(median)}` };
  const onOther = convertWeekly(median, plan, other);
  return { left: Math.min(onOther, 100), text: `Typical week: ${formatPercent(onOther)} of ${PLAN_LABELS[other]} (${formatPercent(median)} of ${PLAN_LABELS[plan]})` };
}

/** The median of the finished weeks' estimates on the current plan, when it exceeds `medianPercent`; the Plans tab's "Typical week". */
export function uncappedMedian(planFit: PlanFitInput, medianPercent: number | undefined): number | undefined {
  if (medianPercent === undefined)
    return undefined;
  const typical = evaluatePlans(planFit).find(fit => fit.plan === planFit.plan)?.typical;
  return typical !== undefined && differs(typical, medianPercent) ? typical : undefined;
}

/** Why a week's estimate (from `uncappedOf`) is above its reading: how long was hidden, and by what. */
export function uncappedTip(week: WeekRow, fit: FitWeek, plan: Plan, timeZone: string): string {
  const when = (iso: string) => `${formatSessionDay(dayKey(Date.parse(iso), timeZone))} ${formatTime(iso, timeZone)}`;
  const firstHit = week.limitHits?.[0];
  const reasons = [
    week.pressureAt ? `the limit was close by ${when(week.pressureAt)}` : firstHit && `the weekly limit was hit on ${when(firstHit)}`,
    week.blockedSessions > 0 && `${week.blockedSessions} ${week.blockedSessions === 1 ? 'session' : 'sessions'} blocked by a 5-hour limit`,
    week.transcriptsFrom && `before the oldest transcript, from ${when(week.transcriptsFrom)}`,
  ].filter(Boolean);
  const why = reasons.length > 0 ? reasons.join(', ') : 'before you subscribed';
  const other = otherPlan(week, plan);
  return `At least ${formatPercent(fit.floor)}${other ? ` of ${PLAN_LABELS[other]}` : ''}: ${daysText(fit.hiddenHours)} were hidden (${why}) and filled at your typical pace.`;
}

/**
 * Why a week is flagged as restarted: when and why its usage restarted, each part's %, and how the peak adds them up on `plan`.
 * Only for a week with `parts` or a plan change.
 */
export function restartTip(week: WeekRow, plan: Plan, timeZone: string): string {
  const parts = week.parts;
  if (!parts || parts.length < 2)
    return 'The plan changed in this week without a usage reset: the % after the change covers the whole week on the new plan.';
  const when = (iso: string) => `${formatSessionDay(dayKey(Date.parse(iso), timeZone))} ${formatTime(iso, timeZone)}`;
  const label = (part: WeekPart) => PLAN_LABELS[part.plan];
  const percent = (part: WeekPart) => `${part.percentEstimated ? '~' : ''}${formatPercent(part.planPercent)} of ${label(part)}`;
  const restarts = parts.slice(1).map((part, i) => parts[i]!.plan === part.plan
    ? `Usage reset on ${when(part.start)}, without a plan change.`
    : `Usage restarted with the change to ${label(part)} on ${when(part.start)}.`);
  const lines = parts.map((part, i) => {
    const from = i > 0 ? `from ${when(part.start)}` : '';
    const until = i < parts.length - 1 ? `until ${when(part.end)}` : '';
    return `${label(part)} ${[from, until].filter(Boolean).join(' ')}: ${percent(part)}`;
  });
  return [...restarts, ...lines, `The peak adds the parts up, on ${PLAN_LABELS[plan]}.`].join('\n');
}

/** Up to two project names, then "+n". */
export function projectsText(week: WeekRow): string {
  const names = week.projects.map(p => p.name);
  if (names.length === 0)
    return '–';
  return week.projectCount > 2 ? `${names.slice(0, 2).join(', ')} +${week.projectCount - 2}` : names.join(', ');
}

/** The chart's top, in % of the weekly limit: a bar or an estimate past it is cut there. */
export const CHART_TOP = 150;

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

/** One week of the Peak per week chart. */
export interface PeakBar {
  /** How far a week that hid days would have gone, on the week's own plan. */
  over?: number;
  /** The week's peak % on its own plan; absent without a percent. */
  peak?: number;
  /** Where the week in progress is projected to end, when that is past its peak. */
  projected?: number;
  week: WeekRow;
}

/** The weeks oldest first, each with its estimate without the limit and, for the one in progress, the projection at its reset (`median`, on the current plan). */
export function peakBars(weeks: readonly WeekRow[], planFit: PlanFitInput, median: number | undefined): PeakBar[] {
  return [...weeks].reverse().map((week) => {
    const peak = week.planPercent ?? week.percent;
    const over = uncappedOf(planFit, week)?.demand;
    const projected = week.inProgress && peak !== undefined && median !== undefined && median > peak ? median : undefined;
    return { over, peak, projected, week };
  });
}

/** "~38%", "98% → 134%": the peak and where it would have, or will, end. */
export function barLabel({ over, peak, projected, week }: PeakBar): { arrow?: string; peak: string } | undefined {
  if (peak === undefined)
    return undefined;
  const end = over ?? projected;
  return { arrow: end === undefined ? undefined : `→ ${formatPercent(end)}`, peak: `${week.percentEstimated ? '~' : ''}${formatPercent(peak)}` };
}

/** Width in px a bar needs for its value label, and for its date under the plot. */
export const VALUE_WIDTH = 36;
export const DATE_WIDTH = 52;
/** The % scale beside a week chart's plot. */
export const SCALE_TICKS = [0, 50, 100, 150];

/** Every how-many-th label fits when each bar is `perBar` px wide and a label needs `width` px; 1 when all fit. */
export const labelStep = (perBar: number | undefined, width: number) => (perBar === undefined || perBar <= 0 ? 1 : Math.max(1, Math.ceil(width / perBar)));

/** "2 hit the limit, 1 blocked"; empty when neither happened. Weekly-limit hits count as blocked, like the chart's tooltip. */
export function sessionsFlag(week: WeekRow): string {
  const blocked = week.blockedSessions + (week.limitHits?.length ?? 0);
  return [week.cappedSessions > 0 && `${week.cappedSessions} hit the limit`, blocked > 0 && `${blocked} blocked`].filter(Boolean).join(', ');
}
