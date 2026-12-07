import type { FiveHourSpan } from './sessions.ts';
import type { ShiftPair, Shifts } from './shifts.ts';
import type { Plan, PlanPeriod } from './types.ts';
import type { WeekHistory, WeekRow } from './weekHistory.ts';

import { HOUR_MS, WEEK_MS } from './calibration.ts';
import { convertPercent, convertWeekly, PLAN_PRICES, planAt, PLANS } from './plans.ts';
import { DEFAULT_PAIR } from './shifts.ts';
import { median, quantile } from './stats.ts';

/** Completed weeks needed before a plan comparison says anything. */
export const MIN_FIT_WEEKS = 3;
/** A plan whose busiest week stays under this % of its limit is too big when a cheaper plan holds the weeks; the smallest that does fits with room to grow. */
export const TOO_BIG_BELOW = 50;
/** Hours a month a plan may block you and still fit. */
export const FIT_MAX_HOURS = 12;
/** Hours a month a plan may block you and still be tight rather than too small. */
export const TIGHT_MAX_HOURS = 48;
/** Hours a month under which a plan does not block you: the alternative to a recommended plan that does. */
export const ALTERNATIVE_BELOW_HOURS = 1;
/** Observed hours the comparison weeks need together before their pace fills the hidden time. */
export const MIN_OBSERVED_WEEK_HOURS = 72;
/** Observed hours the sessions need together before their pace fills the hidden time. */
export const MIN_OBSERVED_SESSION_HOURS = 10;
/** Share of the uncapped sessions, ranked by their cost in a capped session's first hours, whose slowdown sets the capped one's pace. */
export const BUSY_START_QUANTILE = 0.75;
/** Busy uncapped sessions needed before their slowdown sets a capped session's pace. */
export const MIN_BUSY_SESSIONS = 5;
/** A week or session at this % of a limit has hit it. */
const LIMIT = 100;
const WEEKS_PER_MONTH = 52 / 12;

export interface FitWeek {
  /** API-equivalent dollars of the week. */
  cost: number;
  /** Estimated demand on the current plan: the final % plus the time the limit, or a missing subscription, hid at the typical pace. */
  demand: number;
  /** Not a final reading, or `demand` exceeds `floor`. */
  estimated: boolean;
  /** The final %, on the current plan: the minimum the week took. */
  floor: number;
  /** Hours of the week that the limit, a capped session or a missing subscription hid. */
  hiddenHours: number;
  /** The week's length in hours. */
  hours: number;
  /** Hours the week's limit blocked the user on the plan it ran on, from the real hit to the reset; absent without a hit, and for a week on several plans. */
  ownBlocked?: number;
  /** For a week whose usage restarted, each part's estimated demand on the current plan, in the order of its `parts`. */
  parts?: { demand: number }[];
  /** The plans the week was used on, oldest first: more than one when its usage restarted on a plan change. */
  plans: Plan[];
  shifts: Shifts;
  /** ISO. */
  start: string;
}

export interface FitSession {
  /** Estimated peak % of a finished 5-hour window on the current plan: the peak plus the time a cap hid, filled at `pace`. */
  demand: number;
  estimated: boolean;
  /** The window's peak, on the current plan. */
  floor: number;
  /** Hours from the limit to the window's end: the time it hid; 0 when the window was not capped. */
  hiddenHours: number;
  /** The window's length in hours. */
  hours: number;
  /** Hours the limit blocked the user on the plan the window ended on, from its first rate-limit hit or its cap at 100 % to its end; absent without either. */
  ownBlocked?: number;
  /** What filled the hidden time: the session's own pace, slowed as the busy sessions slow, or the typical pace of all sessions. */
  pace: 'own' | 'typical';
  /** The plan the window ended on: its peak was read on it, before the conversion to the current plan. */
  plan: Plan;
  shifts: Shifts;
  /** ISO, the window's start. */
  start: string;
}

/** What the plan comparison is computed from: the last weeks and 5-hour sessions, on the current plan. */
export interface PlanFitInput {
  /** The plan the demands are expressed on. */
  plan: Plan;
  /** Finished 5-hour windows of the compared weeks, oldest first. */
  sessions: FitSession[];
  /** Finished 5-hour windows of the week in progress, estimated the same way: shown on the Sessions tab, never compared. */
  thisWeekSessions: FitSession[];
  /** For a week in progress whose usage restarted, the demand of each part before the running one, as `FitWeek.parts`: shown on the Weeks tab, never compared. */
  thisWeekParts?: { demand: number }[];
  /** API-equivalent dollars at 100% of the current plan's weekly limit; from the calibration. */
  weeklyBudget?: number;
  /** Completed weeks, oldest first. */
  weeks: FitWeek[];
}

