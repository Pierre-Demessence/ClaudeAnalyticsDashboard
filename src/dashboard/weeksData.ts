import type { FitWeek, PlanFitInput } from '@/core/planFit';
import type { WeekHistory, WeekPart, WeekRow } from '@/core/weekHistory';

import { dayKey } from '@/core/aggregate';
import { DAY_MS } from '@/core/calibration';
import { convertWeekly, PLAN_LABELS } from '@/core/plans';
import { median } from '@/core/stats';
import { formatDollars, formatPercent, formatUsd } from '@/dashboard/format';
import { differs } from '@/dashboard/plansData';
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
 * The tile's foot: the total's share of the plan price over the same weeks, "6% of $116", "~" when estimated; "<1%" for a share
 * above 0 that rounds to 0%, which a week the limit stopped makes exactly 0.
 */
export function unusedShareText(stats: WeekHistory['stats']): string | undefined {
  const total = stats.unusedValue;
  if (!total)
    return undefined;
  const share = total.amount / total.price * 100;
  return `${total.estimated ? '~' : ''}${share > 0 && share < 0.5 ? '<1%' : formatPercent(share)} of ${formatDollars(total.price)}`;
}

/**
 * The estimate without the limit for a finished week the limit stopped (`hitAt`), when it exceeds the reading at the
 * displayed precision: a week that only came close shows none, as nothing held it back. On the week's own plan like its
 * peak. The Plans tab shows the reading on the plan a week ran on, so only its other plans show this estimate.
 */
