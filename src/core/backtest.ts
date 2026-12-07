import type { WindowForecast } from './forecast.ts';
import type { DashboardSummary, SummaryInput } from './summary.ts';
import type { PlanPeriod, Snapshot, UsageRecord } from './types.ts';

import { DAY_MS, FIVE_HOURS_MS, HOUR_MS, WEEK_MS } from './calibration.ts';
import { TIGHT_FROM } from './forecast.ts';
import { windowParts } from './restarts.ts';
import { FINAL_READING_MS } from './share.ts';
import { median } from './stats.ts';
import { buildSummary } from './summary.ts';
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
  /** Share of finals inside [low, high]. */
  coverage: number;
  kind: WindowKind;
  /** The "Likely to hit the limit" verdict: the median projection reaches 100 %. */
  likely: WarningScore;
  /** `early`: more than half the window was left at the call. */
  lead: 'all' | 'early' | 'late';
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
  planHistory: readonly PlanPeriod[];
  records: readonly UsageRecord[];
  snapshots: readonly Snapshot[];
  stepMs?: number;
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

/** Scores per window kind, method and lead; groups without samples are left out. */
export function scoreSamples(samples: readonly BacktestSample[], thresholds: Thresholds): BacktestScore[] {
  const groups = new Map<string, { lead: BacktestScore['lead']; list: BacktestSample[] }>();
  const add = (key: string, lead: BacktestScore['lead'], sample: BacktestSample) => {
    const group = groups.get(key) ?? { lead, list: [] };
    group.list.push(sample);
    groups.set(key, group);
  };
  for (const sample of samples) {
    const base = `${sample.kind}|${sample.method}`;
    add(`${base}|all`, 'all', sample);
    const lead = sample.remainingShare > EARLY_SHARE ? 'early' : 'late';
    add(`${base}|${lead}`, lead, sample);
  }

  return [...groups.entries()].map(([key, { lead, list }]) => {
    const [kind, method] = key.split('|') as [WindowKind, WindowForecast['method']];
    const threshold = thresholds[kind];
    const inRange = list.filter(s => cap(s.low) <= s.final && s.final <= cap(s.high)).length;
    return {
      coverage: inRange / list.length,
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
  const restartStarts = [...windowParts(snapshots, planHistory)].map(([resetsAt, parts]) => ({ resetsAt, starts: parts.slice(1).map(part => part.start) }));
  // A forecast made before a restart of its window predicted a part that ended before the target instant.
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
      planHistory,
      records: records.slice(0, upperBound(recordTimes, at)),
      snapshots: snapshots.slice(0, upperBound(snapshotTimes, at)),
      timeZone,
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
    scores: scoreSamples(samples, { fiveHour: input.limitThreshold, weekly: input.weekLimitThreshold }),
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
  const order = [...scores].sort((a, b) => a.kind.localeCompare(b.kind) || a.method.localeCompare(b.method) || a.lead.localeCompare(b.lead));
  const lines = order.map(s => [
    s.kind.padEnd(8),
    s.method.padEnd(10),
    s.lead.padEnd(5),
    `${String(s.windows).padStart(3)} windows`,
    `${String(s.samples).padStart(5)} samples`,
    `median error ${s.medianAbsError.toFixed(1)} pts`,
    `final in range ${percent(s.coverage)}`,
    formatWarning('likely', s.likely),
    formatWarning('tight or worse', s.tight),
  ].join('  '));
  lines.push('', `Left out for lack of a final value: ${leftOut.weekly} weekly, ${leftOut.fiveHour} 5-hour windows.`);
  return lines.join('\n');
}
