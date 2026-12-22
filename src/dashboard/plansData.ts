import type { NamedFamily } from '@/core/family';
import type { MultiplierCheck } from '@/core/multipliers';
import type { FitVerdict, FitWeek, PlanFit, PlanFitInput } from '@/core/planFit';
import type { ShiftPair } from '@/core/shifts';
import type { Plan } from '@/core/types';
import type { BoxKind } from '@/dashboard/VerdictBox';

import { dayKey } from '@/core/aggregate';
import { NAMED_FAMILIES } from '@/core/family';
import { MIN_FIT_WEEKS, weekFloors, weekPercents, weekReadings } from '@/core/planFit';
import { PLAN_LABELS, PLAN_PRICES, PLANS } from '@/core/plans';
import { formatDay, formatDollars, formatPercent } from '@/dashboard/format';

/** The chart's top, in % of the limit: taller bars are cut. */
export const CHART_CAP = 150;

/** Whether there are enough weeks to compare plans; without them the tab has nothing for the what-if to re-price. */
export const canCompare = (input: PlanFitInput) => input.weeks.length >= MIN_FIT_WEEKS;

/** Shares of a model's work moved to another, as numbers in text so a `Toggle` can hold them. */
export type ShareKey = '0' | '0.25' | '0.5' | '1';
export const SHARE_OPTIONS: [ShareKey, string][] = [['0', 'None'], ['0.25', '25%'], ['0.5', '50%'], ['1', 'All']];

/** The what-if: `share` of the work of the `from` model family priced as the newest `to` model. */
export interface WhatIfState {
  from: NamedFamily;
  share: ShareKey;
  to: NamedFamily;
}

export const DEFAULT_WHAT_IF: WhatIfState = { from: 'opus', share: '0', to: 'sonnet' };

export const FAMILY_LABELS: Record<NamedFamily, string> = { fable: 'Fable', haiku: 'Haiku', opus: 'Opus', sonnet: 'Sonnet' };

/** The families a model can move to: every one but itself. */
export const targetsOf = (from: NamedFamily): NamedFamily[] => NAMED_FAMILIES.filter(family => family !== from);

export const pairOf = ({ from, to }: WhatIfState): ShiftPair => `${from}>${to}`;

/** Picking the model that is the target as the source moves the target to Sonnet (Opus when the source is Sonnet). */
export function withFrom(state: WhatIfState, from: NamedFamily): WhatIfState {
  return { ...state, from, to: from === state.to ? (from === 'sonnet' ? 'opus' : 'sonnet') : state.to };
}

/**
 * The change in usage the what-if makes, as a fraction: the weeks' demands, at the normal rate, weighted by their size,
 * so a heavy week counts for more. Positive when the target is dearer than the source.
 */
export function usageChange(input: PlanFitInput, share: number, pair: ShiftPair): number {
  const sizeOf = ({ demand, rate = 1 }: FitWeek) => demand * rate;
  const total = input.weeks.reduce((sum, week) => sum + sizeOf(week), 0);
  if (total <= 0)
    return 0;
  return -share * input.weeks.reduce((sum, week) => sum + sizeOf(week) * (week.shifts[pair] ?? 0), 0) / total;
}

/** "Usage −30%", "Usage +140%"; empty with nothing moved. */
export function usageText(share: number, change: number): string {
  if (share <= 0)
    return '';
  const rounded = Math.round(change * 100);
  return `Usage ${rounded < 0 ? '−' : rounded > 0 ? '+' : ''}${Math.abs(rounded)}%`;
}

export const FIT_KIND: Record<FitVerdict, BoxKind> = { fits: 'good', tight: 'tight', tooBig: 'big', tooSmall: 'cap' };
export const FIT_LABEL: Record<FitVerdict, string> = { fits: 'Fits', tight: 'Tight', tooBig: 'Too big', tooSmall: 'Too small' };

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

/** "never", "under 1 h", "≈ 6 h" up to 48 h, then "≈ 3 days". */
export function hoursText(hours: number): string {
  if (hours <= 0)
    return 'never';
  if (hours < 1)
    return 'under 1 h';
  return hours < 48 ? `≈ ${Math.round(hours)} h` : `≈ ${Math.round(hours / 24)} days`;
}

/** "Never blocks you", "Blocks you ≈ 1 h a month". */
const blocksText = (blockedPerMonth: number) => (blockedPerMonth <= 0 ? 'Never blocks you' : `Blocks you ${hoursText(blockedPerMonth)} a month`);

/** The phone row's blocked line: "Never blocks you", "Blocked ≈ 27 days a month". */
export const blockedLine = (blockedPerMonth: number) => (blockedPerMonth <= 0 ? 'Never blocks you' : `Blocked ${hoursText(blockedPerMonth)} a month`);

/** "2 of 10". */
export const cutText = (fit: PlanFit, weeks: number) => `${fit.weeksCut} of ${weeks}`;

