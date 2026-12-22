import type { Family } from './family.ts';
import type { WindowForecast } from './forecast.ts';
import type { Offer } from './offers.ts';
import type { DashboardSummary, SummaryInput } from './summary.ts';
import type { Plan, PlanPeriod, Snapshot, UsageRecord } from './types.ts';

import { DAY_MS, fitRatio, FIVE_HOURS_MS, fiveHourCalibrationPoints, HOUR_MS, WEEK_MS } from './calibration.ts';
import { familyOf } from './family.ts';
import { TIGHT_FROM } from './forecast.ts';
import { limitCost, limitWeight } from './offers.ts';
import { buildPlanFitInput } from './planFit.ts';
import { convertWeekly, FIVE_HOUR_MULTIPLIERS, planAt, planChangeWithin, PLANS } from './plans.ts';
import { createRecordIndex } from './recordIndex.ts';
import { partCreditOf, partStartOf, windowParts } from './restarts.ts';
import { RESET_MATCH_MS } from './sessions.ts';
import { FINAL_READING_MS } from './share.ts';
import { median } from './stats.ts';
import { buildSummary, prepareSummary } from './summary.ts';
import { PRESSURE_PERCENT } from './weekHistory.ts';
import { RESET_TOLERANCE_MS, snapResets } from './weekWindows.ts';

/** Replay an instant every 6 hours: often enough to see a week's trajectory, rare enough to stay fast. */
const DEFAULT_STEP_MS = 6 * HOUR_MS;
const DEFAULT_WEEKS = 8;
/** A 5-hour window whose last reading is this close to its reset needs no check for later messages. */
const FIVE_HOUR_FINAL_MS = 30 * 60_000;
/** A weekly forecast is scored against the % this long before the reset. */
const WEEKLY_TARGET_LEAD_MS = DAY_MS;
/** Past this share of the window left, a call counts as early. */
const EARLY_SHARE = 0.5;

export type WindowKind = 'fiveHour' | 'weekly';

/** One forecast made at one replayed instant, with what the window really ended at. */
export interface BacktestSample {
  at: number;
  /** What the window really reached: the 5-hour final %, or the weekly % a day before the reset (`weeklyTargets`). */
  final: number;
  high: number;
  kind: WindowKind;
  low: number;
  median: number;
  method: WindowForecast['method'];
  /** Share of the window left when the call was made. */
  remainingShare: number;
  resetsAt: number;
}

/** How one of the dashboard's warnings did against the windows that really hit the limit. */
export interface WarningScore {
  falseNegatives: number;
  falsePositives: number;
  /** Of the samples warned, the share whose window hit the limit; absent when none were warned. */
  precision?: number;
  /** Of the samples whose window hit the limit, the share warned; absent when none hit. */
  recall?: number;
  truePositives: number;
}

export interface BacktestScore {
  /** Share of finals above the range: a quartile band should leave a quarter there. */
  above: number;
  /** Share of finals below the range. */
  below: number;
  /** Mean of projected median − final, both capped at 100: positive when the forecast runs high. */
  bias: number;
  /** Share of finals inside [low, high]. */
  coverage: number;
  kind: WindowKind;
  /** The "Likely to hit the limit" verdict: the median projection reaches 100 %. */
  likely: WarningScore;
  /** `early`: more than half the window was left at the call. `day n`, `hour n`: the call was made in that day of the week, or hour of the 5-hour window. */
  lead: 'all' | 'early' | 'late' | `day ${number}` | `hour ${number}`;
  /** Median over samples of |projected median − final|, in % points, both capped at 100. */
  medianAbsError: number;
  method: WindowForecast['method'];
  samples: number;
  /** The "Tight" verdict or worse: the median projection reaches `TIGHT_FROM`. */
  tight: WarningScore;
  /** Distinct windows behind the samples; samples of one window overlap heavily. */
  windows: number;
}

export interface BacktestReport {
  /** Windows that had a forecast but no usable final value. */
  leftOut: { fiveHour: number; weekly: number };
  /** Every scored forecast, for comparing two forecasters at the same instants. */
  samples: BacktestSample[];
  scores: BacktestScore[];
}

export interface Thresholds {
  fiveHour: number;
  weekly: number;
}

/** `summarize` is the forecaster under test; the dashboard's `buildSummary` by default. */
export interface BacktestInput {
  /** 5-hour % from which a window counts as a limit hit. */
  limitThreshold: number;
  now: number;
  /** The usage offers; every known one by default. */
  offers?: readonly Offer[];
  planHistory: readonly PlanPeriod[];
  records: readonly UsageRecord[];
  snapshots: readonly Snapshot[];
  stepMs?: number;
  /** Also scores each day of the week and each hour of the 5-hour window apart. */
  steps?: boolean;
  timeZone: string;
  summarize?: (input: SummaryInput) => Pick<DashboardSummary, 'current' | 'fiveHourSession'>;
  /** Weekly % from which a week counts as a limit hit. */
  weekLimitThreshold: number;
  weeks?: number;
}

/**
 * Weekly % a day before each completed window's reset, by reset time. Not the
 * final %: most weeks end at the cap, which a forecast capped at 100 % matches
 * trivially, and the last day's push to the cap is a choice made after reading
 * the forecast. Taken from the last reading before that instant when it is
 * within `FINAL_READING_MS` of it, or at any age once it shows 100 %: only a
 * restart of the window brings the % down, and its readings come later.
 */
export function weeklyTargets(snapshots: readonly Snapshot[], now: number): Map<number, number> {
  const last = new Map<number, Snapshot>();
  for (const snapshot of snapshots) {
    const reset = Date.parse(snapshot.weeklyResetsAt);
    if (reset > now || Date.parse(snapshot.ts) > reset - WEEKLY_TARGET_LEAD_MS)
      continue;
    const known = last.get(reset);
    if (!known || Date.parse(snapshot.ts) > Date.parse(known.ts))
      last.set(reset, snapshot);
  }
  const targets = new Map<number, number>();
  for (const [reset, snapshot] of last) {
    if (snapshot.weekly >= 100 || reset - WEEKLY_TARGET_LEAD_MS - Date.parse(snapshot.ts) <= FINAL_READING_MS)
      targets.set(reset, snapshot.weekly);
  }
  return targets;
}