export type FitVerdict = 'fits' | 'tight' | 'tooBig' | 'tooSmall';

export interface PlanFit {
  /** Typical month at API prices that fits under the limit, over the price; absent without a calibration. */
  apiValueRatio?: number;
  /** Hours a month the plan's weekly and 5-hour limits would have kept the user waiting. */
  blockedPerMonth: number;
  /** Highest weekly %. */
  busiest: number;
  /** Highest weekly minimum: the busiest week took at least this much. */
  busiestFloor: number;
  plan: Plan;
  /** USD per month. */
  price: number;
  /** 5-hour windows with blocked hours; absent on a plan without a 5-hour limit. */
  sessionsCapped?: number;
  /** Median weekly %. */
  typical: number;
  /** Median weekly minimum. */
  typicalFloor: number;
  verdict: FitVerdict;
  /** Weeks with blocked hours. */
  weeksCut: number;
}

/** A demand after moving `share` of the work of a pair's source family to its target: `shift` is the share of the cost that saves. */
export const shifted = (demand: number, share: number, shift = 0): number => demand * (1 - share * shift);

/** Whether a week ran on `plan` alone: its readings are on that plan's own limit. */
const ranOn = (week: FitWeek, plan: Plan) => week.plans.length === 1 && week.plans[0] === plan;

/**
 * Each week's % of `plan`'s limit, with `share` of the work of `pair`'s source moved to its target. On the one plan a
 * week ran on it is the reading; on any other plan, or for a week on several, the estimate without the limit.
 */
export function weekPercents(input: PlanFitInput, plan: Plan, share: number, pair: ShiftPair = DEFAULT_PAIR): number[] {
  return input.weeks.map(week => convertWeekly(shifted(ranOn(week, plan) ? week.floor : week.demand, share, week.shifts[pair]), input.plan, plan));
}

/** Each week's minimum % of `plan`'s limit, as `weekPercents` has the estimates. */
export function weekFloors(input: PlanFitInput, plan: Plan, share: number, pair: ShiftPair = DEFAULT_PAIR): number[] {
  return input.weeks.map(week => convertWeekly(shifted(week.floor, share, week.shifts[pair]), input.plan, plan));
}

/** Hours of a span of `hours` that an estimate of `percent` of a limit would have blocked: the share of the demand it could not take. */
const blockedBy = (percent: number, hours: number) => (percent >= LIMIT ? hours * (1 - LIMIT / percent) : 0);

/**
 * The hours a limit blocked: those measured on the plan the span ran on, else the estimate. A measured block never
 * outlasts what the estimate (the shifted one when work is moved) leaves over the limit, so the count does not jump
 * at the first share. A week with no pace to fill its hidden time (demand equal to its reading) has an estimate of
 * 100% of its own plan, so it counts as blocking nothing even when measured: the estimate is all that is known of it.
 */
function blockedHours(estimate: number, measured: number | undefined): number {
  return measured === undefined ? estimate : Math.min(measured, estimate);
}

