import type { Offer } from './offers.ts';
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { PartPercent } from './restarts.ts';
import type { FiveHourSpan } from './sessions.ts';
import type { WeekShare } from './share.ts';
import type { Savings, Shifts } from './shifts.ts';
import type { ApiEvent, Plan, PlanPeriod, Snapshot, UsageRecord } from './types.ts';

import { sessionProjects } from './breakdown.ts';
import { DAY_MS, FIVE_HOURS_MS, HOUR_MS, WEEK_MS } from './calibration.ts';
import { limitWeight } from './offers.ts';
import { convertWeekly, PLAN_PRICES, planAt, planChangeWithin } from './plans.ts';
import { createRecordIndex } from './recordIndex.ts';
import { addSavings, shiftsOf } from './shifts.ts';
import { median } from './stats.ts';

/** Weekly % from which a week counts as having hit the limit: at 5 % of the week left, a run is not stopped at once, but the week is as good as spent. */
export const DEFAULT_WEEK_LIMIT_THRESHOLD = 98;
/** Weekly % (of the limit of the plan active then) from which the user is held back by the approaching limit: what happens after it no longer shows the demand. */
export const PRESSURE_PERCENT = 90;
/** A weekly % at which the plan's limit is reached. */
const LIMIT = 100;
/** Weekly windows listed. */
const HISTORY_WEEKS = 12;
/** Projects kept per week; `projectCount` has the total. */
const TOP_PROJECTS = 5;

/** One part of a window whose usage restarted: the time between two restarts. */
export interface WeekPart {
  /** ISO. */
  end: string;
  /** The part's final %, read or estimated, reached the weekly limit threshold of its own plan. */
  hit?: true;
  /** ISO; the earlier of the part's first weekly-limit event and its first reading at 100 % of its plan: from there the limit blocked the user. */
  hitAt?: string;
  /** The part's final %, on the current plan. */
  percent: number;
  /** Not a final reading: no reading in the part, extended from an early one, or estimated now. */
  percentEstimated?: true;
  plan: Plan;
  /** The part's final %, on its own plan. */
  planPercent: number;
  /** ISO; the first reading of the part at `PRESSURE_PERCENT` of its own plan. Absent for the window in progress. */
  pressureAt?: string;
  /** The weekly % at `pressureAt`, on the current plan. */
  pressurePercent?: number;
  /** ISO. */
  start: string;
}

export interface WeekRow {
  /** 5-hour sessions started in the week that a rate limit seen in the transcripts blocked. */
  blockedSessions: number;
  /** 5-hour sessions started in the week that hit the limit threshold. */
  cappedSessions: number;
  cost: number;
  /** Cost of each 24 h block from `start`; null for a block that has not started. */
  days: (number | null)[];
  /** ISO. */
  end: string;
  /** The peak, read or estimated (`percentEstimated`), reached the weekly limit threshold of its plan; for a restarted window, any part's. */
  hit?: true;
  /** ISO; as a part's `hitAt`, over the whole window; for a restarted window, its first part's. */
  hitAt?: string;
  inProgress?: true;
  /** ISO times of the weekly-limit hits seen in the transcripts during the week; absent without any. */
  limitHits?: string[];
  messages: number;
  /** The parts of a window whose usage restarted (an upgrade, a free reset), oldest first; their % add up to `percent`. */
  parts?: WeekPart[];
  /** Final weekly %, on the current plan; for a restarted window, the parts added up. */
  percent?: number;
  /** Not a final reading: extended from an early one, estimated now, or from transcripts. */
  percentEstimated?: true;
  /**
   * The plan whose limit `planPercent` is a % of: the plan of the last reading (the current plan for the window in
   * progress), or the plan a week estimated from transcripts started on. Absent for a restarted window: its parts have theirs.
   */
  plan?: Plan;
  /** A plan change started inside the window, which keeps its 7 days; shown as such (the % adds the parts up). */
  planChange?: true;
  /** Final weekly %, on `plan`: what the Weeks tab shows, a Pro week at its limit as 100%. */
  planPercent?: number;
  /** ISO; the first reading of the week at `PRESSURE_PERCENT`, or for a week estimated from transcripts the message at which `k ×` the limit dollars so far reaches it. */
  pressureAt?: string;
  /** The weekly % at `pressureAt`, on the current plan. */
  pressurePercent?: number;
  projectCount: number;
  /** By cost, highest first. */
  projects: { name: string; path: string; cost: number }[];
  sessions: number;
  /** Share of the cost saved by moving a family's work to another, per pair (`Shifts`); absent without cost. */
  shifts?: Shifts;
  /** `estimated`: no reading in the window, the % comes from transcripts. */
  source: 'reading' | 'estimated';
  /** ISO. */
  start: string;
  /** ISO; the oldest imported message, for a week estimated from transcripts that started before it: the time before it is unseen. */
  transcriptsFrom?: string;
  /** `unusedValue` is above 0 and comes from a % that is not a final reading: it is shown with "~". */
  unusedEstimated?: true;
  /**
   * USD the weekly limit left unused at the reset, at the list price of the plan the week ran on (see `unusedValueOf`);
   * for the window in progress, what the limit still to use on its running plan is worth. Absent without a % to take it from.
   */
  unusedValue?: number;
}