/** Index of the first value greater than `ms` in an ascending list. */
function upperBound(sorted: readonly number[], ms: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid]! <= ms)
      low = mid + 1;
    else
      high = mid;
  }
  return low;
}

/**
 * Final 5-hour % by reset time: the highest reading of each completed window.
 * Readings follow messages, so a window whose last reading is far from its
 * reset is final only if no message came after that reading.
 */
export function fiveHourFinals(snapshots: readonly Snapshot[], records: readonly UsageRecord[], now: number): Map<number, number> {
  const messageTimes = records.map(r => Date.parse(r.ts)).sort((a, b) => a - b);
  const windows = new Map<number, { last: number; peak: number }>();
  for (const snapshot of snapshots) {
    if (snapshot.fiveHour === undefined || !snapshot.fiveHourResetsAt)
      continue;
    const reset = Date.parse(snapshot.fiveHourResetsAt);
    if (reset > now)
      continue;
    const ts = Date.parse(snapshot.ts);
    const known = windows.get(reset);
    windows.set(reset, { last: Math.max(ts, known?.last ?? ts), peak: Math.max(snapshot.fiveHour, known?.peak ?? 0) });
  }
  const finals = new Map<number, number>();
  for (const [reset, { last, peak }] of windows) {
    const messageAfter = upperBound(messageTimes, last) < upperBound(messageTimes, reset);
    if (reset - last <= FIVE_HOUR_FINAL_MS || !messageAfter)
      finals.set(reset, peak);
  }
  return finals;
}

function finalFor(finals: ReadonlyMap<number, number>, resetsAt: number): number | undefined {
  const exact = finals.get(resetsAt);
  if (exact !== undefined)
    return exact;
  for (const [reset, value] of finals) {
    if (Math.abs(reset - resetsAt) <= RESET_TOLERANCE_MS)
      return value;
  }
  return undefined;
}

const cap = (percent: number) => Math.min(100, percent);

/** A warning from `warnFrom` (median projection), against the windows whose final reached `threshold`. */
function warningScore(list: readonly BacktestSample[], warnFrom: number, threshold: number): WarningScore {
  const score: WarningScore = { falseNegatives: 0, falsePositives: 0, truePositives: 0 };
  for (const s of list) {
    const warned = cap(s.median) >= warnFrom;
    const actual = s.final >= threshold;
    if (warned && actual)
      score.truePositives++;
    else if (warned)
      score.falsePositives++;
    else if (actual)
      score.falseNegatives++;
  }
  const warnedCount = score.truePositives + score.falsePositives;
  const actualCount = score.truePositives + score.falseNegatives;
  if (warnedCount > 0)
    score.precision = score.truePositives / warnedCount;
  if (actualCount > 0)
    score.recall = score.truePositives / actualCount;
  return score;
}

/** The day of the week, or hour of the 5-hour window, a call was made in, from 1. */
function stepOf(sample: BacktestSample): BacktestScore['lead'] {
  const [unit, count] = sample.kind === 'weekly' ? ['day', WEEK_MS / DAY_MS] as const : ['hour', FIVE_HOURS_MS / HOUR_MS] as const;
  // The margin keeps a call made exactly on a boundary in the step it opens: 1 − 0.8 is just under 0.2.
  return `${unit} ${Math.min(count, Math.floor((1 - sample.remainingShare) * count + 1e-9) + 1)}`;
}

/** Scores per window kind, method and lead, and per day or hour of the window with `steps`; groups without samples are left out. */
export function scoreSamples(samples: readonly BacktestSample[], thresholds: Thresholds, steps = false): BacktestScore[] {
  const groups = new Map<string, { lead: BacktestScore['lead']; list: BacktestSample[] }>();
  const add = (key: string, lead: BacktestScore['lead'], sample: BacktestSample) => {
    const group = groups.get(key) ?? { lead, list: [] };
    group.list.push(sample);
    groups.set(key, group);
  };
  for (const sample of samples) {
    const base = `${sample.kind}|${sample.method}`;
    add(`${base}|all`, 'all', sample);
    const leads: BacktestScore['lead'][] = [sample.remainingShare > EARLY_SHARE ? 'early' : 'late', ...steps ? [stepOf(sample)] : []];
    for (const lead of leads)
      add(`${base}|${lead}`, lead, sample);
  }

  return [...groups.entries()].map(([key, { lead, list }]) => {
    const [kind, method] = key.split('|') as [WindowKind, WindowForecast['method']];
    const threshold = thresholds[kind];
    const above = list.filter(s => s.final > cap(s.high)).length;
    const below = list.filter(s => s.final < cap(s.low)).length;
    return {
      above: above / list.length,
      below: below / list.length,
      bias: list.reduce((sum, s) => sum + cap(s.median) - s.final, 0) / list.length,
      coverage: (list.length - above - below) / list.length,
      kind,
      lead,
      // The dashboard's two warnings, not the limit threshold: a window counts as a hit from the threshold, but no verdict warns from it.
      likely: warningScore(list, 100, threshold),
      medianAbsError: median(list.map(s => Math.abs(cap(s.median) - s.final)))!,
      method,
      samples: list.length,
      tight: warningScore(list, TIGHT_FROM, threshold),
      windows: new Set(list.map(s => s.resetsAt)).size,
    };
  });
}

/**
 * The first and last instants of the data, messages and readings together. A shared export
 * stops on the day it was made: its backtest ends there and can start at its very beginning.
 */
export function dataSpan(records: readonly UsageRecord[], snapshots: readonly Snapshot[]): { end: number; start: number } | undefined {
  // A loop, not `Math.min(...times)`: a year of messages is more arguments than the call stack holds.
  let start = Infinity;
  let end = -Infinity;
  for (const item of [records, snapshots].flat()) {
    const time = Date.parse(item.ts);
    if (time < start)
      start = time;
    if (time > end)
      end = time;
  }
  return Number.isFinite(start) ? { end, start } : undefined;
}