/** How each plan would have held the weeks and sessions of `input`, Pro first. */
export function evaluatePlans(input: PlanFitInput, share = 0, pair: ShiftPair = DEFAULT_PAIR): PlanFit[] {
  // The hidden part of a week is the cost of its extra %, at the current plan's dollars per %.
  const dollarsPerPercent = input.weeklyBudget === undefined ? 0 : input.weeklyBudget / LIMIT;
  const weekCosts = input.weeks.map(week => shifted(week.cost + (week.demand - week.floor) * dollarsPerPercent, share, week.shifts[pair]));
  const demandCost = median(weekCosts) ?? 0;
  const fits = PLANS.map((plan): PlanFit => {
    const percents = weekPercents(input, plan, share, pair);
    const floors = weekFloors(input, plan, share, pair);
    const weekBlocked = input.weeks.map(week => blockedHours(
      blockedBy(convertWeekly(shifted(week.demand, share, week.shifts[pair]), input.plan, plan), week.hours),
      ranOn(week, plan) ? week.ownBlocked : undefined,
    ));
    // A window blocked after its week ran out on this plan adds no time: the week's block already covers it.
    const hasFiveHour = convertPercent(LIMIT, input.plan, plan, 'fiveHour') !== undefined;
    let sessionHours = 0;
    let sessionsCapped = 0;
    for (const s of hasFiveHour ? input.sessions : []) {
      const percent = convertPercent(shifted(s.demand, share, s.shifts[pair]), input.plan, plan, 'fiveHour');
      if (percent === undefined)
        continue;
      const blocked = blockedHours(blockedBy(percent, s.hours), s.plan === plan ? s.ownBlocked : undefined);
      if (blocked > 0)
        sessionsCapped++;
      const sessionEnd = Date.parse(s.start) + s.hours * HOUR_MS;
      const week = input.weeks.findIndex(w => Date.parse(s.start) >= Date.parse(w.start) && Date.parse(s.start) < Date.parse(w.start) + WEEK_MS);
      const ranOut = week < 0 ? Infinity : Date.parse(input.weeks[week]!.start) + input.weeks[week]!.hours * HOUR_MS - weekBlocked[week]! * HOUR_MS;
      sessionHours += Math.max(0, blocked - Math.max(0, sessionEnd - ranOut) / HOUR_MS);
    }
    const busiest = Math.max(0, ...percents);
    const blockedPerMonth = input.weeks.length === 0 ? 0 : (weekBlocked.reduce((sum, h) => sum + h, 0) + sessionHours) * WEEKS_PER_MONTH / input.weeks.length;
    // Plan limits are multiples of each other, so this plan's weekly dollars follow from the current plan's.
    const budget = input.weeklyBudget === undefined ? undefined : input.weeklyBudget / convertWeekly(1, input.plan, plan);
    return {
      apiValueRatio: budget === undefined ? undefined : Math.min(demandCost, budget) * WEEKS_PER_MONTH / PLAN_PRICES[plan],
      blockedPerMonth,
      busiest,
      busiestFloor: Math.max(0, ...floors),
      plan,
      price: PLAN_PRICES[plan],
      sessionsCapped: hasFiveHour ? sessionsCapped : undefined,
      typical: median(percents) ?? 0,
      typicalFloor: median(floors) ?? 0,
      verdict: blockedPerMonth <= FIT_MAX_HOURS ? 'fits' : blockedPerMonth <= TIGHT_MAX_HOURS ? 'tight' : 'tooSmall',
      weeksCut: weekBlocked.filter(h => h > 0).length,
    };
  });
  // Plans go cheapest first. Roomy is only too much next to a cheaper plan that fits: the smallest that does fits.
  return fits.map((fit, i) => (fit.verdict === 'fits' && fit.busiest < TOO_BIG_BELOW && i > 0 && fits[i - 1]!.verdict === 'fits' ? { ...fit, verdict: 'tooBig' } : fit));
}

/** The cheapest plan that fits, else the cheapest tight one, else the one that blocks least (the cheaper on a tie). */
export function bestPlan(fits: readonly PlanFit[]): PlanFit {
  const cheapest = (verdict: FitVerdict) => fits.filter(fit => fit.verdict === verdict).sort((a, b) => a.price - b.price)[0];
  return cheapest('fits') ?? cheapest('tight') ?? [...fits].sort((a, b) => a.blockedPerMonth - b.blockedPerMonth || a.price - b.price)[0]!;
}

/** When `best` blocks an hour a month or more, the cheapest dearer plan that blocks less than an hour. */
export function alternativeTo(fits: readonly PlanFit[], best: PlanFit): PlanFit | undefined {
  if (best.blockedPerMonth < ALTERNATIVE_BELOW_HOURS)
    return undefined;
  return fits.filter(fit => fit.price > best.price && fit.blockedPerMonth < ALTERNATIVE_BELOW_HOURS).sort((a, b) => a.price - b.price)[0];
}

export interface PlanFitSource {
  /** % of the weekly limit per dollar, when calibrated. */
  calibrationK?: number;
  plan: Plan;
  planHistory: readonly PlanPeriod[];
  /** The 5-hour windows, as `fiveHourSpans` builds them, with their shifts (`withShifts`). */
  sessionWindows: readonly (FiveHourSpan & { shifts?: Shifts })[];
  /** Epoch ms of the subscription's start: what happened before it is not the user's demand. */
  subscriptionStart?: number;
  weekHistory: WeekHistory;
  /** API-equivalent dollars between two epoch ms. */
  costBetween: (from: number, to: number) => number;
}