export interface WeekHistory {
  /**
   * Medians and the unused value leave out the window in progress; the cost median also leaves out windows without Claude Code messages.
   * `unusedValue` adds up the finished weeks that have one (`weeks` of them), `estimated` when a counted % is not a final reading and is
   * above 0; absent when no week has one. Its `price` is the plans' list price over the same counted time, so the amount reads as a share.
   */
  stats: { blocked: number; hit: number; medianCost?: number; medianPercent?: number; unusedValue?: { amount: number; estimated?: true; price: number; weeks: number } };
  /** The windows starting in the range, or the last 12 without one; newest first. */
  weeks: WeekRow[];
}

export interface WeekHistoryInput {
  /** Rate-limit hits of the weekly kind, merged as `dedupeHits` does. */
  hits?: readonly ApiEvent[];
  /** % of the weekly limit per dollar, when calibrated. */
  calibrationK?: number;
  /** The records sorted and priced once, when the caller has them: `records` is then not read. */
  index?: RecordIndex;
  /** The start of the weekly window of every record, when the caller has them: `index` must be given too. */
  recordWeekStarts?: ReadonlySet<number>;
  /** The weekly window now, as in `CurrentWeek`. */
  current?: { estimatedNow?: number; parts?: readonly PartPercent[]; resetsAt: string; weekly: number; withoutReading?: true };
  now: number;
  /** The usage offers, which a week estimated from transcripts counts; every known one by default. */
  offers?: readonly Offer[];
  /** The plan the percents are shown on. */
  plan: Plan;
  /** Marks the windows holding a plan change. */
  planHistory: readonly PlanPeriod[];
  /** Lists the windows that start in it, without a cap; without one, the last 12. */
  range?: Range;
  records: readonly UsageRecord[];
  /** The 5-hour windows, as `fiveHourSpans` builds them: every one starting at or after `from`, older ones may come too. */
  sessionWindowsFrom: (from: number) => readonly FiveHourSpan[];
  /** Final % of every completed window with readings. */
  shares: readonly WeekShare[];
  snapshots: readonly Snapshot[];
  /** Weekly % from which a week counts as having hit the limit. */
  weekLimitThreshold: number;
  /** The paid subscription's start (`subscriptionStartOf`): a week is worth only from then on. */
  subscriptionStart?: number;
  /** Start of the weekly window holding a time. */
  weekStartOf: (ms: number) => number;
}

interface Building {
  cost: number;
  days: number[];
  messages: number;
  projects: Map<string, { name: string; path: string; cost: number }>;
  savings: Savings;
  /** Time of each message, and its cost as the limit counts it (`limitCost` in `offers.ts`). */
  spend: { limitDollars: number; ms: number }[];
}

/** The message at which `k ×` the limit dollars so far reaches `PRESSURE_PERCENT`. */
function pressureByCost(spend: Building['spend'], k: number): { at: string; percent: number } | undefined {
  let total = 0;
  for (const { limitDollars, ms } of [...spend].sort((a, b) => a.ms - b.ms)) {
    total += limitDollars;
    if (k * total >= PRESSURE_PERCENT)
      return { at: new Date(ms).toISOString(), percent: Math.min(100, k * total) };
  }
  return undefined;
}

const sumOnPlan = (parts: readonly PartPercent[], plan: Plan) => parts.reduce((sum, part) => sum + convertWeekly(part.percent, part.plan, plan), 0);