/**
 * The end and length of a backtest from its `--now` and `--weeks` arguments: `--now end` stops at
 * the last message or reading, `--weeks all` starts at the first, so a shared export scores the
 * same whenever it runs, over its whole history. Without them: today, and the default weeks.
 */
export function backtestRange(args: { now?: string; weeks?: string }, span: { end: number; start: number } | undefined, clock: number): Pick<BacktestInput, 'now' | 'weeks'> {
  const now = args.now === undefined ? clock : args.now === 'end' ? span?.end ?? clock : Date.parse(args.now);
  if (!Number.isFinite(now))
    throw new Error(`--now takes an ISO time or "end", not "${args.now}".`);
  if (args.weeks === undefined)
    return { now };
  if (args.weeks === 'all') {
    // One ms before the first datum: `now - weeks * WEEK_MS` rounds, and could skip an instant on it.
    return span ? { now, weeks: Math.max(0, (now - span.start + 1) / WEEK_MS) } : { now };
  }
  const weeks = Number(args.weeks);
  if (!(weeks > 0))
    throw new Error(`--weeks takes a number of weeks or "all", not "${args.weeks}".`);
  return { now, weeks };
}

/**
 * Replays the forecast at past instants with only the data that existed then,
 * and scores it against how each window really ended. Read-only: nothing is
 * stored.
 */
export function runBacktest(input: BacktestInput): BacktestReport {
  const { now, planHistory, timeZone } = input;
  const summarize = input.summarize ?? buildSummary;
  const step = input.stepMs ?? DEFAULT_STEP_MS;
  const records = [...input.records].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const recordTimes = records.map(r => Date.parse(r.ts));
  // Grouped as the dashboard groups them, so the truth and the replays share their windows.
  const snapshots = snapResets([...input.snapshots].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)));
  const snapshotTimes = snapshots.map(s => Date.parse(s.ts));
  const weeklyTruth = weeklyTargets(snapshots, now);
  const fiveHourTruth = fiveHourFinals(snapshots, records, now);
  const restartStarts = [...windowParts(snapshots, planHistory)].map(([resetsAt, parts]) => ({ resetsAt, starts: [...parts.slice(1).map(part => part.start), ...parts.flatMap(part => part.credits.map(credit => credit.at))] }));
  // A forecast made before a restart of its window predicted a part that ended before the target instant; one made before a credit could not see the points it gave back.
  const restartedAfter = (resetsAt: number, at: number) => restartStarts.some(w => Math.abs(w.resetsAt - resetsAt) <= RESET_TOLERANCE_MS && w.starts.some(start => start > at && start <= resetsAt - WEEKLY_TARGET_LEAD_MS));

  const samples: BacktestSample[] = [];
  const unresolved = { fiveHour: new Set<number>(), weekly: new Set<number>() };
  const record = (kind: WindowKind, at: number, resetsAt: number, windowMs: number, forecast: WindowForecast | undefined) => {
    // A window still running has no final value yet: not scored, not left out.
    if (!forecast || resetsAt <= at || resetsAt > now)
      return;
    // A weekly call made after its target instant already sees the value it would be scored against.
    if (kind === 'weekly' && at >= resetsAt - WEEKLY_TARGET_LEAD_MS)
      return;
    const final = finalFor(kind === 'weekly' ? weeklyTruth : fiveHourTruth, resetsAt);
    if (final === undefined) {
      unresolved[kind].add(resetsAt);
      return;
    }
    samples.push({
      at,
      final,
      high: forecast.high,
      kind,
      low: forecast.low,
      median: forecast.median,
      method: forecast.method,
      remainingShare: (resetsAt - at) / windowMs,
      resetsAt,
    });
  };

  const weeks = input.weeks ?? DEFAULT_WEEKS;
  // Multiples of the step, not offsets from `now`: runs minutes apart then replay the same instants and stay comparable.
  for (let at = Math.ceil((now - weeks * WEEK_MS) / step) * step; at < now; at += step) {
    const summary = summarize({
      endpointEnabled: true,
      limitThreshold: input.limitThreshold,
      now: at,
      offers: input.offers,
      planHistory,
      records: records.slice(0, upperBound(recordTimes, at)),
      snapshots: snapshots.slice(0, upperBound(snapshotTimes, at)),
      timeZone,
      // The week is scored on its % a day before the reset, so it is projected to that instant.
      weekForecastLeadMs: WEEKLY_TARGET_LEAD_MS,
      weekLimitThreshold: input.weekLimitThreshold,
    });
    const { current, fiveHourSession } = summary;
    // A week already at the cap scores its forecast trivially: there is nothing left to predict.
    if (current && current.weekly < 100 && !restartedAfter(Date.parse(current.resetsAt), at))
      record('weekly', at, Date.parse(current.resetsAt), WEEK_MS, current.forecast);
    if (fiveHourSession?.resetsAt)
      record('fiveHour', at, Date.parse(fiveHourSession.resetsAt), FIVE_HOURS_MS, fiveHourSession.forecast);
  }

  // A window resolved at one instant and not at another (reset jitter) is not left out.
  const resolved = new Set(samples.map(s => `${s.kind}|${s.resetsAt}`));
  const leftOut = (kind: WindowKind) => [...unresolved[kind]].filter(reset => !resolved.has(`${kind}|${reset}`)).length;
  return {
    leftOut: { fiveHour: leftOut('fiveHour'), weekly: leftOut('weekly') },
    samples,
    scores: scoreSamples(samples, { fiveHour: input.limitThreshold, weekly: input.weekLimitThreshold }, input.steps),
  };
}

const percent = (value: number | undefined) => (value === undefined ? 'n/a' : `${Math.round(value * 100)}%`);

function formatWarning(label: string, w: WarningScore) {
  return `${label}: precision ${percent(w.precision)}, recall ${percent(w.recall)} (tp ${w.truePositives}, fp ${w.falsePositives}, fn ${w.falseNegatives})`;
}

