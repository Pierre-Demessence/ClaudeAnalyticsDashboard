import type { Flush } from './cacheAnomalies.ts';
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { ApiEvent, UsageRecord } from './types.ts';

import { startOfDay } from './aggregate.ts';
import { sessionProjects } from './breakdown.ts';
import { detectFlushes } from './cacheAnomalies.ts';
import { DAY_MS, WEEK_MS } from './calibration.ts';
import { costParts, priceOf } from './pricing.ts';
import { addDays, DAILY_RANGE_MAX_DAYS, rangeDays } from './range.ts';
import { createRecordIndex } from './recordIndex.ts';
import { compareVersions } from './versions.ts';
import { weekStarter } from './weekWindows.ts';

/** Days averaged in the weekday × hour heatmap. */
const HEATMAP_DAYS = 28;
/** Days in the daily cache-share chart. */
const CACHE_DAYS = 14;
/** Upper edges of the cost-per-message bins, in USD; the last bin is open. */
export const COST_BIN_EDGES = [0.01, 0.03, 0.1, 0.3, 1, 3, 10] as const;
/** A message costing this much or more is an outlier. */
const OUTLIER_USD = 1;
const MAX_OUTLIERS = 5;
/** How long each prompt cache lives without a hit. */
const CACHE_LIFETIME_MS = { cacheWrite1h: 3_600_000, cacheWrite5m: 300_000 } as const;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export type CostCause = 'input' | 'output' | 'cacheWrite5m' | 'cacheWrite1h' | 'cacheRead';

export interface Outlier {
  name: string;
  cause: CostCause;
  cost: number;
  /** Directory the conversation started in. */
  path: string;
  /** Time since the conversation's previous message, when it outlived the written cache. */
  pauseMs?: number;
  /** Tokens of the `cause` kind. */
  tokens: number;
  ts: string;
}

/** The cache flushes of one local day. */
export interface DayFlushes {
  /** USD the rewrites cost beyond reading the same tokens from the cache. */
  extra: number;
  idleGap: number;
  noGap: number;
}

/** Cache use over the `messages` range. */
export interface CacheWeek {
  /** Share of input tokens read from the cache, 0–1. */
  readShare: number;
  /** What the cached input would have cost as fresh input, minus what reading it and writing it to the cache cost. */
  saved: number;
  /** Share of the cost spent writing the cache, 0–1. */
  writeCostShare: number;
}

/** When and how the usage happens. Costs are API-equivalent USD. */
export interface Activity {
  cache: {
    /** Whether `daily` holds local days or, for a range over 62 days, weekly windows. */
    bucket: 'day' | 'week';
    /** The last 14 local days, or the cache range's days or weekly windows; `day` is the local day a bucket starts. `readShare` is absent without usage, `flushes` without any. */
    daily: { day: string; flushes?: DayFlushes; readShare?: number }[];
    /** The `messages` range (the current weekly window by default); absent without usage. */
    week?: CacheWeek;
  };
  /** Average cost per day for each weekday (Monday first) and local hour, over `from`–`to` (local days). */
  heatmap: { cells: number[][]; from: string; to: string };
  /** Costs of the `messages` range's messages (the current weekly window by default). */
  messageCost: {
    /** Message counts per bin of `COST_BIN_EDGES`. */
    bins: number[];
    outlierCount: number;
    /** The most expensive outliers, costliest first. */
    outliers: Outlier[];
  };
  /** Local days, within the usage chart, on which the highest Claude Code version seen rose. */
  upgrades: { day: string; version: string }[];
}