export function uncappedOf(planFit: PlanFitInput, week: WeekRow): FitWeek | undefined {
  if (week.inProgress || week.percent === undefined || week.hitAt === undefined)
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

/**
 * A restarted week's parts, one line each: its plan, its span and its %. The pill says whether it was a reset or a
 * plan change. Only for a week with `parts` or a plan change.
 */
export function restartTip(week: WeekRow, timeZone: string): string {
  const parts = week.parts;
  if (!parts || parts.length < 2)
    return 'The usage did not restart: the % covers the whole week on the new plan.';
  const when = (iso: string) => `${formatSessionDay(dayKey(Date.parse(iso), timeZone))} ${formatTime(iso, timeZone)}`;
  return parts.map((part, i) => {
    const span = i < parts.length - 1 ? `until ${when(part.end)}` : `from ${when(part.start)}`;
    return `${PLAN_LABELS[part.plan]} ${span}: ${partText(part)}`;
  }).join('\n');
}

/**
 * The tooltip of one part of a restarted week: its span as the title; the line under the week's date names the
 * restart. Its % only when its label is not drawn (`withPercent`): a narrow column drops it.
 */
export function partTip(week: WeekRow, index: number, timeZone: string, withPercent = false): { lines: string[]; title: string } {
  const part = week.parts![index]!;
  const when = (iso: string) => `${formatSessionDay(dayKey(Date.parse(iso), timeZone))} ${formatTime(iso, timeZone)}`;
  return { lines: withPercent ? [`${partText(part)} of ${PLAN_LABELS[part.plan]}`] : [], title: `${when(part.start)} → ${when(part.end)}` };
}

/** What restarted a week's usage, for the line under its date: "Pro → Max" for a plan change, "free reset" without one. */
export function restartText(week: WeekRow): string {
  const parts = week.parts ?? [];
  return parts.slice(1).map((part, i) => {
    const previous = parts[i]!;
    return previous.plan === part.plan ? 'free reset' : `${PLAN_LABELS[previous.plan]} → ${PLAN_LABELS[part.plan]}`;
  }).join(', ');
}

/**
 * A restarted week's part's estimate without the limit, on the part's own plan, when the limit stopped the part
 * (`hitAt`) and the estimate exceeds its %. In the week in progress, for the parts before the running one.
 */
export function partUncapped(planFit: PlanFitInput, week: WeekRow, index: number): number | undefined {
  const part = week.parts?.[index];
  if (part?.hitAt === undefined)
    return undefined;
  const demand = week.inProgress
    ? planFit.thisWeekParts?.[index]?.demand
    : planFit.weeks.find(w => w.start === week.start)?.parts?.[index]?.demand;
  if (demand === undefined)
    return undefined;
  const shown = convertWeekly(demand, planFit.plan, part.plan);
  return differs(shown, part.planPercent) ? shown : undefined;
}

/**
 * The week list's estimate without the limit, one per part of a restarted week as its peak shows them: "136% → –";
 * empty when no part has one. No "≈": beside the peak it read as one expression ("33% ≈ 103%"), and the column's
 * header says it is an estimate.
 */
export function listUncappedText(estimates: readonly (number | undefined)[]): string {
  return estimates.some(estimate => estimate !== undefined) ? estimates.map(estimate => (estimate === undefined ? '–' : formatPercent(estimate))).join(' → ') : '';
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

/** Side margin of a bar in its column, as a share of the column: the 14% insets of `.wk-bar`. */
const BAR_INSET = 0.14;

/**
 * Where each part of a restarted week sits in its column, in %: its hover area (`left`, `width`, of the column),
 * which together cover the column, and its bar inside it (`barLeft`, `barRight`, of the area). The bars share the
 * width one bar takes in a plain column.
 */
export function partLayout(count: number): { barLeft: number; barRight: number; left: number; width: number }[] {
  const barEdge = (i: number) => BAR_INSET + (1 - 2 * BAR_INSET) * i / count;
  return Array.from({ length: count }, (_, i) => {
    const left = i === 0 ? 0 : barEdge(i);
    const right = i === count - 1 ? 1 : barEdge(i + 1);
    const width = right - left;
    return { barLeft: (barEdge(i) - left) / width * 100, barRight: (right - barEdge(i + 1)) / width * 100, left: left * 100, width: width * 100 };
  });
}

/**
 * Size in px of a value label (`.wk-value`, 11.5 px semibold): an estimate, not a measure, of its width per character
 * (a digit is about 6.5 px, "%" about 10), plus its side padding, and its height.
 */
const LABEL_CHAR_WIDTH = 7.5;
const LABEL_PADDING = 6;
const LABEL_HEIGHT = 15;
/** The gap in px between a bar's top and its label. */
const LABEL_GAP = 4;
/** How far in px a label's text may run over the edge of the bar beside it: the glyphs' own side space hides that much. */
const BAR_OVERLAP = 3;

/**
 * Which parts of a restarted week get their % above their bar, in a column `perBar` px wide of a plot `plotHeight` px
 * tall: a label that would sit on another part's bar, or on a label already kept, goes (the part's tooltip then gives
 * it). A part that hit the limit is placed first, then the latest. All of them before the plot is measured.
 */
export function partLabels(parts: readonly { hit?: boolean; percent: number; text: string }[], perBar: number | undefined, plotHeight: number | undefined): boolean[] {
  if (perBar === undefined || plotHeight === undefined)
    return parts.map(() => true);
  const layout = partLayout(parts.length);
  const boxes = parts.map(({ percent, text }, i) => {
    const { barLeft, barRight, left, width } = layout[i]!;
    // The 1 px margins of `.wk-part-bar`.
    const from = perBar * (left + width * barLeft / 100) / 100 + 1;
    const to = perBar * (left + width * (1 - barRight / 100)) / 100 - 1;
    const top = Math.min(percent, CHART_TOP) / CHART_TOP * plotHeight;
    const center = (from + to) / 2;
    const half = text.length * LABEL_CHAR_WIDTH / 2;
    return {
      bar: { from, to, top },
      // The text alone may cover the edge of a bar beside it; with its padding, it must clear another label.
      label: { bottom: top + LABEL_GAP, from: center - half, to: center + half },
      padded: { from: center - half - LABEL_PADDING / 2, to: center + half + LABEL_PADDING / 2 },
    };
  });
  const across = (a: { from: number; to: number }, b: { from: number; to: number }) => a.from < b.to && b.from < a.to;
  const shown = parts.map(() => false);
  const order = parts.map((_, i) => i).sort((a, b) => Number(parts[b]!.hit === true) - Number(parts[a]!.hit === true) || b - a);
  for (const i of order) {
    const { label, padded } = boxes[i]!;
    const onBar = boxes.some(({ bar }, j) => j !== i && across(label, { from: bar.from + BAR_OVERLAP, to: bar.to - BAR_OVERLAP }) && label.bottom < bar.top);
    const onLabel = boxes.some((other, j) => shown[j] && across(padded, other.padded) && Math.abs(label.bottom - other.label.bottom) < LABEL_HEIGHT);
    shown[i] = !onBar && !onLabel;
  }
  return shown;
}

/** Width in px of a character of the line under a restarted week's date (11.5 px, regular), and the room kept between two. */
const RESTART_CHAR_WIDTH = 6.5;
const RESTART_GAP = 8;

/**
 * Which columns, oldest first, get the line saying what restarted them (`texts`, undefined for a week that did not
 * restart): all of them, unless two restarts so close that their lines would overlap, where the newer one wins.
 */
export function restartLines(texts: readonly (string | undefined)[], perBar: number | undefined): boolean[] {
  const shown = texts.map(text => text !== undefined);
  if (perBar === undefined)
    return shown;
  const half = (i: number) => texts[i]!.length * RESTART_CHAR_WIDTH / 2;
  for (let i = texts.length - 1; i >= 0; i--) {
    if (shown[i])
      shown[i] = !shown.some((other, j) => other && j > i && (j - i) * perBar < half(i) + half(j) + RESTART_GAP);
  }
  return shown;
}

/** Every how-many-th label fits when each bar is `perBar` px wide and a label needs `width` px; 1 when all fit. */
export const labelStep = (perBar: number | undefined, width: number) => (perBar === undefined || perBar <= 0 ? 1 : Math.max(1, Math.ceil(width / perBar)));

/** How many 5-hour sessions of a week hit the limit and how many a rate limit blocked; the week's own weekly-limit hits are not sessions. */
export const sessionsCounts = (week: WeekRow) => ({ blocked: week.blockedSessions, hit: week.cappedSessions });

/** "2 hit the limit, 1 of them blocked": a blocked session hit the limit too; empty when neither happened. */
export function sessionsFlag(week: WeekRow): string {
  const { blocked, hit } = sessionsCounts(week);
  return [hit > 0 && `${hit} hit the limit`, blocked > 0 && `${blocked} ${hit > 0 ? 'of them ' : ''}blocked`].filter(Boolean).join(', ');
}