/** The samples of `baseline` made at the same instants and for the same windows as the samples of `method` in `samples`. */
export function sameInstants(samples: readonly BacktestSample[], baseline: readonly BacktestSample[], method: WindowForecast['method']): BacktestSample[] {
  const keys = new Set(samples.filter(s => s.method === method).map(s => `${s.kind}|${s.at}|${s.resetsAt}`));
  return baseline.filter(s => keys.has(`${s.kind}|${s.at}|${s.resetsAt}`));
}

/** The report as text, one line per score. */
export function formatReport({ leftOut, scores }: Pick<BacktestReport, 'leftOut' | 'scores'>): string {
  if (scores.length === 0)
    return `No forecast could be scored (left out: ${leftOut.weekly} weekly, ${leftOut.fiveHour} 5-hour windows without a final value).`;
  // The days or hours after the three leads every report has.
  const leadRank = (lead: BacktestScore['lead']) => (['all', 'early', 'late'].includes(lead) ? 0 : 1);
  const order = [...scores].sort((a, b) => a.kind.localeCompare(b.kind) || a.method.localeCompare(b.method) || leadRank(a.lead) - leadRank(b.lead) || a.lead.localeCompare(b.lead));
  const lines = order.map(s => [
    s.kind.padEnd(8),
    s.method.padEnd(10),
    s.lead.padEnd(6),
    `${String(s.windows).padStart(3)} windows`,
    `${String(s.samples).padStart(5)} samples`,
    `median error ${s.medianAbsError.toFixed(1)} pts`,
    `bias ${s.bias >= 0 ? '+' : ''}${s.bias.toFixed(1)} pts`,
    `final in range ${percent(s.coverage)} (below ${percent(s.below)}, above ${percent(s.above)})`,
    formatWarning('likely', s.likely),
    formatWarning('tight or worse', s.tight),
  ].join('  '));
  lines.push('', `Left out for lack of a final value: ${leftOut.weekly} weekly, ${leftOut.fiveHour} 5-hour windows.`);
  return lines.join('\n');
}

/** The weekly % per dollar under test: the plan's pooled fit, the week's own, or a blend of both. */
export type RatioName = 'own' | 'pooled' | `blend ${number}`;

/** How much Claude Code % a blend's pooled ratio counts as: the own ratio's weight is `used / (used + points)`. */
const RATIO_BLEND_POINTS = [10, 25, 50];
/** A ratio is scored on the last reading within this long after the one it starts from, and past half of it. */
const RATIO_HORIZONS_MS = [6 * HOUR_MS, DAY_MS];
/** Bands of the week's Claude Code % at the reading a ratio starts from. */
const RATIO_BANDS = [{ from: 0, label: '<20%' }, { from: 20, label: '20-50%' }, { from: 50, label: '>=50%' }];
const DEFAULT_RATIO_STEP_MS = HOUR_MS;

/** The rise one ratio predicted from a reading to a later one of the same week. */
export interface RatioSample {
  name: RatioName;
  /** When the starting reading was taken. */
  at: number;
  /** Predicted rise − real rise, in % points. */
  error: number;
  /** Claude Code % at the starting reading. */
  from: number;
  horizonMs: number;
  resetsAt: number;
}

export interface RatioScore {
  /** The band of the week's % at the start, or `all`. */
  name: RatioName;
  band: string;
  /** Mean of predicted − real rise: positive when the ratio predicts too much. */
  bias: number;
  horizonMs: number;
  medianAbsError: number;
  samples: number;
  windows: number;
}

/** The ratio a blend gives, leaning on the own one as the week's % grows. */
export function blendRatio(pooled: number, own: number, used: number, points: number): number {
  const weight = used / (used + points);
  return weight * own + (1 - weight) * pooled;
}

const claudeCodePercent = (s: Snapshot) => s.weekly * (s.claudeCodeShare ?? 100) / 100;

/**
 * Scores the weekly % per dollar on the readings that follow: from the latest reading at
 * each replayed instant that has both the pooled and the week's own fit, each ratio × the
 * cost up to a later reading of the same week, part and plan, against the real rise of
 * Claude Code's %. Not the final %: capped weeks end at 100 % whatever the ratio, but
 * their readings before the cap still count. Read-only.
 */
export function runRatioBacktest(input: Pick<BacktestInput, 'now' | 'offers' | 'planHistory' | 'records' | 'snapshots' | 'stepMs' | 'timeZone' | 'weeks'>): RatioSample[] {
  const { now, planHistory, timeZone } = input;
  const step = input.stepMs ?? DEFAULT_RATIO_STEP_MS;
  const records = [...input.records].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  const recordTimes = records.map(r => Date.parse(r.ts));
  const limitCostBetween = limitCost(createRecordIndex(records).costBetween, input.offers);
  const snapshots = snapResets([...input.snapshots].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts)));
  const snapshotTimes = snapshots.map(s => Date.parse(s.ts));
  const parts = windowParts(snapshots, planHistory);
  const startOf = partStartOf(parts);
  const creditOf = partCreditOf(parts);

  const samples: RatioSample[] = [];
  let lastOrigin: string | undefined;
  const weeks = input.weeks ?? DEFAULT_WEEKS;
  for (let at = Math.ceil((now - weeks * WEEK_MS) / step) * step; at < now; at += step) {
    const seen = upperBound(snapshotTimes, at);
    const origin = snapshots[seen - 1];
    if (!origin || origin.ts === lastOrigin || origin.weekly >= 100)
      continue;
    const { calibration, current } = prepareSummary({
      endpointEnabled: true,
      now: at,
      offers: input.offers,
      planHistory,
      records: records.slice(0, upperBound(recordTimes, at)),
      snapshots: snapshots.slice(0, seen),
      timeZone,
    });
    const own = current?.weekCalibration?.k;
    if (!calibration || own === undefined || !current || current.withoutReading || current.readAt !== origin.ts)
      continue;
    lastOrigin = origin.ts;
    const from = claudeCodePercent(origin);
    const ratios = new Map<RatioName, number>([['own', own], ['pooled', calibration.k]]);
    for (const points of RATIO_BLEND_POINTS)
      ratios.set(`blend ${points}`, blendRatio(calibration.k, own, from, points));

    const t0 = Date.parse(origin.ts);
    // Targets on the origin's plan; a plan change in the step between the origin and `at` is rare and left as is.
    const plan = planAt(planHistory, origin.ts);
    const part = startOf(origin);
    const credit = creditOf(origin);
    for (const horizonMs of RATIO_HORIZONS_MS) {
      // Past half the horizon: after a pause the last reading within it can come minutes after the origin. A part belongs to one week; a credit in between hides the rise.
      const target = snapshots.slice(upperBound(snapshotTimes, t0 + horizonMs / 2), upperBound(snapshotTimes, t0 + horizonMs)).findLast(s =>
        startOf(s) === part && creditOf(s) === credit && planAt(planHistory, s.ts) === plan && s.weekly < 100);
      const cost = target ? limitCostBetween(t0, Date.parse(target.ts)) : 0;
      // No cost in between: every ratio predicts no rise, which says nothing about them.
      if (!target || cost === 0)
        continue;
      const rise = claudeCodePercent(target) - from;
      for (const [name, k] of ratios)
        samples.push({ name, at: t0, error: k * cost - rise, from, horizonMs, resetsAt: Date.parse(origin.weeklyResetsAt) });
    }
  }
  return samples;
}