const hours = (ms: number) => Math.max(0, ms) / HOUR_MS;

/** Hours from each hit to the end of the part it hit in, added up; undefined when no part has a hit. */
function ownBlockedOfWeek(week: WeekRow): number | undefined {
  const spans = week.parts ?? [week];
  const hit = spans.filter(span => span.hitAt !== undefined);
  return hit.length === 0 ? undefined : hit.reduce((sum, span) => sum + hours(Date.parse(span.end) - Date.parse(span.hitAt!)), 0);
}

/** Hours from a window's first rate-limit hit, or its cap when that was at 100 %, to its end; undefined without either. */
function ownBlockedOfWindow(w: FiveHourSpan): number | undefined {
  const start = Date.parse(w.start);
  const end = Date.parse(w.end);
  const times = [
    ...(w.limitHits ?? []).map(ts => Math.min(Math.max(Date.parse(ts), start), end)),
    ...w.cappedAt !== undefined && (w.capPercent ?? 0) >= LIMIT ? [Date.parse(w.cappedAt)] : [],
  ];
  return times.length === 0 ? undefined : hours(end - Math.min(...times));
}

/** A pace in %/hour from pooled usage and observed time; absent when too little time was observed. */
function pooledPace(percent: number, observedHours: number, minHours: number): number | undefined {
  return observedHours >= minHours ? percent / observedHours : undefined;
}

interface WeekSpan {
  /** The % when the demand stopped showing, on the current plan; the parts' added up. */
  cutoffPercent: number;
  hiddenHours: number;
  observedHours: number;
  /** The cutoff % of the parts with observed time: what the pace pools. */
  pacePercent: number;
  /** Each part's own cutoff, hidden time and final %, on the current plan, for a week whose usage restarted. */
  parts?: { cutoffPercent: number; final: number; hiddenHours: number }[];
  week: WeekRow;
}

/** What a span reads of a part: the window's one part when it never restarted. */
interface SpanPart {
  end: number;
  percent: number;
  pressureAt?: number;
  pressurePercent?: number;
  /** Where the oldest transcript starts, for a week estimated from transcripts that started before it. */
  seenFrom?: number;
  start: number;
}

/**
 * Splits a week into the time its usage shows the demand (observed) and the
 * time it does not (hidden): before the subscription, before the oldest
 * transcript (for a week estimated from transcripts), after the cutoff (the
 * pressure point or a weekly hit, whichever came first), and inside 5-hour
 * sessions after they were capped. A week whose usage restarted is split per
 * part, each with its own cutoff, and the spans are added up.
 */
function weekSpan(week: WeekRow, sessionWindows: readonly FiveHourSpan[], subscriptionStart: number | undefined): WeekSpan {
  const parts: SpanPart[] = week.parts
    ? week.parts.map(part => ({
        end: Date.parse(part.end),
        percent: part.percent,
        pressureAt: part.pressureAt === undefined ? undefined : Date.parse(part.pressureAt),
        pressurePercent: part.pressurePercent,
        start: Date.parse(part.start),
      }))
    : [{
        end: Date.parse(week.end),
        percent: week.percent!,
        pressureAt: week.pressureAt === undefined ? undefined : Date.parse(week.pressureAt),
        pressurePercent: week.pressurePercent,
        seenFrom: week.transcriptsFrom === undefined ? undefined : Date.parse(week.transcriptsFrom),
        start: Date.parse(week.start),
      }];
  const span: WeekSpan = { cutoffPercent: 0, hiddenHours: 0, observedHours: 0, pacePercent: 0, parts: week.parts && [], week };
  for (const { end, percent: final, pressureAt = Infinity, pressurePercent, seenFrom, start } of parts) {
    const observedStart = Math.min(end, Math.max(start, subscriptionStart ?? start, seenFrom ?? start));
    const hitAt = Math.min(Infinity, ...(week.limitHits ?? []).map(ts => Date.parse(ts)).filter(at => at >= start && at < end));
    const cutoff = Math.max(observedStart, Math.min(pressureAt, hitAt, end));
    // The pressure reading stands for the cutoff only when it is the cutoff; after an earlier hit the final % is what the limit froze.
    const cutoffPercent = pressureAt <= hitAt && pressurePercent !== undefined ? Math.min(final, pressurePercent) : final;
    let blocked = 0;
    for (const window of sessionWindows) {
      const cappedAt = window.cappedAt === undefined ? undefined : Date.parse(window.cappedAt);
      if (cappedAt !== undefined && cappedAt >= observedStart && cappedAt < cutoff)
        blocked += Math.min(Date.parse(window.end), cutoff) - cappedAt;
    }
    const observedHours = hours(cutoff - observedStart - blocked);
    const hiddenHours = hours(observedStart - start + end - cutoff + blocked);
    span.parts?.push({ cutoffPercent, final, hiddenHours });
    span.cutoffPercent += cutoffPercent;
    span.hiddenHours += hiddenHours;
    span.observedHours += observedHours;
    // A part without observed time has no usage the pace could come from.
    if (observedHours > 0)
      span.pacePercent += cutoffPercent;
  }
  return span;
}

