import type { MultiplierCheck } from '@/core/multipliers';
import type { FitVerdict, PlanFit, PlanFitInput } from '@/core/planFit';
import type { Plan } from '@/core/types';
import type { BoxKind } from '@/dashboard/VerdictBox';

import { dayKey } from '@/core/aggregate';
import { TOO_BIG_BELOW, weekFloors, weekPercents } from '@/core/planFit';
import { PLAN_LABELS, PLAN_PRICES, PLANS } from '@/core/plans';
import { formatDay, formatDollars, formatPercent } from '@/dashboard/format';

/** The chart's top, in % of the limit: taller bars are cut. */
export const CHART_CAP = 150;
/** Weeks over the limit up to which their dates are listed. */
const LISTED_WEEKS = 3;

/** Shares of Opus work moved to Sonnet, as numbers in text so a `Toggle` can hold them. */
export type ShareKey = '0' | '0.25' | '0.5' | '1';
export const SHARE_OPTIONS: [ShareKey, string][] = [['0', 'None'], ['0.25', '25%'], ['0.5', '50%'], ['1', 'All']];

export const FIT_KIND: Record<FitVerdict, BoxKind> = { close: 'tight', fits: 'good', tooBig: 'big', tooSmall: 'cap' };

/** "50% of Opus work on Sonnet". */
export const shareText = (share: number) => (share === 1 ? 'All Opus work on Sonnet' : `${formatPercent(share * 100)} of Opus work on Sonnet`);

/** Rounded down, so a busiest week just under half the limit never reads "50%". */
const floored = (percent: number) => formatPercent(Math.floor(percent));

/** A percent whose estimate and minimum differ at the displayed precision. */
export const differs = (percent: number, floor: number) => formatPercent(percent) !== formatPercent(floor);

export interface EstimateText {
  /** "≈ 190%" when the estimate is above the minimum, else the plain %. */
  main: string;
  /** "at least 71%", only with an estimate. */
  minimum?: string;
}

/** An estimated % with its minimum: "≈ 190%" over "at least 71%". */
export function estimateText(percent: number, floor: number): EstimateText {
  return differs(percent, floor)
    ? { main: `≈ ${formatPercent(percent)}`, minimum: `at least ${formatPercent(floor)}` }
    : { main: formatPercent(percent) };
}

/** "≈ 29%" when `percent` is an estimate above its minimum, else "29%"; rounded down like `floored`. */
const flooredEstimate = (percent: number, floor: number) => `${differs(percent, floor) ? '≈ ' : ''}${floored(percent)}`;

/** A plan that fits with its busiest week under half its limit: the smallest that holds the weeks, not too big. */
const roomy = (fit: PlanFit) => fit.busiest < TOO_BIG_BELOW && fit.typical > 0;

/** "≈ 2.7×": typical weeks that fit under the limit, rounded down to one decimal (whole from 10). */
function roomText(typical: number): string {
  const ratio = 100 / typical;
  return `≈ ${ratio < 10 ? Math.floor(ratio * 10) / 10 : Math.floor(ratio)}×`;
}

/** "≈ 13×", or a dash without a calibrated budget. */
export const valueText = (ratio: number | undefined) => (ratio === undefined ? '–' : `≈ ${Math.round(ratio)}×`);

/** "Over the limit in 1 of 12 weeks (7 Aug) and 2 of 30 sessions." */
function overText(fit: PlanFit, input: PlanFitInput, timeZone: string, withDates: boolean): string {
  const parts: string[] = [];
  if (fit.weeksOver > 0) {
    const dates = withDates && fit.weeksOver <= LISTED_WEEKS ? ` (${fit.overWeeks.map(start => formatDay(dayKey(Date.parse(start), timeZone))).join(', ')})` : '';
    parts.push(`${fit.weeksOver} of ${input.weeks.length} weeks${dates}`);
  }
  if (fit.sessionsOver > 0)
    parts.push(`${fit.sessionsOver} of ${input.sessions.length} sessions`);
  return `Over the limit in ${parts.join(' and ')}.`;
}

export interface VerdictText {
  detail: string;
  title: string;
}

/** The verdict of one plan's card. */
export function cardVerdict(fit: PlanFit, input: PlanFitInput, timeZone: string): VerdictText {
  const unused = Math.max(0, Math.round(100 - fit.typical));
  switch (fit.verdict) {
    case 'fits':
      return roomy(fit)
        ? { detail: `Room for ${roomText(fit.typical)} a typical week; the smallest plan that holds your weeks.`, title: 'Fits, with room to grow.' }
        : { detail: `A typical week leaves ${unused}% unused.`, title: 'Fits every week and session.' };
    case 'close':
      return { detail: overText(fit, input, timeZone, false), title: 'Close.' };
    case 'tooBig':
      return { detail: `Your busiest week used only ${flooredEstimate(fit.busiest, fit.busiestFloor)} of it; a typical week leaves ${unused}% unused.`, title: 'Too big.' };
    case 'tooSmall':
      return { detail: overText(fit, input, timeZone, false), title: 'Too small.' };
  }
}