/** Scores per horizon, ratio and band of the week's %, plus every band together. */
export function scoreRatios(samples: readonly RatioSample[]): RatioScore[] {
  const groups = new Map<string, { band: string; horizonMs: number; list: RatioSample[]; name: RatioName }>();
  const add = (band: string, sample: RatioSample) => {
    const key = `${sample.horizonMs}|${sample.name}|${band}`;
    const group = groups.get(key) ?? { name: sample.name, band, horizonMs: sample.horizonMs, list: [] };
    group.list.push(sample);
    groups.set(key, group);
  };
  for (const sample of samples) {
    add('all', sample);
    add(RATIO_BANDS.findLast(b => sample.from >= b.from)!.label, sample);
  }
  return [...groups.values()].map(({ name, band, horizonMs, list }) => ({
    name,
    band,
    bias: list.reduce((sum, s) => sum + s.error, 0) / list.length,
    horizonMs,
    medianAbsError: median(list.map(s => Math.abs(s.error)))!,
    samples: list.length,
    windows: new Set(list.map(s => s.resetsAt)).size,
  }));
}

/** The ratio scores as text, one line per score. */
export function formatRatioReport(scores: readonly RatioScore[]): string {
  if (scores.length === 0)
    return 'No ratio could be scored: no week had its own fit and a later reading.';
  const bands = ['all', ...RATIO_BANDS.map(b => b.label)];
  const order = [...scores].sort((a, b) => a.horizonMs - b.horizonMs || bands.indexOf(a.band) - bands.indexOf(b.band) || a.name.localeCompare(b.name));
  return order.map(s => [
    `next ${s.horizonMs / HOUR_MS} h`.padEnd(10),
    s.band.padEnd(7),
    s.name.padEnd(9),
    `${String(s.windows).padStart(3)} windows`,
    `${String(s.samples).padStart(5)} samples`,
    `median error ${s.medianAbsError.toFixed(2)} pts`,
    `bias ${s.bias >= 0 ? '+' : ''}${s.bias.toFixed(2)} pts`,
  ].join('  ')).join('\n');
}

/** A Max week cut where Pro's weekly limit would have stopped it, with the demand estimated after the cut. */
export interface DemandSample {
  /** ISO; the first reading at Pro's pressure point, where the cut falls. */
  cutAt: string;
  /** The week's % at the cut, on its plan. */
  cutPercent: number;
  /** % at the target instant from the cut at the week's own pace before it, on its plan: the alternative the plan fit rejects. */
  ownEstimate: number;
  plan: Plan;
  /** The week's real % a day before the reset, on its plan. */
  real: number;
  /** ISO, the week's start. */
  start: string;
  /** % at the target instant from the cut at the typical pace, on its plan: the plan fit's estimate. */
  typicalEstimate: number;
}

/** A week of the Plans tab as it is, on the one plan it ran on: the plan fit's demand and what the week used before its end-of-week push. */
export interface PlanWeekSample {
  /** API-equivalent dollars of the week: the work done, whatever the plan's limit. */
  cost: number;
  /** The plan fit's demand, on the report's plan, at the normal rate. */
  demand: number;
  /** Hours the plan fit filled at the typical pace: after the cutoff, in capped sessions and before the subscription. */
  hiddenHours: number;
  plan: Plan;
  /** From the % read to the one at the normal rate, for a week in a usage offer (`FitWeek.rate`). */
  rate?: number;
  /** The week's real % a day before the reset, on the report's plan, at the normal rate; absent without a reading then. */
  real?: number;
  /** ISO, the week's start. */
  start: string;
}

export interface DemandReport {
  /** Cut weeks whose real % a day before the reset was at the limit: their demand is unknown. */
  atLimit: number;
  /** The Plans tab's weeks with readings on one plan, uncut, oldest first: the demand of each plan side by side. */
  byPlan: PlanWeekSample[];
  /** Cut weeks without a reading near a day before the reset. */
  noTarget: number;
  /** Max weeks that never reached Pro's pressure point before the target instant: Pro would not have cut them. */
  notCut: number;
  /** The plan the pace is expressed on: the current one. */
  plan: Plan;
  samples: DemandSample[];
  /** The typical pace that filled the hidden time, % of `plan` an hour at the normal rate; absent when too little time was observed. */
  typicalPace?: number;
}

/**
 * Checks the plan fit's uncapped demand (`buildPlanFitInput`) on the weeks it can be checked on: the completed Max
 * weeks with readings among the Plans tab's (the last 12). Each is cut where Pro's weekly limit would have stopped it
 * (its pressure point, 90 % of Pro), the time after the cut is filled at the typical pace pooled over all those weeks,
 * as the plan fit fills a capped Pro week, and the estimate is compared with the real % a day before the reset
 * (`weeklyTargets`), which leaves out the end-of-week push. A week Pro would not have cut stays in the pool at its
 * final %, as on the Plans tab. A week on several plans, or with an extended final %, is left out of the pool and the
 * score. Max's own 5-hour caps after the cut lower the real % but not the estimate. `byPlan` sets the plan fit's demand
 * of every week that ran on one plan, as the Plans tab has it, beside its real % a day before the reset. Read-only.
 */