/** A finished window's peak and cap on the current plan, with its observed and hidden hours. */
interface MeasuredWindow {
  capPercent: number;
  /** The plan the window ended on. */
  from: Plan;
  hidden: number;
  observed: number;
  peak: number;
  w: FiveHourSpan & { shifts?: Shifts };
}

/** Undefined when the window ran on a plan without a 5-hour limit, or `plan` has none: it has no % on the other. */
function measureWindow(w: FiveHourSpan & { shifts?: Shifts }, plan: Plan, planHistory: readonly PlanPeriod[]): MeasuredWindow | undefined {
  // A window can start just before an upgrade, so its plan is the one it ended on.
  const from = planAt(planHistory, new Date(Date.parse(w.end) - 1).toISOString());
  const cappedAt = w.cappedAt === undefined ? undefined : Date.parse(w.cappedAt);
  const peak = convertPercent(w.peak!, from, plan, 'fiveHour');
  const capPercent = cappedAt === undefined ? peak : convertPercent(w.capPercent ?? LIMIT, from, plan, 'fiveHour');
  if (peak === undefined || capPercent === undefined)
    return undefined;
  return {
    capPercent,
    from,
    hidden: cappedAt === undefined ? 0 : hours(Date.parse(w.end) - cappedAt),
    observed: hours((cappedAt ?? Date.parse(w.end)) - Date.parse(w.start)),
    peak,
    w,
  };
}

/**
 * The ratio of the later pace to the early pace of the busiest uncapped
 * sessions of `pool` (cost in their first `observedMs` at or above the
 * `BUSY_START_QUANTILE`, and above 0), both in dollars per hour. Undefined
 * with fewer than `MIN_BUSY_SESSIONS` of them.
 */
function slowdownAfter(observedMs: number, pool: readonly MeasuredWindow[], costBetween: PlanFitSource['costBetween']): number | undefined {
  const rows = pool
    .filter(({ w }) => Date.parse(w.end) - Date.parse(w.start) > observedMs)
    .map(({ w }) => {
      const start = Date.parse(w.start);
      return { early: costBetween(start, start + observedMs), late: costBetween(start + observedMs, Date.parse(w.end)), lateMs: Date.parse(w.end) - start - observedMs };
    });
  const threshold = quantile(rows.map(row => row.early), BUSY_START_QUANTILE);
  const busy = rows.filter(row => row.early > 0 && row.early >= threshold!);
  if (busy.length < MIN_BUSY_SESSIONS)
    return undefined;
  const early = busy.length * observedMs;
  const late = busy.reduce((sum, row) => sum + row.lateMs, 0);
  const slowdown = (busy.reduce((sum, row) => sum + row.late, 0) / late) / (busy.reduce((sum, row) => sum + row.early, 0) / early);
  return Number.isFinite(slowdown) ? slowdown : undefined;
}

/**
 * The finished weeks with a percent and the finished 5-hour windows with a
 * peak since the oldest of those weeks, on the current plan. A week whose usage
 * restarted counts its parts added up. A reading stops
 * where a limit stopped the user, so each demand is the reading plus the time
 * the limit hid. A week's hidden time is filled at the user's typical weekly
 * pace. A capped session's is filled at its own pace before the cap, slowed
 * as the busiest uncapped sessions slow down after the same hours; without
 * enough of those, at the typical pace of all sessions.
 * The finished windows of the week in progress get the same estimate, apart.
 */