/**
 * What the part of a week's limit left unused at the reset was worth: each stretch on one plan (the whole week without a plan change)
 * at that plan's list price per week (`PLAN_PRICES × 12 / 52`, as `planCost` does), prorated by its length, × the % left. The price
 * buys one limit, so the parts a free reset makes on one plan add their % up: the room it gives on top is free, and leaving it is no
 * loss. A stretch the limit stopped (`hitAt`) is worth 0: the reading can stop short of 100 % then, and that last bit was not usable.
 * One that only reached the hit threshold keeps its value. Only the weekly all-models limit counts: the 5-hour windows and the Fable cap sit inside it, so room left there is not money left.
 * Time before the subscription start is not counted. For the window in progress, only the running (last) plan is valued: what its
 * room left is worth, not a loss. No value without a % (or with one estimated from transcripts that start after the week's start),
 * nor when the week ended before the subscription start. `price` is what the counted time costs at those prices, used or not.
 */
function unusedValueOf(week: WeekRow, subscriptionStart: number | undefined): { amount: number; estimated: boolean; price: number } | undefined {
  if (week.transcriptsFrom !== undefined)
    return undefined;
  const start = Date.parse(week.start);
  const end = Date.parse(week.end);
  const segments = week.parts
    ? week.parts.map(part => ({ end: Date.parse(part.end), estimated: part.percentEstimated === true, percent: part.planPercent, plan: part.plan, start: Date.parse(part.start), stopped: part.hitAt !== undefined }))
    : week.plan !== undefined && week.planPercent !== undefined
      ? [{ end, estimated: week.percentEstimated === true, percent: week.planPercent, plan: week.plan, start, stopped: week.hitAt !== undefined }]
      : [];
  const stretches: typeof segments = [];
  for (const segment of segments) {
    const from = Math.max(segment.start, start, subscriptionStart ?? -Infinity);
    if (!(from < segment.end))
      continue;
    const last = stretches.at(-1);
    if (last?.plan === segment.plan)
      stretches[stretches.length - 1] = { end: segment.end, estimated: last.estimated || segment.estimated, percent: last.percent + segment.percent, plan: last.plan, start: last.start, stopped: last.stopped || segment.stopped };
    else
      stretches.push({ ...segment, start: from });
  }
  if (stretches.length === 0)
    return undefined;
  let amount = 0;
  let estimated = false;
  let price = 0;
  for (const stretch of week.inProgress ? stretches.slice(-1) : stretches) {
    const stretchPrice = PLAN_PRICES[stretch.plan] * 12 / 52 * ((stretch.end - stretch.start) / WEEK_MS);
    price += stretchPrice;
    const value = stretch.stopped ? 0 : stretchPrice * Math.max(0, 100 - stretch.percent) / 100;
    amount += value;
    if (stretch.estimated && value > 0)
      estimated = true;
  }
  return { amount, estimated, price };
}