export interface ActivityInput {
  /** Span of the cache-share chart; the last 14 local days by default. */
  cache?: Range;
  /** First local day of the usage chart. */
  chartFrom: string;
  /** Last local day of the usage chart; open by default. */
  chartTo?: string;
  /** Compactions excuse a cache read drop; other events are ignored. */
  events?: readonly ApiEvent[];
  /** Days averaged in the weekday × hour heatmap; the last 28 local days by default. */
  heatmap?: Range;
  /** The records sorted and priced once, when the caller has them: `records` is then not read. */
  index?: RecordIndex;
  /** Messages behind the cache stats and the cost bins; those from `weekStart` on by default. */
  messages?: Range;
  now: number;
  records: readonly UsageRecord[];
  timeZone: string;
  /** Start of the current weekly window: where the default `messages` begins. */
  weekStart?: number;
  /** Start of the weekly window holding a time, for the cache chart of a long range; local Mondays by default. */
  weekStartOf?: (ms: number) => number;
}

const localTimes = new Map<string, (ms: number) => { day: string; hour: number; weekday: number }>();

/**
 * Local day, weekday (Monday = 0) and hour of an instant, memoized per 15-minute slot and time zone: a range's
 * queries and its activity read the same slots.
 */
export function localTimeOf(timeZone: string): (ms: number) => { day: string; hour: number; weekday: number } {
  let lookup = localTimes.get(timeZone);
  if (lookup)
    return lookup;
  const format = new Intl.DateTimeFormat('en-US', { day: '2-digit', hour: '2-digit', hourCycle: 'h23', month: '2-digit', timeZone, weekday: 'short', year: 'numeric' });
  // Every time zone offset is a multiple of 15 minutes, so a slot never straddles a local hour.
  const slots = new Map<number, { day: string; hour: number; weekday: number }>();
  lookup = (ms) => {
    const slot = Math.floor(ms / 900_000);
    let local = slots.get(slot);
    if (!local) {
      const parts = format.formatToParts(ms);
      const part = (type: string) => parts.find(p => p.type === type)!.value;
      local = { day: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')), weekday: WEEKDAYS.indexOf(part('weekday')) };
      slots.set(slot, local);
    }
    return local;
  };
  localTimes.set(timeZone, lookup);
  return lookup;
}

/** Local days from `from` to `to` inclusive. */
function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  // UTC noon steps never skip or repeat a calendar day.
  for (let ms = Date.parse(`${from}T12:00:00Z`); ; ms += DAY_MS) {
    const day = new Date(ms).toISOString().slice(0, 10);
    if (day > to)
      return days;
    days.push(day);
  }
}

const inputTokens = (r: UsageRecord) => r.input + r.cacheRead + r.cacheWrite5m + r.cacheWrite1h;

