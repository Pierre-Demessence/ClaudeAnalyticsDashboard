import type { Plan, PlanPeriod, Snapshot } from './types.ts';

import { FIVE_HOURS_MS, WEEK_MS } from './calibration.ts';
import { convertWeekly, planAt, planChanges, WEEKLY_MULTIPLIERS } from './plans.ts';
import { RESET_TOLERANCE_MS } from './weekWindows.ts';

/** A reading this many points under the previous one of its window marks a restart, or a credit. */
export const RESTART_DROP = 2;
/**
 * A drop that keeps this share of the previous % or more, with no plan change to explain it, is a
 * credit, not a restart: the usage goes on. Every restart seen read 2 % or less after it.
 */
export const CREDIT_KEEPS = 0.5;

/** Points the % lost at `at` (ms) while the usage went on. */
export interface Credit {
  at: number;
  points: number;
}

/** Where a weekly window's usage ran from `start` to `end` (ms) on one plan. */
export interface WindowPart {
  /** Where its % fell but its usage went on, oldest first: a reading's usage is its % plus the credits up to it. */
  credits: Credit[];
  end: number;
  /** The plan of the part's last reading, or of its start without one. */
  plan: Plan;
  readings: Snapshot[];
  start: number;
}

/** The final weekly % of a part, on its own plan. */
export interface PartPercent {
  /** The part has no reading to take it from. */
  estimated?: true;
  percent: number;
  plan: Plan;
  /** ISO. */
  start: string;
}

/**
 * When the usage of a window restarted, from its readings (oldest first): a reading
 * `RESTART_DROP` points or more under the previous one marks a restart, at the latest
 * plan change between the two, else at the later reading; an upgrade before the first
 * reading cannot show as a drop, and restarts the usage too. A drop that keeps
 * `CREDIT_KEEPS` of the % without a plan change is a credit instead.
 */
function restartTimes(
  readings: readonly Snapshot[],
  percentOf: (snapshot: Snapshot) => number,
  windowFrom: number,
  reset: number,
  changes: ReturnType<typeof planChanges>,
): { credits: Credit[]; restarts: Set<number> } {
  const restarts = new Set<number>();
  const credits: Credit[] = [];
  for (let i = 1; i < readings.length; i++) {
    const [before, after] = [readings[i - 1]!, readings[i]!];
    if (percentOf(after) > percentOf(before) - RESTART_DROP)
      continue;
    const [from, to] = [Date.parse(before.ts), Date.parse(after.ts)];
    // A plan change between the two readings explains the drop; else the later reading does.
    const change = changes.findLast(c => c.at > from && c.at <= to);
    // A friend's % fell by a third twice (49 to 33, 89.9 to 59.9) and kept rising at the same % per dollar.
    if (!change && percentOf(after) >= percentOf(before) * CREDIT_KEEPS)
      credits.push({ at: to, points: percentOf(before) - percentOf(after) });
    else
      restarts.add(change?.at ?? to);
  }
  const firstReading = Date.parse(readings[0]!.ts);
  for (const change of changes) {
    if (WEEKLY_MULTIPLIERS[change.to] > WEEKLY_MULTIPLIERS[change.from] && change.at > windowFrom && change.at < reset && firstReading >= change.at)
      restarts.add(change.at);
  }
  return { credits, restarts };
}

/**
 * Each weekly window with readings, by reset time (ms), split where its usage
 * restarted; parts oldest first. Anthropic restarts the weekly % before the reset
 * time on an upgrade (100% to 0% with the same reset time) and on a free reset; a
 * drop that keeps most of the % is a credit of the part it falls in.
 */
