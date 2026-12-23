import type { RecordIndex } from './recordIndex.ts';
import type { WindowPart } from './restarts.ts';
import type { ApiEvent } from './types.ts';

import { dayKey, startOfDay } from './aggregate.ts';
import { HOUR_MS, WEEK_MS } from './calibration.ts';
import { addDays } from './range.ts';
import { callDays } from './usageQueries.ts';
import { RESET_TOLERANCE_MS, weekStartFor } from './weekWindows.ts';

/** A weekly % at which the plan's limit is reached. */
const LIMIT = 100;
/** The hours the limit must take from a day: a reset day with only its evening free counts, one with a free afternoon does not. */
const MIN_BLOCKED_MS = 18 * HOUR_MS;
/** Calls sent before the limit still answer this long after it. */
const IN_FLIGHT_MS = 15 * 60_000;

/** A local day without a call that the weekly limit took from the user. */
export interface BlockedDay {
  /** `YYYY-MM-DD`. */
  day: string;
  /** ISO; when the limit let go, on this day or a later one. */
  until: string;
}

export interface BlockedDaysInput {
  /** The weekly-limit hits seen in the transcripts. */
  hits: readonly ApiEvent[];
  index: RecordIndex;
  now: number;
  /** The weekly windows with readings, by reset time (`windowParts`). */
  parts: ReadonlyMap<number, readonly WindowPart[]>;
  /** The weekly reset times seen in readings, sorted. */
  resets: readonly number[];
  timeZone: string;
}

interface Span {
  from: number;
  to: number;
}

/** The reset ending the window a hit fell in: the hit's own, as the readings write it, else the readings'; undefined when neither says. */
function resetOf(hit: ApiEvent, resets: readonly number[]): number | undefined {
  if (hit.resetsAt !== undefined) {
    const own = Date.parse(hit.resetsAt);
    return resets.find(reset => Math.abs(reset - own) <= RESET_TOLERANCE_MS) ?? own;
  }
  return resets.length > 0 ? weekStartFor(Date.parse(hit.ts), resets) + WEEK_MS : undefined;
}

/** The time the limit held the user, oldest first and apart: from a hit or a reading at the limit to a credit, a restart or the reset, or to a call, which an upgrade or extra usage let through. */
function blockedSpans({ hits, index, parts, resets }: BlockedDaysInput): Span[] {
  const spans: Span[] = [];
  const add = (from: number, reset: number) => {
    const part = parts.get(reset)?.findLast(({ start }) => start <= from);
    const credit = part?.credits.find(({ at }) => at > from);
    const call = index.times[index.lowerBound(from + IN_FLIGHT_MS)] ?? Infinity;
    spans.push({ from, to: Math.min(call, credit?.at ?? part?.end ?? reset) });
  };
  for (const [reset, windowParts] of parts) {
    for (const { readings } of windowParts) {
      for (const reading of readings) {
        if (reading.weekly >= LIMIT)
          add(Date.parse(reading.ts), reset);
      }
    }
  }
  for (const hit of hits) {
    // `seven_day_opus` and the like stop one model: the others still work.
    const reset = hit.limitType === 'seven_day' ? resetOf(hit, resets) : undefined;
    if (reset !== undefined)
      add(Date.parse(hit.ts), reset);
  }

  const merged: Span[] = [];
  for (const span of spans.filter(({ from, to }) => to > from).sort((a, b) => a.from - b.from)) {
    const last = merged.at(-1);
    if (last && span.from <= last.to)
      last.to = Math.max(last.to, span.to);
    else
      merged.push(span);
  }
  return merged;
}

/**
 * The days up to today without a call of which the weekly limit took `MIN_BLOCKED_MS` or more, oldest first. Only a
 * limit seen counts, in a hit or a reading at 100 %, never an estimate.
 */
export function blockedDays(input: BlockedDaysInput): BlockedDay[] {
  const { index, now, timeZone } = input;
  const used = new Set(callDays(index, timeZone));
  const today = dayKey(now, timeZone);
  const days = new Map<string, { ms: number; until: number }>();
  for (const { from, to } of blockedSpans(input)) {
    for (let day = dayKey(from, timeZone); day <= today; day = addDays(day, 1)) {
      const start = startOfDay(day, timeZone);
      if (start >= to)
        break;
      const ms = Math.min(to, startOfDay(addDays(day, 1), timeZone)) - Math.max(from, start);
      days.set(day, { ms: (days.get(day)?.ms ?? 0) + ms, until: to });
    }
  }
  return [...days]
    .filter(([day, { ms }]) => ms >= MIN_BLOCKED_MS && !used.has(day))
    .map(([day, { until }]) => ({ day, until: new Date(until).toISOString() }));
}