/** "1 of 179", or "no limit" on a plan without a 5-hour limit. */
export const cappedText = (fit: PlanFit, sessions: number) => (fit.sessionsCapped === undefined ? 'no limit' : `${fit.sessionsCapped} of ${sessions}`);

/** The phone row's last line: the busiest week, the weeks cut short and the sessions capped. */
export function metaText(fit: PlanFit, weeks: number): string {
  const busiest = `Busiest week ${estimateText(fit.busiest, fit.busiestFloor).main}`;
  const capped = fit.sessionsCapped === undefined
    ? 'no 5-hour limit'
    : `${fit.sessionsCapped} ${fit.sessionsCapped === 1 ? 'session' : 'sessions'} capped`;
  return `${busiest} · ${cutText(fit, weeks)} weeks cut short · ${capped}`;
}

/** "≈ 13×", or a dash without a calibrated budget. */
export const valueText = (ratio: number | undefined) => (ratio === undefined ? '–' : `≈ ${Math.round(ratio)}×`);

export interface VerdictText {
  detail: string;
  title: string;
}

/** The verdict of a plan: how long it blocks you a month and how much of it a typical week uses; a plan too big says so instead. */
export function cardVerdict(fit: PlanFit): VerdictText {
  if (fit.verdict === 'tooBig') {
    const unused = Math.max(0, Math.round(100 - fit.typical));
    return { detail: `Your busiest week used only ${flooredEstimate(fit.busiest, fit.busiestFloor)} of it; a typical week leaves ${unused}% unused.`, title: 'Too big.' };
  }
  return { detail: `A typical week uses ${flooredEstimate(fit.typical, fit.typicalFloor)} of it.`, title: `${blocksText(fit.blockedPerMonth)}.` };
}

/** "Ultra never blocks you, for $100 more a month.": the dearer plan that blocks under an hour a month. */
export function alternativeText(best: PlanFit, alternative: PlanFit): string {
  const blocks = alternative.blockedPerMonth <= 0 ? 'never blocks you' : 'blocks you under 1 h a month';
  return `${PLAN_LABELS[alternative.plan]} ${blocks}, for ${formatDollars(alternative.price - best.price)} more a month.`;
}

/**
 * A warning that the numbers are a minimum: a week used on a plan cheaper than `best` reached that plan's limit, so
 * the user may have held back to stay under it. Judged on the % it read, whatever a usage offer made of it. Undefined
 * when none did.
 */
export function heldBackText(best: PlanFit, input: PlanFitInput, share: number, pair?: ShiftPair): string | undefined {
  const ranInto = PLANS.some((plan) => {
    if (PLAN_PRICES[plan] >= best.price)
      return false;
    const percents = weekReadings(input, plan, share, pair);
    return input.weeks.some((week, i) => week.plans.includes(plan) && percents[i]! >= 100);
  });
  // Unnamed: the best plan's card names no other plan.
  return ranInto
    ? 'Measured partly on a smaller plan whose limits you ran into: if you held back, expect to use more than this.'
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
    return { tag: 'your plan' };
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
  /** The tooltip's lines under the week's dates: its % and, for an estimate, what it rests on. */
  tip: string;
}

/** "3.6 days", "1 day". */
function daysText(hours: number): string {
  const days = Math.round(hours / 24 * 10) / 10;
  return `${days} ${days === 1 ? 'day' : 'days'}`;
}

/** The weeks as bars on `plan`, with `share` of the work of `pair`'s source moved to its target. */
export function chartBars(input: PlanFitInput, plan: Plan, share: number, timeZone: string, pair?: ShiftPair): ChartBar[] {
  const percents = weekPercents(input, plan, share, pair);
  const floors = weekFloors(input, plan, share, pair);
  return input.weeks.map((week, i) => {
    const percent = percents[i]!;
    const floor = floors[i]!;
    const over = percent >= 100;
    const hidden = differs(percent, floor);
    const day = formatDay(dayKey(Date.parse(week.start), timeZone));
    const { main } = estimateText(percent, floor);
    // In a usage offer the reading was lower: the bar is at the normal rate.
    const minimum = week.rate === undefined ? `${formatPercent(floor)} read` : formatPercent(floor);
    const note = hidden
      ? `\nAt least ${minimum} · ${daysText(week.hiddenHours)} hidden`
      : week.estimated ? '\nEstimated: not a final reading' : '';
    return {
      date: day,
      estimated: week.estimated && !over,
      floorHeight: hidden ? Math.min(floor, CHART_CAP) / CHART_CAP * 100 : undefined,
      height: Math.min(percent, CHART_CAP) / CHART_CAP * 100,
      label: hidden ? main.replace(' ', '') : main,
      over,
      start: week.start,
      tip: `${main} of ${PLAN_LABELS[plan]}${over ? ', over the limit' : ''}${note}`,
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