export function runDemandBacktest(input: Omit<BacktestInput, 'stepMs' | 'summarize' | 'weeks'> & Pick<SummaryInput, 'events' | 'subscriptionStart'>): DemandReport {
  const summaryInput: SummaryInput = { ...input, endpointEnabled: true };
  const { plan, planFit, weekHistory } = buildSummary(summaryInput);
  const { costBetween, sessionWindowsFrom, snapshots, subscriptionStart } = prepareSummary(summaryInput);
  const sessionWindows = sessionWindowsFrom(-Infinity);
  const targets = weeklyTargets(snapshots, input.now);

  // A week on one plan, whose readings are all on that plan's limit.
  const onePlan = weekHistory.weeks.filter(week =>
    !week.inProgress && week.source === 'reading' && !week.parts && !week.planChange && !week.percentEstimated && week.plan !== undefined);
  const byPlan = planFit.weeks.flatMap((fitWeek): PlanWeekSample[] => {
    const week = onePlan.find(w => w.start === fitWeek.start);
    if (!week)
      return [];
    const real = finalFor(targets, Date.parse(week.end));
    const { rate = 1 } = fitWeek;
    return [{
      cost: fitWeek.cost,
      demand: fitWeek.demand * rate,
      hiddenHours: fitWeek.hiddenHours,
      plan: week.plan!,
      ...rate !== 1 && { rate },
      ...real !== undefined && { real: convertWeekly(real, week.plan!, plan) * rate },
      start: fitWeek.start,
    }];
  });
  const maxWeeks = onePlan.filter(week => week.plan !== 'pro');
  const report: DemandReport = { atLimit: 0, byPlan, noTarget: 0, notCut: 0, plan, samples: [] };
  const cuts = new Map<string, { at: string; percent: number; real: number }>();
  const simulated = maxWeeks.map((week) => {
    const end = Date.parse(week.end);
    const real = finalFor(targets, end);
    const cutoff = convertWeekly(PRESSURE_PERCENT, 'pro', week.plan!);
    const cut = snapshots.find(s => Date.parse(s.weeklyResetsAt) === end && s.weekly >= cutoff);
    if (!cut || Date.parse(cut.ts) >= end - WEEKLY_TARGET_LEAD_MS) {
      report.notCut++;
      return week;
    }
    if (real === undefined)
      report.noTarget++;
    else if (real >= 100)
      report.atLimit++;
    else
      cuts.set(week.start, { at: cut.ts, percent: cut.weekly, real });
    // On Pro the week would have read the cut and no more: its real final % must not floor the estimate.
    const atCut = convertWeekly(cut.weekly, week.plan!, plan);
    return { ...week, percent: atCut, pressureAt: cut.ts, pressurePercent: atCut };
  });

  const fit = buildPlanFitInput({ costBetween, offers: input.offers, plan, planHistory: input.planHistory, sessionWindows, subscriptionStart, weekHistory: { ...weekHistory, weeks: simulated } });
  for (const week of fit.weeks) {
    const cut = cuts.get(week.start);
    if (!cut)
      continue;
    // The estimate fills every hidden hour at one pace; the real % holds only the hours from the cut to the target.
    const typicalPace = week.hiddenHours > 0 ? (week.demand - week.floor) / week.hiddenHours : 0;
    const ownPace = week.floor / Math.max(week.hours - week.hiddenHours, Number.EPSILON);
    const ranOn = week.plans[0]!;
    const afterCut = (Date.parse(week.start) + week.hours * HOUR_MS - WEEKLY_TARGET_LEAD_MS - Date.parse(cut.at)) / HOUR_MS;
    const atTarget = (pace: number) => convertWeekly(week.floor + afterCut * pace, plan, ranOn);
    if (typicalPace > 0)
      report.typicalPace = typicalPace * (week.rate ?? 1);
    report.samples.push({
      cutAt: cut.at,
      cutPercent: cut.percent,
      ownEstimate: atTarget(ownPace),
      plan: ranOn,
      real: cut.real,
      start: week.start,
      typicalEstimate: atTarget(typicalPace),
    });
  }
  return report;
}

/** A finished 5-hour window on one plan with Claude Code messages, either stopped by a rate limit or placed by readings that stayed below 100 %. */
export interface HitWindow {
  /** `cost` split by model family: limits need not scale with API price alike for every model. */
  byFamily: Partial<Record<Family, number>>;
  /** API-equivalent dollars from the window's start to its first hit, or to its end without one, as the limit counts them (`limitCost`). */
  cost: number;
  /** ISO; the first rate-limit hit, absent for a window that did not hit. */
  hitAt?: string;
  /** Highest 5-hour % read in the window; absent without a reading. */
  peak?: number;
  plan: Plan;
  /** ISO; the hit's reset time − 5 h when that span holds the hit, else the window's start. */
  start: string;
}

/** The 5-hour capacity of one plan in dollars, from its windows, beside the one its 5-hour calibration implies. */
export interface PlanCapacity {
  /** 100 / k of the plan's own 5-hour fit: the dollars a full window holds by the readings; absent without a fit. */
  calibrated?: number;
  /** The larger of `median` and `floor`; absent without a hit. */
  capacity?: number;
  /** The plan's own 5-hour fit, % per dollar; absent without one. */
  k?: number;
  /** Highest cost of a window that did not hit: the capacity is at least this. */
  floor?: number;
  /** Windows that hit the limit. */
  hits: number;
  /** Median cost of the windows that hit the limit. */
  median?: number;
  /** Windows placed by readings that stayed below 100 % without a hit. */
  misses: number;
  plan: Plan;
}