export function windowParts(snapshots: readonly Snapshot[], planHistory: readonly PlanPeriod[]): Map<number, WindowPart[]> {
  const byReset = new Map<number, Snapshot[]>();
  for (const snapshot of [...snapshots].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))) {
    const reset = Date.parse(snapshot.weeklyResetsAt);
    const group = byReset.get(reset);
    if (group)
      group.push(snapshot);
    else
      byReset.set(reset, [snapshot]);
  }
  const changes = planChanges(planHistory);

  const result = new Map<number, WindowPart[]>();
  for (const [reset, readings] of byReset) {
    const windowFrom = reset - WEEK_MS;
    const { credits, restarts } = restartTimes(readings, snapshot => snapshot.weekly, windowFrom, reset, changes);

    const starts = [windowFrom, ...[...restarts].sort((a, b) => a - b)];
    // A reading or a credit goes to the last part starting at or before it (the first part when none does).
    const partAt = (time: number) => Math.max(0, starts.findLastIndex(start => start <= time));
    const owned = starts.map((): Snapshot[] => []);
    for (const reading of readings)
      owned[partAt(Date.parse(reading.ts))]!.push(reading);
    const ownedCredits = starts.map((): Credit[] => []);
    for (const credit of credits)
      ownedCredits[partAt(credit.at)]!.push(credit);
    result.set(reset, starts.map((start, i) => {
      const last = owned[i]!.at(-1);
      return { credits: ownedCredits[i]!, end: starts[i + 1] ?? reset, plan: planAt(planHistory, last?.ts ?? new Date(start).toISOString()), readings: owned[i]!, start };
    }));
  }
  return result;
}

/**
 * Where the usage of the 5-hour window ending at `resetsAt` (ms) restarted last, from
 * the readings of that window, or undefined when it did not. The Pro to Max upgrade
 * moved the 5-hour reset, so the new window started 7 minutes before it (an upgrade before
 * the first reading); a drop under the same reset time (perhaps a free reset) is a restart too.
 */
export function fiveHourRestartAt(snapshots: readonly Snapshot[], planHistory: readonly PlanPeriod[], resetsAt: number): number | undefined {
  const readings = snapshots
    .filter(s => s.fiveHour !== undefined && s.fiveHourResetsAt !== undefined && Math.abs(Date.parse(s.fiveHourResetsAt) - resetsAt) <= RESET_TOLERANCE_MS)
    .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
  if (readings.length === 0)
    return undefined;
  const { restarts } = restartTimes(readings, snapshot => snapshot.fiveHour!, resetsAt - FIVE_HOURS_MS, resetsAt, planChanges(planHistory));
  return restarts.size > 0 ? Math.max(...restarts) : undefined;
}

function partOf(parts: ReadonlyMap<number, readonly WindowPart[]>, snapshot: Snapshot): WindowPart | undefined {
  const windowParts = parts.get(Date.parse(snapshot.weeklyResetsAt));
  const time = Date.parse(snapshot.ts);
  return windowParts?.findLast(part => part.start <= time) ?? windowParts?.[0];
}

/** Where a reading's cost counts from: the start of its part (its window's start when the window has no parts). */
export function partStartOf(parts: ReadonlyMap<number, readonly WindowPart[]>): (snapshot: Snapshot) => number {
  return snapshot => partOf(parts, snapshot)?.start ?? Date.parse(snapshot.weeklyResetsAt) - WEEK_MS;
}

/** The points a reading's % lost to credits in its part up to it: its usage is its % plus them. */
export function partCreditOf(parts: ReadonlyMap<number, readonly WindowPart[]>): (snapshot: Snapshot) => number {
  return (snapshot) => {
    const time = Date.parse(snapshot.ts);
    return (partOf(parts, snapshot)?.credits ?? []).filter(credit => credit.at <= time).reduce((sum, credit) => sum + credit.points, 0);
  };
}

/**
 * The final % of a part that ended at a restart, on its own plan: its last
 * reading, else the calibrated cost since its start (0 without a calibration).
 */
export function endedPartPercent(
  part: WindowPart,
  costBetween: (from: number, to: number) => number,
  /** Calibrated % per dollar, and the plan it was fitted on. */
  calibration: { k: number; plan: Plan } | undefined,
): PartPercent {
  const start = new Date(part.start).toISOString();
  const last = part.readings.at(-1);
  if (last)
    return { percent: last.weekly, plan: part.plan, start };
  if (!calibration)
    return { estimated: true, percent: 0, plan: part.plan, start };
  const percent = Math.min(100, convertWeekly(calibration.k * costBetween(part.start, part.end), calibration.plan, part.plan));
  return { estimated: true, percent, plan: part.plan, start };
}