/** The verdict of the best plan, which names only that plan. */
export function bestVerdict(fit: PlanFit, input: PlanFitInput, timeZone: string): VerdictText {
  switch (fit.verdict) {
    case 'fits': {
      const uses = `A typical week uses ${estimateText(fit.typical, fit.typicalFloor).main} of it and your busiest week ${estimateText(fit.busiest, fit.busiestFloor).main}`;
      return roomy(fit)
        ? { detail: `${uses}: room for ${roomText(fit.typical)} a typical week.`, title: 'Fits, with room to grow.' }
        : { detail: `${uses}.`, title: 'Fits every week and session.' };
    }
    case 'close':
      return { detail: overText(fit, input, timeZone, true), title: 'Close.' };
    case 'tooBig':
      return { detail: `Your busiest week used only ${flooredEstimate(fit.busiest, fit.busiestFloor)} of it.`, title: 'More than you need.' };
    case 'tooSmall':
      return { detail: overText(fit, input, timeZone, true), title: 'Too small, but the nearest match.' };
  }
}

/**
 * A warning that the numbers are a minimum: a week used on a plan cheaper than `best` went over that plan's limit, so
 * the user may have held back to stay under it. Undefined when none did.
 */
export function heldBackText(best: PlanFit, input: PlanFitInput, share: number): string | undefined {
  const ranInto = PLANS.some((plan) => {
    if (PLAN_PRICES[plan] >= best.price)
      return false;
    const percents = weekPercents(input, plan, share);
    return input.weeks.some((week, i) => week.plans.includes(plan) && percents[i]! >= 100);
  });
  // Unnamed: the best plan's card names no other plan.
  return ranInto
    ? 'Measured on a smaller plan whose limits you ran into: if you held back to stay under them, expect to use more than these numbers show.'
    : undefined;
}

/** The sentence around the amount, so the card can set the amount in bold. */
export interface SwitchAction {
  after: string;
  amount: string;
  before: string;
}

/** What the best plan means for the current one: a tag and, when it differs, what switching does to the bill. */
export function switchText(best: PlanFit, current: PlanFit): { action?: SwitchAction; tag: string } {
  if (best.plan === current.plan)
    return { tag: 'your current plan' };
  const delta = best.price - current.price;
  return {
    tag: `switch from ${PLAN_LABELS[current.plan]}`,
    action: delta < 0
      ? { after: ' / month', amount: formatDollars(-delta), before: 'Saves ' }
      : { after: ' more / month', amount: formatDollars(delta), before: 'Costs ' },
  };
}

export interface ChartBar {
  /** The week's first day, "16 Sept". */
  date: string;
  estimated: boolean;
  /** Height of the solid part, % of the chart: the minimum. Present when the estimate holds hidden time. */
  floorHeight?: number;
  /** Bar height, % of the chart. */
  height: number;
  label: string;
  over: boolean;
  start: string;
  tip: string;
}

/** "3.6 days", "1 day". */
export function daysText(hours: number): string {
  const days = Math.round(hours / 24 * 10) / 10;
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

/** The weeks as bars on `plan`, with `share` of the Opus work moved to Sonnet. */
export function chartBars(input: PlanFitInput, plan: Plan, share: number, timeZone: string): ChartBar[] {
  const percents = weekPercents(input, plan, share);
  const floors = weekFloors(input, plan, share);
  return input.weeks.map((week, i) => {
    const percent = percents[i]!;
    const floor = floors[i]!;
    const over = percent >= 100;
    const hidden = differs(percent, floor);
    const day = formatDay(dayKey(Date.parse(week.start), timeZone));
    const { main } = estimateText(percent, floor);
    const note = hidden
      ? ` At least ${formatPercent(floor)}: ${daysText(week.hiddenHours)} were hidden (by the limit, before you subscribed or before the oldest transcript) and filled at your typical pace.`
      : week.estimated ? ' Estimated: not a final reading.' : '';
    return {
      date: day,
      estimated: week.estimated && !over,
      floorHeight: hidden ? Math.min(floor, CHART_CAP) / CHART_CAP * 100 : undefined,
      height: Math.min(percent, CHART_CAP) / CHART_CAP * 100,
      label: hidden ? main.replace(' ', '') : main,
      over,
      start: week.start,
      tip: `Week of ${day}: ${main} of the ${PLAN_LABELS[plan]} limit${over ? ', over it' : ''}.${note}`,
    };
  });
}

/** The top of a plan card's bars, in % of the limit: the limit mark sits at its middle, a longer bar is cut. */
export const METER_TOP = 200;

/** A card bar's width for `percent` of the limit. */
export const meterWidth = (percent: number) => `${Math.min(percent, METER_TOP) / METER_TOP * 100}%`;

/** Ticks on the ratio scale, a quarter of it apart. */
const RATIO_TICKS = 4;

/** The ratio scale's top in ×: the next multiple of 4 above every advertised and measured ratio, 4 at least, so its ticks are whole. */
export function ratioScale(multipliers: readonly MultiplierCheck[]): number {
  const top = Math.max(0, ...multipliers.flatMap(m => [m.advertised, m.measured?.high ?? 0]));
  return Math.max(RATIO_TICKS, Math.ceil(top / RATIO_TICKS) * RATIO_TICKS);
}

/** The labels of the ratio scale, "0×" to "12×". */
export const ratioTicks = (scale: number) => Array.from({ length: RATIO_TICKS + 1 }, (_, i) => `${scale / RATIO_TICKS * i}×`);

/** Where `ratio` sits on a scale of `scale` ×, as a CSS percentage. */
export const ratioPosition = (ratio: number, scale: number) => `${Math.min(ratio, scale) / scale * 100}%`;