export interface HitReport {
  plans: PlanCapacity[];
  /** Oldest first. */
  windows: HitWindow[];
}

/**
 * The 5-hour limit in dollars, from the windows that ran into it: the median cost of the windows a rate
 * limit stopped, floored by the highest cost of a window that stayed below 100 % (a capacity cannot be
 * lower), per plan, beside `100 / k` of the plan's own 5-hour calibration. A hit window's cost runs from its
 * start to its first hit. Only windows placed by readings count as misses: an estimated window may straddle
 * two real ones. Windows on two plans, or starting before the first message, are left out. Claude.ai use
 * counts toward the limit but not the cost, so it lowers both estimates alike. Read-only.
 */
export function runHitBacktest(input: Omit<BacktestInput, 'stepMs' | 'summarize' | 'weeks'> & Pick<SummaryInput, 'events'>): HitReport {
  const { planHistory } = input;
  const { first, index, limitCostBetween, sessionHits, sessionWindowsFrom, snapshots } = prepareSummary({ ...input, endpointEnabled: true });
  const sessionWindows = sessionWindowsFrom(-Infinity);
  const byFamily = (from: number, to: number) => {
    const costs: Partial<Record<Family, number>> = {};
    for (let i = index.lowerBound(from), end = index.lowerBound(to); i < end; i++) {
      const family = familyOf(index.records[i]!.model);
      costs[family] = (costs[family] ?? 0) + index.costs[i]! * limitWeight(index.times[i]!, input.offers);
    }
    return costs;
  };
  // The span's own peak is 100 once a hit blocked it, whatever was read: the readings say how far the % got.
  const readPeakOf = (end: number) => {
    let peak: number | undefined;
    for (const s of snapshots) {
      if (s.fiveHour !== undefined && s.fiveHourResetsAt && Math.abs(Date.parse(s.fiveHourResetsAt) - end) <= RESET_MATCH_MS)
        peak = Math.max(peak ?? 0, s.fiveHour);
    }
    return peak;
  };
  const windows: HitWindow[] = [];
  const starts = new Set<number>();
  for (const span of sessionWindows.toReversed()) {
    if (span.inProgress || span.messages === 0)
      continue;
    const hits = span.limitHits ? sessionHits.filter(hit => span.limitHits!.includes(hit.ts)) : [];
    const hitAt = hits.length > 0 ? Math.min(...hits.map(hit => Date.parse(hit.ts))) : undefined;
    const resetsAt = hits.find(hit => hit.resetsAt)?.resetsAt;
    // A reset time that does not hold the hit is not this window's: the span's own place stands.
    const fromReset = resetsAt !== undefined && hitAt !== undefined && Date.parse(resetsAt) - FIVE_HOURS_MS <= hitAt && hitAt <= Date.parse(resetsAt);
    const start = fromReset ? Date.parse(resetsAt) - FIVE_HOURS_MS : Date.parse(span.start);
    const end = hitAt ?? Date.parse(span.end);
    // Two estimated spans can hold hits of one real window: it counts once.
    if (start < first || starts.has(start) || planChangeWithin(planHistory, start, end))
      continue;
    const plan = planAt(planHistory, new Date(start).toISOString());
    if (hitAt !== undefined) {
      const peak = readPeakOf(fromReset ? Date.parse(resetsAt) : Date.parse(span.end));
      starts.add(start);
      windows.push({ byFamily: byFamily(start, hitAt), cost: limitCostBetween(start, hitAt), hitAt: new Date(hitAt).toISOString(), ...peak !== undefined && { peak }, plan, start: new Date(start).toISOString() });
    }
    else if (span.source === 'reading' && span.peak !== undefined && span.peak < 100) {
      starts.add(start);
      windows.push({ byFamily: byFamily(start, end), cost: limitCostBetween(start, end), peak: span.peak, plan, start: span.start });
    }
  }

  const plans = PLANS.flatMap((plan): PlanCapacity[] => {
    const own = windows.filter(w => w.plan === plan);
    if (own.length === 0)
      return [];
    const hitCosts = own.filter(w => w.hitAt).map(w => w.cost);
    const missCosts = own.filter(w => !w.hitAt).map(w => w.cost);
    const m = median(hitCosts);
    const floor = missCosts.length > 0 ? Math.max(...missCosts) : undefined;
    const fit = fitRatio(fiveHourCalibrationPoints(snapshots.filter(s => planAt(planHistory, s.ts) === plan), limitCostBetween, first), input.now);
    return [{
      ...fit && { calibrated: 100 / fit.k, k: fit.k },
      ...m !== undefined && { capacity: Math.max(m, floor ?? 0), median: m },
      ...floor !== undefined && { floor },
      hits: hitCosts.length,
      misses: missCosts.length,
      plan,
    }];
  });
  return { plans, windows };
}