/** The weekly windows starting in a range, or the last 12: final %, cost per day, sessions and projects. */
export function buildWeekHistory(input: WeekHistoryInput): WeekHistory {
  const { calibrationK, current, hits = [], now, offers, plan, planHistory, range, records, sessionWindowsFrom, shares, snapshots, subscriptionStart, weekLimitThreshold, weekStartOf } = input;
  const index = input.index ?? createRecordIndex(records);

  const starts = new Set<number>(snapshots.map(s => Date.parse(s.weeklyResetsAt) - WEEK_MS));
  if (current)
    starts.add(Date.parse(current.resetsAt) - WEEK_MS);
  for (const start of input.recordWeekStarts ?? Array.from(index.times, weekStartOf))
    starts.add(start);
  // Claude Code deletes old transcripts: a week estimated from them is unseen before the oldest one.
  const firstMessage = index.times[0] ?? Infinity;
  const ordered = [...starts].sort((a, b) => b - a);
  const shown = range ? ordered.filter(start => start >= range.from && start < range.to) : ordered.slice(0, HISTORY_WEEKS);

  // A reading's % is of the plan active then: a plan change that did not restart the usage leaves readings of two
  // plans in one part, whose plan is its last reading's. Without a history, that plan is the only one known.
  const readingPlan = (reading: Snapshot, fallback: Plan) => (planHistory.length > 0 ? planAt(planHistory, reading.ts) : fallback);

  // Asked a margin before the oldest week, as the plan fit asks for its windows, so one build serves both.
  const sessionWindows = shown.length > 0 ? sessionWindowsFrom(Math.min(...shown) - FIVE_HOURS_MS) : [];
  const building = new Map<number, Building>(shown.map(start => [start, { cost: 0, days: Array.from<number>({ length: 7 }).fill(0), messages: 0, projects: new Map(), savings: {}, spend: [] }]));
  const projectOf = sessionProjects(index);
  for (const [start, week] of building) {
    // A window holds the messages from its start on; the margin covers a week a clock change made longer or shifted.
    for (let i = index.lowerBound(start - 2 * HOUR_MS), end = index.lowerBound(start + WEEK_MS + 2 * HOUR_MS); i < end; i++) {
      const ms = index.times[i]!;
      if (weekStartOf(ms) !== start)
        continue;
      const cost = index.costs[i]!;
      week.cost += cost;
      addSavings(week.savings, index, i);
      week.messages++;
      week.spend.push({ limitDollars: cost * limitWeight(ms, offers), ms });
      week.days[Math.min(6, Math.floor((ms - start) / DAY_MS))]! += cost;
      const project = projectOf(index.records[i]!);
      const entry = week.projects.get(project.path) ?? { ...project, cost: 0 };
      entry.cost += cost;
      week.projects.set(project.path, entry);
    }
  }

  // The price behind each row's unused value, kept off `WeekRow` since only the total shows it.
  const prices = new Map<WeekRow, number>();
  const rows = shown.map((start): WeekRow => {
    const end = start + WEEK_MS;
    const week = building.get(start)!;
    const inProgress = now < end;
    const windows = sessionWindows.filter(w => Date.parse(w.start) >= start && Date.parse(w.start) < end);
    const projects = [...week.projects.values()].sort((a, b) => b.cost - a.cost);

    let percent: number | undefined;
    // The final % on the plan the week was read on: what its limit is judged against.
    let planPercent: number | undefined;
    let ownPlan: Plan | undefined;
    let percentEstimated = false;
    let source: WeekRow['source'] = 'reading';
    let pressure: { at: string; percent: number } | undefined;
    let partsOf: readonly PartPercent[] | undefined;
    let completed = false;
    let transcriptsFrom: string | undefined;
    const share = shares.find(s => Date.parse(s.resetsAt) === end);
    if (current && Date.parse(current.resetsAt) === end) {
      percent = current.estimatedNow ?? current.weekly;
      planPercent = percent;
      ownPlan = plan;
      percentEstimated = current.estimatedNow !== undefined || current.withoutReading === true;
      partsOf = current.parts;
      if (current.parts)
        percent = sumOnPlan(current.parts, plan);
      if (current.withoutReading)
        source = 'estimated';
    }
    else if (share) {
      percent = convertWeekly(share.percent, share.plan, plan);
      planPercent = share.percent;
      ownPlan = share.plan;
      percentEstimated = share.estimated;
      partsOf = share.parts;
      completed = true;
      const reached = snapshots
        .filter(s => Date.parse(s.weeklyResetsAt) === end && s.weekly >= PRESSURE_PERCENT)
        .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))[0];
      pressure = reached && { at: reached.ts, percent: convertWeekly(reached.weekly, readingPlan(reached, share.plan), plan) };
    }
    else if (calibrationK !== undefined && week.cost > 0) {
      // `calibrationK` is a % of the current plan per dollar; the week's limit and its pressure point are on the
      // plan it ran on. Without readings it has no parts: that is the plan it started on (`plan` without a history).
      const ranOn = planHistory.length > 0 ? planAt(planHistory, new Date(start).toISOString()) : plan;
      const k = convertWeekly(calibrationK, plan, ranOn);
      planPercent = Math.min(100, k * week.spend.reduce((sum, { limitDollars }) => sum + limitDollars, 0));
      ownPlan = ranOn;
      percent = convertWeekly(planPercent, ranOn, plan);
      percentEstimated = true;
      source = 'estimated';
      const reached = pressureByCost(week.spend, k);
      pressure = reached && { at: reached.at, percent: convertWeekly(reached.percent, ranOn, plan) };
      if (start < firstMessage)
        transcriptsFrom = new Date(firstMessage).toISOString();
    }

    const weekHits = hits.map(hit => hit.ts).filter(ts => Date.parse(ts) >= start && Date.parse(ts) < end);
    // The weekly limit blocked the user from the first of a hit event and a reading at its wall.
    const hitIn = (from: number, to: number): string | undefined => {
      const times = [
        ...weekHits,
        ...snapshots.filter(s => Date.parse(s.weeklyResetsAt) === end && s.weekly >= LIMIT).map(s => s.ts),
      ].filter(ts => Date.parse(ts) >= from && Date.parse(ts) < to);
      return times.sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    };

    const parts = partsOf?.map((part, i): WeekPart => {
      const partStart = Date.parse(part.start);
      const partEnd = partsOf[i + 1] ? Date.parse(partsOf[i + 1]!.start) : end;
      // The window in progress has no pressure point: it is still going.
      const reached = !completed
        ? undefined
        : snapshots
          .filter(s => Date.parse(s.weeklyResetsAt) === end && Date.parse(s.ts) >= partStart && Date.parse(s.ts) < partEnd && s.weekly >= PRESSURE_PERCENT)
          .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))[0];
      return {
        end: new Date(partEnd).toISOString(),
        hit: part.percent >= weekLimitThreshold || undefined,
        hitAt: hitIn(partStart, partEnd),
        percent: convertWeekly(part.percent, part.plan, plan),
        percentEstimated: part.estimated,
        plan: part.plan,
        planPercent: part.percent,
        pressureAt: reached?.ts,
        pressurePercent: reached && convertWeekly(reached.weekly, readingPlan(reached, part.plan), plan),
        start: part.start,
      };
    });
    if (parts) {
      const first = parts.find(part => part.pressureAt !== undefined);
      pressure = first && { at: first.pressureAt!, percent: first.pressurePercent! };
      percentEstimated ||= parts.some(part => part.percentEstimated);
    }

    const row: WeekRow = {
      blockedSessions: windows.filter(w => w.limitHits).length,
      cappedSessions: windows.filter(w => w.capped).length,
      cost: week.cost,
      days: week.days.map((cost, i) => (start + i * DAY_MS > now ? null : cost)),
      end: new Date(end).toISOString(),
      hit: (parts ? parts.some(part => part.hit) : planPercent !== undefined && planPercent >= weekLimitThreshold) || undefined,
      hitAt: parts ? parts.find(part => part.hitAt !== undefined)?.hitAt : hitIn(start, end),
      inProgress: inProgress ? true : undefined,
      limitHits: weekHits.length > 0 ? weekHits : undefined,
      messages: week.messages,
      parts,
      percent,
      percentEstimated: percentEstimated ? true : undefined,
      plan: parts ? undefined : ownPlan,
      planChange: planChangeWithin(planHistory, start, end) || undefined,
      planPercent: parts ? undefined : planPercent,
      pressureAt: pressure?.at,
      pressurePercent: pressure?.percent,
      projectCount: projects.length,
      projects: projects.slice(0, TOP_PROJECTS),
      sessions: windows.length,
      shifts: week.cost > 0 ? shiftsOf(week.savings, week.cost) : undefined,
      source,
      start: new Date(start).toISOString(),
      transcriptsFrom,
    };
    const value = unusedValueOf(row, subscriptionStart);
    if (value) {
      prices.set(row, value.price);
      row.unusedValue = value.amount;
      if (value.estimated)
        row.unusedEstimated = true;
    }
    return row;
  });

  const done = rows.filter(w => !w.inProgress);
  const doneValues = done.filter(w => w.unusedValue !== undefined);
  return {
    weeks: rows,
    stats: {
      blocked: rows.filter(w => w.blockedSessions > 0 || w.limitHits).length,
      hit: rows.filter(w => w.hit).length,
      medianCost: median(done.filter(w => w.messages > 0).map(w => w.cost)),
      medianPercent: median(done.filter(w => w.percent !== undefined).map(w => w.percent!)),
      ...doneValues.length > 0 && { unusedValue: { amount: doneValues.reduce((sum, w) => sum + w.unusedValue!, 0), ...doneValues.some(w => w.unusedEstimated) && { estimated: true as const }, price: doneValues.reduce((sum, w) => sum + prices.get(w)!, 0), weeks: doneValues.length } },
    },
  };
}