function heatmapOf(index: RecordIndex, localTime: ReturnType<typeof localTimeOf>, range: Range, now: number): Activity['heatmap'] {
  // Days after today have no usage yet and must not dilute the averages.
  const to = localTime(Math.min(range.to - 1, now)).day;
  const first = Math.min(now, index.times[0] ?? now);
  const firstDay = localTime(first).day;
  const earliest = localTime(range.from).day;
  const from = firstDay > earliest ? firstDay : earliest;

  const dayCounts = Array.from<number>({ length: 7 }).fill(0);
  for (const day of daysBetween(from, to))
    dayCounts[(new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7]!++;

  const cells = Array.from({ length: 7 }, () => Array.from<number>({ length: 24 }).fill(0));
  // Records more than a day outside the range are skipped before the costlier local-time lookup; the day is the time zone margin.
  const near = index.lowerBound(range.from - DAY_MS);
  for (let i = near, end = index.lowerBound(range.to + DAY_MS); i < end; i++) {
    const local = localTime(index.times[i]!);
    if (local.day >= from && local.day <= to)
      cells[local.weekday]![local.hour]! += index.costs[i]!;
  }
  return { cells: cells.map((row, weekday) => row.map(total => (dayCounts[weekday] ? total / dayCounts[weekday] : 0))), from, to };
}

function cacheOf(week: readonly UsageRecord[], index: RecordIndex, flushes: readonly Flush[], localTime: ReturnType<typeof localTimeOf>, range: Range, now: number, weekStartOf: (ms: number) => number): Activity['cache'] {
  let read = 0;
  let input = 0;
  let saved = 0;
  let writeCost = 0;
  let cost = 0;
  for (const record of week) {
    read += record.cacheRead;
    input += inputTokens(record);
    const price = priceOf(record);
    const parts = costParts(record, price);
    // The same tokens as plain input, at the price the message was billed at: no cache read, no cache write.
    const uncached = costParts({ cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: inputTokens(record), model: record.model, output: record.output, speed: record.speed }, price);
    if (!parts || !uncached)
      continue;
    saved += uncached.input - (parts.input + parts.cacheRead + parts.cacheWrite5m + parts.cacheWrite1h);
    writeCost += parts.cacheWrite5m + parts.cacheWrite1h;
    cost += parts.input + parts.output + parts.cacheWrite5m + parts.cacheWrite1h + parts.cacheRead;
  }

  // Nothing happened after now.
  const shown = { from: range.from, to: Math.min(range.to, now + 1) };
  const bucket = rangeDays(range) > DAILY_RANGE_MAX_DAYS ? 'week' : 'day';
  const bucketOf = (ms: number) => localTime(bucket === 'day' ? ms : weekStartOf(ms)).day;
  const buckets: string[] = [];
  if (bucket === 'day') {
    buckets.push(...daysBetween(localTime(shown.from).day, localTime(shown.to - 1).day));
  }
  else {
    for (let start = weekStartOf(shown.from); start < shown.to;) {
      buckets.push(localTime(start).day);
      const next = weekStartOf(start + WEEK_MS);
      start = next > start ? next : start + WEEK_MS;
    }
  }

  const perBucket = new Map<string, { input: number; read: number }>();
  for (let i = index.lowerBound(shown.from), end = shown.to <= shown.from ? 0 : index.lowerBound(shown.to); i < end; i++) {
    const record = index.records[i]!;
    const ms = index.times[i]!;
    const key = bucketOf(ms);
    const totals = perBucket.get(key) ?? { input: 0, read: 0 };
    totals.read += record.cacheRead;
    totals.input += inputTokens(record);
    perBucket.set(key, totals);
  }

  const flushesPerBucket = new Map<string, DayFlushes>();
  for (const flush of flushes) {
    const ms = Date.parse(flush.ts);
    if (ms < shown.from || ms >= shown.to)
      continue;
    const key = bucketOf(ms);
    const totals = flushesPerBucket.get(key) ?? { extra: 0, idleGap: 0, noGap: 0 };
    totals[flush.kind]++;
    totals.extra += flush.extra;
    flushesPerBucket.set(key, totals);
  }

  return {
    bucket,
    week: input > 0 ? { readShare: read / input, saved, writeCostShare: cost > 0 ? writeCost / cost : 0 } : undefined,
    daily: buckets.map((day) => {
      const totals = perBucket.get(day);
      const bucketFlushes = flushesPerBucket.get(day);
      return { day, ...totals?.input ? { readShare: totals.read / totals.input } : {}, ...bucketFlushes && { flushes: bucketFlushes } };
    }),
  };
}

function messageCostOf(week: readonly UsageRecord[], first: number, index: RecordIndex): Activity['messageCost'] {
  const bins = Array.from<number>({ length: COST_BIN_EDGES.length + 1 }).fill(0);
  const expensive: { cost: number; origin: number; record: UsageRecord }[] = [];
  for (const [i, record] of week.entries()) {
    const cost = index.costs[first + i]!;
    const bin = COST_BIN_EDGES.findIndex(edge => cost < edge);
    bins[bin === -1 ? COST_BIN_EDGES.length : bin]!++;
    if (cost >= OUTLIER_USD)
      expensive.push({ cost, origin: index.origin(first + i), record });
  }
  // Equal costs keep the order the records came in.
  expensive.sort((a, b) => b.cost - a.cost || a.origin - b.origin);

  const projectFor = sessionProjects(index);
  const outliers = expensive.slice(0, MAX_OUTLIERS).map(({ cost, record }): Outlier => {
    const parts = costParts(record)!;
    const cause = (Object.keys(parts) as CostCause[]).reduce((a, b) => (parts[b] > parts[a] ? b : a));
    const outlier: Outlier = { ...projectFor(record), cause, cost, tokens: record[cause], ts: record.ts };
    if ((cause === 'cacheWrite5m' || cause === 'cacheWrite1h') && record.sessionId) {
      const ms = Date.parse(record.ts);
      // The main conversation and each subagent have their own cache: another one at work does not keep it alive.
      let previous = -Infinity;
      for (const other of index.sessionRecords(record.sessionId)) {
        const otherMs = Date.parse(other.ts);
        if (Boolean(other.sidechain) === Boolean(record.sidechain) && other.agentId === record.agentId && otherMs < ms && otherMs > previous)
          previous = otherMs;
      }
      if (ms - previous > CACHE_LIFETIME_MS[cause] && previous > -Infinity)
        outlier.pauseMs = ms - previous;
    }
    return outlier;
  });

  return { bins, outlierCount: expensive.length, outliers };
}

interface VersionChange { time: number; version: string }

/** The version changes of an index depend on its records only, so a build in any time zone shares them. */
const versionChanges = new WeakMap<RecordIndex, VersionChange[]>();

function versionChangesOf(index: RecordIndex): VersionChange[] {
  const kept = versionChanges.get(index);
  if (kept)
    return kept;
  const changes: VersionChange[] = [];
  let highest: string | undefined;
  // Versions known to be below the highest so far, so a message of an older install is not compared again.
  const lower = new Set<string>();
  for (const record of index.records) {
    const version = record.version;
    // Most messages carry the version already highest: nothing to compare.
    if (!version || version === highest || lower.has(version))
      continue;
    const against = highest ? compareVersions(version, highest) : Infinity;
    // A version that is no higher stays out, also one that does not compare (not numeric); only a lower one is remembered.
    if (!(against > 0)) {
      if (against <= 0)
        lower.add(version);
      continue;
    }
    if (highest) {
      changes.push({ time: Date.parse(record.ts), version });
      lower.add(highest);
    }
    highest = version;
  }
  versionChanges.set(index, changes);
  return changes;
}

function upgradesOf(index: RecordIndex, localTime: ReturnType<typeof localTimeOf>, chartFrom: string, chartTo: string): Activity['upgrades'] {
  const byDay = new Map<string, string>();
  for (const { time, version } of versionChangesOf(index))
    byDay.set(localTime(time).day, version);
  return [...byDay].filter(([day]) => day >= chartFrom && day <= chartTo).map(([day, version]) => ({ day, version }));
}

/** Heatmap, cache use, message costs and Claude Code upgrades. */
export function buildActivity({ cache, chartFrom, chartTo = '9999-12-31', events = [], heatmap, index: given, messages, now, records, timeZone, weekStart = -Infinity, weekStartOf }: ActivityInput): Activity {
  const index = given ?? createRecordIndex(records);
  const localTime = localTimeOf(timeZone);
  const today = localTime(now).day;
  const endOfToday = startOfDay(addDays(today, 1), timeZone);
  const heatmapRange = heatmap ?? { from: startOfDay(addDays(today, -(HEATMAP_DAYS - 1)), timeZone), to: endOfToday };
  const cacheRange = cache ?? { from: startOfDay(addDays(today, -(CACHE_DAYS - 1)), timeZone), to: endOfToday };
  const messagesRange = messages ?? { from: weekStart, to: Infinity };
  const week = index.between(messagesRange.from, messagesRange.to);
  // A conversation's cache state runs from its start: the flushes of the range need its sessions whole.
  const flushes = detectFlushes(index.sessionsTouching(cacheRange.from, cacheRange.to), events);
  return {
    cache: cacheOf(week, index, flushes, localTime, cacheRange, now, weekStartOf ?? weekStarter([], timeZone)),
    heatmap: heatmapOf(index, localTime, heatmapRange, now),
    messageCost: messageCostOf(week, index.lowerBound(messagesRange.from), index),
    upgrades: upgradesOf(index, localTime, chartFrom, chartTo),
  };
}