/** The limit-hit check as text: one line per window, then each plan's capacity beside its calibration's, then the plans' ratio beside the advertised one. */
export function formatHitReport(report: HitReport): string {
  const hits = report.windows.filter(w => w.hitAt);
  if (hits.length === 0)
    return 'No finished 5-hour window hit the limit.';
  const kOf = new Map(report.plans.map(p => [p.plan, p.k]));
  const dollars = (value: number | undefined) => (value === undefined ? '-' : `$${value.toFixed(0)}`);
  // The families with a tenth of the cost or more, largest first.
  const mix = (w: HitWindow) => Object.entries(w.byFamily)
    .filter(([, cost]) => cost >= w.cost / 10)
    .sort(([, a], [, b]) => b - a)
    .map(([family, cost]) => `${family} ${Math.round(cost / w.cost * 100)}%`)
    .join(', ');
  const lines = hits.map((w) => {
    const k = kOf.get(w.plan);
    return [
      w.start.slice(0, 16).replace('T', ' '),
      w.plan.padEnd(5),
      `hit after ${((Date.parse(w.hitAt!) - Date.parse(w.start)) / HOUR_MS).toFixed(1)} h`,
      `cost ${dollars(w.cost).padStart(5)}`,
      `calibration reads ${k === undefined ? '-' : `${(k * w.cost).toFixed(0)}%`}`.padEnd(23),
      (w.peak === undefined ? 'no reading' : `highest reading ${w.peak}%`).padEnd(20),
      mix(w),
    ].join('  ');
  });
  lines.push('', 'Capacity of a 5-hour window, in API-equivalent dollars (a usage offer\'s count at the normal rate):');
  for (const p of report.plans) {
    const versus = p.capacity !== undefined && p.calibrated !== undefined ? ` (hits / calibration ${(p.capacity / p.calibrated).toFixed(2)}x)` : '';
    lines.push(`${p.plan.padEnd(5)}  ${p.hits} hits, median ${dollars(p.median)}; highest of ${p.misses} windows below 100% ${dollars(p.floor)}; capacity ${dollars(p.capacity)}; calibration ${dollars(p.calibrated)}${versus}`);
  }
  const pro = report.plans.find(p => p.plan === 'pro');
  for (const p of report.plans) {
    const advertised = FIVE_HOUR_MULTIPLIERS[p.plan];
    if (p.plan === 'pro' || !pro || advertised === undefined)
      continue;
    const ratio = (a?: number, b?: number) => (a !== undefined && b !== undefined ? `${(a / b).toFixed(1)}x` : '-');
    lines.push(`${p.plan} holds ${ratio(p.capacity, pro.capacity)} Pro's dollars by the hits, ${ratio(p.calibrated, pro.calibrated)} by the calibrations; advertised ${advertised}x.`);
  }
  return lines.join('\n');
}

/** Median |error| in points and as a share of the real %, and the mean signed share: positive when the estimate is too high. */
function demandErrors(samples: readonly DemandSample[], estimate: (s: DemandSample) => number) {
  return {
    bias: samples.reduce((sum, s) => sum + (estimate(s) - s.real) / s.real, 0) / samples.length,
    points: median(samples.map(s => Math.abs(estimate(s) - s.real)))!,
    relative: median(samples.map(s => Math.abs(estimate(s) - s.real) / s.real))!,
  };
}

/** The plans side by side as text: one line per week, each plan's medians, then how far the report's plan went beyond another's demand. */
function formatByPlan(report: DemandReport): string[] {
  if (report.byPlan.length === 0)
    return ['No week ran on one plan with readings.'];
  const lines = report.byPlan.map(w => [
    w.start.slice(0, 10),
    w.plan.padEnd(5),
    `plan fit ${w.demand.toFixed(1)}% (${Math.round(w.hiddenHours)} h filled)`.padEnd(30),
    `real a day before the reset ${w.real === undefined ? '-' : `${w.real.toFixed(1)}%`}`.padEnd(36),
    `$${Math.round(w.cost)}`,
  ].join('  '));
  lines.push('');
  const medians = new Map<Plan, { demand: number; real?: number }>();
  for (const plan of new Set(report.byPlan.map(w => w.plan))) {
    const weeks = report.byPlan.filter(w => w.plan === plan);
    const reals = weeks.flatMap(w => w.real ?? []);
    const m = { demand: median(weeks.map(w => w.demand))!, real: median(reals) };
    medians.set(plan, m);
    // The limit stopped a week at the % it read.
    const atLimit = weeks.filter(w => w.real !== undefined && w.real / (w.rate ?? 1) >= convertWeekly(100, plan, report.plan)).length;
    lines.push(`${plan.padEnd(5)}  ${weeks.length} weeks: median plan fit ${m.demand.toFixed(1)}%; real a day before the reset ${m.real === undefined ? '-' : `${m.real.toFixed(1)}%`} (${reals.length} weeks, ${atLimit} at the limit); cost $${Math.round(median(weeks.map(w => w.cost))!)}`);
  }
  const own = medians.get(report.plan)?.real;
  for (const [plan, m] of medians) {
    if (plan !== report.plan && own !== undefined && m.demand > 0)
      lines.push(`The ${report.plan} weeks used ${(own / m.demand).toFixed(1)}x the plan fit's demand of the ${plan} weeks, a day before the reset.`);
  }
  return lines;
}

/** The demand check as text: one line per week, the errors of the typical pace and of the week's own, then the plans side by side. */
export function formatDemandReport(report: DemandReport): string {
  const counts = `Not cut by Pro: ${report.notCut}; cut, at the limit a day before the reset: ${report.atLimit}; cut, without a reading then: ${report.noTarget}.`;
  const byPlan = ['', `Demand by plan, in % of ${report.plan}:`, ...formatByPlan(report)];
  if (report.samples.length === 0)
    return [`No Max week could be checked. ${counts}`, ...byPlan].join('\n');
  const signed = (share: number) => `${share >= 0 ? '+' : ''}${Math.round(share * 100)}%`;
  const lines = report.samples.map(s => [
    s.start.slice(0, 10),
    s.plan.padEnd(5),
    `cut at ${s.cutPercent.toFixed(1)}% on ${s.cutAt.slice(0, 16).replace('T', ' ')}`,
    `real ${s.real.toFixed(1)}%`,
    `typical ${s.typicalEstimate.toFixed(1)}% (${signed((s.typicalEstimate - s.real) / s.real)})`,
    `own ${s.ownEstimate.toFixed(1)}% (${signed((s.ownEstimate - s.real) / s.real)})`,
  ].join('  '));
  const summary = (label: string, estimate: (s: DemandSample) => number) => {
    const e = demandErrors(report.samples, estimate);
    return `${label.padEnd(8)}  median error ${e.points.toFixed(1)} pts, ${Math.round(e.relative * 100)}% of the real %; mean bias ${signed(e.bias)}`;
  };
  lines.push(
    '',
    `${report.samples.length} weeks, in % of their own plan a day before the reset:`,
    summary('typical', s => s.typicalEstimate),
    summary('own', s => s.ownEstimate),
    report.typicalPace === undefined ? 'Typical pace: none (too little time observed), so the estimate is the cut.' : `Typical pace: ${(report.typicalPace * 24).toFixed(1)}% of ${report.plan} a day.`,
    counts,
    ...byPlan,
  );
  return lines.join('\n');
}
