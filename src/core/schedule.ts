import type { Offer } from './offers.ts';

import { IDLE_GAP_MS } from './activeTime.ts';
import { dayKey } from './aggregate.ts';
import { HOUR_MS, WEEK_MS } from './calibration.ts';
import { afterLimitMs, limitMs, OFFERS } from './offers.ts';

/** Past weeks the profile is built from. */
export const SCHEDULE_WEEKS = 8;
/** Fewer whole weeks of history than this give no profile: the forecast keeps the flat pace. */
export const MIN_SCHEDULE_WEEKS = 3;
/** A day with less active time gives no pace: a few seconds between two messages would make it huge. */
const MIN_DAY_ACTIVE_MS = IDLE_GAP_MS;

const BUCKETS = 7 * 24;
// Every time zone offset is a multiple of 15 minutes, so a slot never straddles a local hour.
const SLOT_MS = 900_000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const bucketFormats = new Map<string, Intl.DateTimeFormat>();
// Kept across builds like `dayKey`'s: the backtest replays the profile hundreds of times over the same weeks.
const bucketSlots = new Map<string, Map<number, number>>();

/** Local weekday (Monday = 0) × 24 + local hour of an instant. */
export function bucketOf(ms: number, timeZone: string): number {
  let slots = bucketSlots.get(timeZone);
  if (!slots) {
    slots = new Map();
    bucketSlots.set(timeZone, slots);
  }
  const slot = Math.floor(ms / SLOT_MS);
  let bucket = slots.get(slot);
  if (bucket === undefined) {
    let format = bucketFormats.get(timeZone);
    if (!format) {
      format = new Intl.DateTimeFormat('en-US', { hour: '2-digit', hourCycle: 'h23', timeZone, weekday: 'short' });
      bucketFormats.set(timeZone, format);
    }
    const parts = format.formatToParts(ms);
    const part = (type: string) => parts.find(p => p.type === type)!.value;
    bucket = WEEKDAYS.indexOf(part('weekday')) * 24 + Number(part('hour'));
    slots.set(slot, bucket);
  }
  return bucket;
}

/**
 * When a user is active, as active ms per local weekday × hour, one set of
 * 168 buckets per past week, the most recent first. Week `i` (from 0) spans
 * `now - (i + 1)` weeks to `now - i` weeks.
 */
export interface Schedule {
  timeZone: string;
  weeks: readonly Float64Array[];
}

/**
 * The profile of the whole weeks before `now` (at most `SCHEDULE_WEEKS`), from
 * message times in ascending order. Active time is measured as `activeByFamily`
 * does: each gap up to `IDLE_GAP_MS` goes to the later message, here to its
 * bucket. Undefined with under `MIN_SCHEDULE_WEEKS` weeks since `historyFrom`.
 */
export function buildSchedule(times: ArrayLike<number>, now: number, timeZone: string, historyFrom: number): Schedule | undefined {
  const count = Math.min(SCHEDULE_WEEKS, Math.floor((now - historyFrom) / WEEK_MS));
  if (count < MIN_SCHEDULE_WEEKS)
    return undefined;
  const weeks = Array.from({ length: count }, () => new Float64Array(BUCKETS));
  const from = now - count * WEEK_MS;
  for (let i = firstAtOrAfter(times, from); i < times.length; i++) {
    const ms = times[i]!;
    if (ms >= now)
      break;
    const gap = i > 0 ? ms - times[i - 1]! : Infinity;
    if (gap <= IDLE_GAP_MS)
      weeks[Math.floor((now - 1 - ms) / WEEK_MS)]![bucketOf(ms, timeZone)]! += gap;
  }
  return { timeZone, weeks };
}

function firstAtOrAfter(times: ArrayLike<number>, ms: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (times[mid]! < ms)
      low = mid + 1;
    else
      high = mid;
  }
  return low;
}

/** Share of each bucket's hour that `from`–`to` covers, the partial hours pro-rata, time in a usage offer as the limits count it. */
function bucketShares(from: number, to: number, timeZone: string, offers: readonly Offer[]): Float64Array {
  const shares = new Float64Array(BUCKETS);
  for (let t = from; t < to;) {
    const end = Math.min(to, (Math.floor(t / SLOT_MS) + 1) * SLOT_MS);
    shares[bucketOf(t, timeZone)]! += limitMs(t, end, offers) / HOUR_MS;
    t = end;
  }
  return shares;
}

/**
 * Active hours each past week had in the local weekdays and hours that
 * `from`–`to` covers (at most a week), most recent week first. An hour in a
 * usage offer of the slice counts as the limits count it (`limitMs`).
 */
export function sliceHours({ timeZone, weeks }: Schedule, from: number, to: number, offers: readonly Offer[] = OFFERS): number[] {
  const shares = bucketShares(from, to, timeZone, offers);
  return weeks.map(week => week.reduce((sum, activeMs, bucket) => sum + activeMs * shares[bucket]!, 0) / HOUR_MS);
}

/**
 * The instant after `from` by which the profile's mean week has added `hours`
 * active hours, counted as `sliceHours` does, walking its buckets forward; undefined if not before `to`.
 */
export function timeAfterActiveHours({ timeZone, weeks }: Schedule, from: number, to: number, hours: number, offers: readonly Offer[] = OFFERS): number | undefined {
  let left = hours * HOUR_MS;
  for (let t = from; t < to;) {
    const end = Math.min(to, (Math.floor(t / SLOT_MS) + 1) * SLOT_MS);
    const bucket = bucketOf(t, timeZone);
    // Active time is spread evenly over its hour.
    const perMs = weeks.reduce((sum, week) => sum + week[bucket]!, 0) / weeks.length / HOUR_MS;
    const gained = perMs * limitMs(t, end, offers);
    if (gained >= left)
      return afterLimitMs(t, left / perMs, offers);
    left -= gained;
    t = end;
  }
  return undefined;
}

/**
 * $ per active hour of each local day with at least `MIN_DAY_ACTIVE_MS` of
 * active use, for messages (times ascending, with their costs) from `from` to
 * `to`; gaps as `buildSchedule`.
 */
export function dailyActivePaces(times: ArrayLike<number>, costs: ArrayLike<number>, from: number, to: number, timeZone: string): Map<string, number> {
  const days = new Map<string, { activeMs: number; cost: number }>();
  for (let i = firstAtOrAfter(times, from); i < times.length; i++) {
    const ms = times[i]!;
    if (ms >= to)
      break;
    const day = dayKey(ms, timeZone);
    const totals = days.get(day) ?? { activeMs: 0, cost: 0 };
    const gap = i > 0 ? ms - times[i - 1]! : Infinity;
    if (gap <= IDLE_GAP_MS)
      totals.activeMs += gap;
    totals.cost += costs[i]!;
    days.set(day, totals);
  }
  const paces = new Map<string, number>();
  for (const [day, { activeMs, cost }] of days) {
    if (activeMs >= MIN_DAY_ACTIVE_MS && cost > 0)
      paces.set(day, cost / (activeMs / HOUR_MS));
  }
  return paces;
}
