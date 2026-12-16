import type { WindowPart } from './restarts.ts';
import type { Plan, Snapshot } from './types.ts';

import { DAY_MS, HOUR_MS } from './calibration.ts';

export interface PacingPoint {
  at: number;
  percent: number;
}

/** A part of the window that ended at a restart. */
export interface EarlierPacing {
  plan: Plan;
  /** 0 at the part's start, then its readings. */
  points: PacingPoint[];
}

export interface WeekPacing {
  /** The parts of the window that ended at a restart, oldest first, on their own plan's %. */
  earlier?: EarlierPacing[];
  /** Window start and reset, ms. */
  from: number;
  /** Weekly % of the running part so far: 0 at its start, each reading, then now when estimated. */
  points: PacingPoint[];
  /** The running part started at a restart: when, its plan and the one before. */
  restart?: { at: number; plan: Plan; previousPlan: Plan };
  /** % of the weekly limit per day left to reach 100 % at reset, never more than the % left; undefined once the reset has passed. */
  roomPerDay?: number;
  to: number;
  /** % of the weekly limit used per day so far in the running part, over at least one day; undefined in its first hour. */
  usedPerDay?: number;
}

export interface PacingInput {
  now: number;
  /** The window's parts, oldest first; the last one is running. */
  parts: readonly WindowPart[];
  resetsAt: number;
  /** Weekly % the room left counts from, when the usage since a reading too recent to show adds to it; `usedNow` by default. */
  roomFrom?: number;
  /** When `usedNow` was measured, ms: the last reading's time when the % is shown as read; `now` by default (an estimate for now, or a week without a reading). */
  usedAt?: number;
  /** Weekly % now: the last reading, or the estimate since it. */
  usedNow: number;
  windowMs: number;
}

function pointsOf(readings: readonly Snapshot[], start: number, until: number, includeStart: boolean): PacingPoint[] {
  const points = [{ at: start, percent: 0 }];
  for (const reading of [...readings].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))) {
    const at = Date.parse(reading.ts);
    // A reading of 0 at the start is the start point itself.
    if ((includeStart ? at > start || (at === start && reading.weekly > 0) : at > start) && at <= until)
      points.push({ at, percent: reading.weekly });
  }
  return points;
}

/** How the weekly % builds up over the current window since its last restart, and the daily room left. */
export function weekPacing({ now, parts, resetsAt, roomFrom, usedAt, usedNow, windowMs }: PacingInput): WeekPacing {
  const from = resetsAt - windowMs;
  const running = parts.at(-1) ?? { credits: [], end: resetsAt, plan: 'pro' as const, readings: [], start: from };
  const restarted = parts.length > 1;
  const points = pointsOf(running.readings, running.start, now, restarted);
  const last = points.at(-1)!;
  if (last.at < now && usedNow !== last.percent)
    points.push({ at: now, percent: usedNow });

  const pacing: WeekPacing = { from, points, to: resetsAt };
  if (restarted) {
    const ended = parts.slice(0, -1);
    pacing.earlier = ended
      .filter(part => part.readings.length > 0)
      .map(part => ({ plan: part.plan, points: pointsOf(part.readings, part.start, part.end, part.start !== from) }));
    pacing.restart = { at: running.start, plan: running.plan, previousPlan: ended.at(-1)!.plan };
  }
  const elapsed = (usedAt ?? now) - running.start;
  // A rate per day over less than a day is not meaningful: it counts as one day, so the numbers stay within the %.
  if (elapsed >= HOUR_MS)
    pacing.usedPerDay = usedNow / Math.max(elapsed / DAY_MS, 1);
  const daysLeft = (resetsAt - now) / DAY_MS;
  if (daysLeft > 0)
    pacing.roomPerDay = Math.max(0, 100 - (roomFrom ?? usedNow)) / Math.max(daysLeft, 1);
  return pacing;
}