export function buildPlanFitInput({ calibrationK, costBetween, plan, planHistory, sessionWindows, subscriptionStart, weekHistory }: PlanFitSource): PlanFitInput {
  const spans = weekHistory.weeks
    .filter(week => !week.inProgress && week.percent !== undefined)
    .reverse()
    .map(week => weekSpan(week, sessionWindows, subscriptionStart));
  const weekPace = pooledPace(
    spans.reduce((sum, span) => sum + span.pacePercent, 0),
    spans.reduce((sum, span) => sum + span.observedHours, 0),
    MIN_OBSERVED_WEEK_HOURS,
  );
  const demandOf = (floor: number, cutoffPercent: number, hiddenHours: number) => (weekPace === undefined ? floor : Math.max(floor, cutoffPercent + hiddenHours * weekPace));
  const weeks = spans.map(({ cutoffPercent, hiddenHours, parts, week }): FitWeek => {
    const floor = week.percent!;
    const demand = demandOf(floor, cutoffPercent, hiddenHours);
    const plans = week.parts ? [...new Set(week.parts.map(part => part.plan))] : [week.plan ?? plan];
    return {
      cost: week.cost,
      demand,
      estimated: week.percentEstimated === true || demand > floor,
      floor,
      hiddenHours,
      hours: hours(Date.parse(week.end) - Date.parse(week.start)),
      ownBlocked: plans.length === 1 ? ownBlockedOfWeek(week) : undefined,
      ...parts && { parts: parts.map(part => ({ demand: demandOf(part.final, part.cutoffPercent, part.hiddenHours) })) },
      plans,
      shifts: week.shifts ?? {},
      start: week.start,
    };
  });

  const inWeek = (w: FiveHourSpan, start: string) => Date.parse(w.start) >= Date.parse(start) && Date.parse(w.start) < Date.parse(start) + WEEK_MS;
  const finished = sessionWindows
    .filter(w => !w.inProgress && w.peak !== undefined)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  // Only the windows that started inside a kept week set the pace and are compared: weeks without a percent have no say.
  const kept = finished.filter(w => weeks.some(week => inWeek(w, week.start))).flatMap(w => measureWindow(w, plan, planHistory) ?? []);
  const sessionPace = pooledPace(
    kept.reduce((sum, s) => sum + s.capPercent, 0),
    kept.reduce((sum, s) => sum + s.observed, 0),
    MIN_OBSERVED_SESSION_HOURS,
  );
  const uncapped = kept.filter(({ w }) => w.cappedAt === undefined);
  const toFit = ({ capPercent, from, hidden, observed, peak, w }: MeasuredWindow): FitSession => {
    const slowdown = w.cappedAt === undefined || observed <= 0 ? undefined : slowdownAfter(observed * HOUR_MS, uncapped, costBetween);
    const pace = slowdown === undefined ? sessionPace : (capPercent / observed) * slowdown;
    const demand = pace === undefined || w.cappedAt === undefined ? peak : Math.max(peak, capPercent + hidden * pace);
    return {
      demand,
      estimated: w.peakEstimated === true || demand > peak,
      floor: peak,
      hiddenHours: hidden,
      hours: hours(Date.parse(w.end) - Date.parse(w.start)),
      ownBlocked: ownBlockedOfWindow(w),
      pace: slowdown === undefined ? 'typical' : 'own',
      plan: from,
      shifts: w.shifts ?? {},
      start: w.start,
    };
  };
  const thisWeek = weekHistory.weeks.find(week => week.inProgress);
  const thisWeekSessions = thisWeek
    ? finished.filter(w => inWeek(w, thisWeek.start)).flatMap(w => measureWindow(w, plan, planHistory) ?? []).map(toFit)
    : [];
  // The running part has no final % yet; the ones before it ended at their restart.
  const thisWeekParts = thisWeek?.parts && weekSpan(thisWeek, sessionWindows, subscriptionStart).parts!.slice(0, -1).map(part => ({ demand: demandOf(part.final, part.cutoffPercent, part.hiddenHours) }));

  return { plan, sessions: kept.map(toFit), thisWeekSessions, ...thisWeekParts && { thisWeekParts }, weeklyBudget: calibrationK ? LIMIT / calibrationK : undefined, weeks };
}
