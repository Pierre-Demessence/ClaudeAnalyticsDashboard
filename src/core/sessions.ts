import type { Offer } from './offers.ts';
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { Savings, Shifts } from './shifts.ts';
import type { ApiEvent, PlanPeriod, Snapshot, UsageRecord } from './types.ts';

import { dayKey, startOfDay } from './aggregate.ts';
import { sessionProjects } from './breakdown.ts';
import { DAY_MS, FIVE_HOURS_MS } from './calibration.ts';
import { limitWeight } from './offers.ts';
import { convertPercent, planAt } from './plans.ts';
import { createRecordIndex } from './recordIndex.ts';
import { addSavings, shiftsOf } from './shifts.ts';
import { median } from './stats.ts';

/** 5-hour % from which a window counts as spent: a new agent run would stop almost at once. */
export const DEFAULT_LIMIT_THRESHOLD = 95;
/** A window without Claude Code messages is shown from this 5-hour %: below it, stray usage from outside the transcripts. */
const MIN_UNTRACKED_PEAK = 5;
/** Local days shown, today included. */
const SESSION_DAYS = 7;
/** A hit's reset time matches a window's end within this margin: readings round ends to the minute. */
export const RESET_MATCH_MS = 60_000;

export interface FiveHourWindow {
  /** The window's peak, read or estimated (`peakEstimated`), reached the limit threshold, or a rate limit blocked it. */
  capped?: true;
  /** ISO; the earlier of the first reading at the limit threshold and the first rate-limit hit: from there the limit hid the demand. */
  cappedAt?: string;
  /** The 5-hour % at `cappedAt`: the reading's value, 100 for a hit. */
  capPercent?: number;
  cost: number;
  /** ISO; for a window still running, its future end. */
  end: string;
  inProgress?: true;
  /** ISO times of the rate-limit hits seen in the transcripts during the window; absent without any. */
  limitHits?: string[];
  messages: number;
  /** Highest 5-hour % read in the window, or `k ×` its limit dollars when `peakEstimated`; 100 when a rate limit blocked it. */
  peak?: number;
  peakEstimated?: true;
  /** By cost, highest first. */
  projects: { name: string; path: string; cost: number }[];
  /** `reading`: placed by a reading's reset time; `estimated`: opened by the first message after the previous window. */
  source: 'reading' | 'estimated';
  /** ISO. */
  start: string;
}

/** A window's place and totals; `withProjects` adds the projects, the costly part. */
export type FiveHourSpan = Omit<FiveHourWindow, 'projects'>;

/** Medians leave out the window in progress; the cost median also leaves out windows without Claude Code messages. */
export interface SessionStats { blocked: number; capped: number; count: number; medianCost?: number; medianPeak?: number }

export interface Sessions {
  /** The local days of the range, newest first (the last 7 without one), plus tomorrow while the window in progress runs into it. */
  days: string[];
  /** Windows overlapping the range, newest first. */
  windows: FiveHourWindow[];
}

export interface SessionsInput {
  /** Rate-limit hits of the 5-hour kind, merged as `dedupeHits` does. */
  hits?: readonly ApiEvent[];
  /** % of the 5-hour limit per dollar, when calibrated. */
  k?: number;
  limitThreshold: number;
  now: number;
  /** The usage offers, which an estimated peak counts; every known one by default. */
  offers?: readonly Offer[];
  /** Puts an estimated peak on the plan its window ran on, as a reading is; `k` is on the plan active at `now`. */
  planHistory?: readonly PlanPeriod[];
  /** The span to list; the last 7 local days when absent. */
  range?: Range;
  records: readonly UsageRecord[];
  snapshots: readonly Snapshot[];
  timeZone: string;
}

interface Building {
  capAt?: number;
  capPercent?: number;
  cost: number;
  end: number;
  /** `cost` as the limit counts it (`limitCost` in `offers.ts`). */
  limitDollars: number;
  messages: number;
  peak?: number;
  source: FiveHourWindow['source'];
  start: number;
}

function newWindow(start: number, end: number, source: Building['source']): Building {
  return { cost: 0, end, limitDollars: 0, messages: 0, source, start };
}

/** `SessionsInput` without the time zone: `fiveHourWindows` is not cut to the last 7 local days. */
export type FiveHourWindowsInput = Omit<SessionsInput, 'timeZone'>;

/** An index of the same `records`, when the caller built one: the work is not repeated. */
interface Indexed {
  index?: RecordIndex;
}

/** A message this long after the previous one cannot belong to a window of it: 5 h, plus the margin readings round a window's end by. */
const RESTART_GAP_MS = FIVE_HOURS_MS + RESET_MATCH_MS;

/** The first position of `times` (sorted) at or after `ms`, or after it when `after`. */
function boundOf(times: ArrayLike<number>, ms: number, after = false): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const time = times[mid]!;
    if (after ? time <= ms : time < ms)
      lo = mid + 1;
    else
      hi = mid;
  }
  return lo;
}

/**
 * The time of the last message at or before `from` from which the 5-hour windows can be built without the older
 * messages, or -Infinity (build everything) when there is none. Such a message comes at least 5 h + the reset margin
 * after the previous one, so no estimated window runs into it, and no reading window (`windows`, after the upgrade
 * trim) holds it or ended just before it. A hit at or after it whose reset time is at or before it could belong to a
 * window before it, so one stops the search there too. From it on, an estimated window opens at the first message
 * after the last one ended, reading windows come from readings, and a hit finds the same window as in a full build.
 */
export function restartPoint(times: ArrayLike<number>, from: number, windows: readonly { end: number; start: number }[], hits: readonly ApiEvent[] = []): number {
  if (!(from > -Infinity))
    return -Infinity;
  const hitTimes = hits.map(hit => ({ at: Date.parse(hit.ts), resetsAt: hit.resetsAt ? Date.parse(hit.resetsAt) : Number.NaN }));
  for (let i = boundOf(times, from, true) - 1; i > 0; i--) {
    const at = times[i]!;
    // Written so that a NaN time fails: an invalid timestamp is never a restart.
    if (!(at - times[i - 1]! >= RESTART_GAP_MS))
      continue;
    if (windows.some(w => w.start <= at && w.end > at - RESET_MATCH_MS))
      continue;
    if (hitTimes.some(hit => hit.at >= at && hit.resetsAt <= at))
      continue;
    // A NaN elsewhere can leave the array unsorted: walk from where a search would land.
    if (boundOf(times, at) === i)
      return at;
  }
  return -Infinity;
}

/** The window a hit belongs to: the one ending at its reset time, else the one holding its time. */
function windowOfHit(windows: readonly Building[], hit: ApiEvent): Building | undefined {
  const resetsAt = hit.resetsAt ? Date.parse(hit.resetsAt) : undefined;
  const ms = Date.parse(hit.ts);
  return (resetsAt === undefined ? undefined : windows.find(w => Math.abs(w.end - resetsAt) <= RESET_MATCH_MS))
    ?? windows.find(w => w.start <= ms && ms < w.end);
}

/**
 * Every 5-hour window since the first reading or message, newest first, without their projects.
 * Readings place their windows exactly (`fiveHourResetsAt` − 5 h); messages
 * outside them open estimated windows (the first message after the previous window), cut short where
 * a reading window starts. A window holds the messages from its start up to its end.
 * With `from`, only the windows starting at or after `restartPoint` (at or before `from`) are built and listed,
 * and they are the full build's: a caller that reads the windows from a time asks for it, and skips the older messages.
 */
export function fiveHourSpans({ from = -Infinity, hits = [], index, k, limitThreshold, now, offers, planHistory = [], records, snapshots }: FiveHourWindowsInput & Indexed & { from?: number }): FiveHourSpan[] {
  const { costs, times } = index ?? createRecordIndex(records);
  const anchored = new Map<number, Building>();
  for (const snapshot of snapshots) {
    if (!snapshot.fiveHourResetsAt)
      continue;
    const end = Date.parse(snapshot.fiveHourResetsAt);
    let window = anchored.get(end);
    if (!window) {
      window = newWindow(end - FIVE_HOURS_MS, end, 'reading');
      anchored.set(end, window);
    }
    if (snapshot.fiveHour !== undefined) {
      window.peak = Math.max(window.peak ?? 0, snapshot.fiveHour);
      const readAt = Date.parse(snapshot.ts);
      if (snapshot.fiveHour >= limitThreshold && (window.capAt === undefined || readAt < window.capAt)) {
        window.capAt = readAt;
        window.capPercent = snapshot.fiveHour;
      }
    }
  }
  const trimmed = [...anchored.values()].sort((a, b) => a.start - b.start);
  // An upgrade moves the 5-hour reset, so the new window can start before the old one ends: the old one ends there.
  for (const [i, window] of trimmed.entries()) {
    const following = trimmed[i + 1];
    if (following && following.start < window.end)
      window.end = Math.max(following.start, window.start);
  }

  const restart = restartPoint(times, from, trimmed, hits);
  const readingWindows = restart === -Infinity ? trimmed : trimmed.filter(w => w.start >= restart);
  const windows = [...readingWindows];
  let next = 0;
  let open: Building | undefined;
  for (let i = restart === -Infinity ? 0 : boundOf(times, restart); i < times.length; i++) {
    const ms = times[i]!;
    while (next < readingWindows.length && readingWindows[next]!.end <= ms)
      next++;
    const reading = readingWindows[next];
    let window: Building;
    if (reading && reading.start <= ms) {
      window = reading;
    }
    else if (open && ms < open.end) {
      window = open;
    }
    else {
      open = newWindow(ms, Math.min(ms + FIVE_HOURS_MS, reading?.start ?? Infinity), 'estimated');
      windows.push(open);
      window = open;
    }
    window.cost += costs[i]!;
    window.limitDollars += costs[i]! * limitWeight(ms, offers);
    window.messages++;
  }

  const past = windows.filter(w => w.start <= now).sort((a, b) => b.start - a.start);
  const hitsOf = new Map<Building, string[]>();
  for (const hit of hits) {
    const window = windowOfHit(past, hit);
    if (window)
      hitsOf.set(window, [...hitsOf.get(window) ?? [], hit.ts]);
  }

  // A hit stops the window at 100 %, earlier than a reading at the threshold if it came first.
  for (const [window, times] of hitsOf) {
    const hitAt = Math.min(...times.map(ts => Math.min(Math.max(Date.parse(ts), window.start), window.end)));
    if (window.capAt === undefined || hitAt < window.capAt) {
      window.capAt = hitAt;
      window.capPercent = 100;
    }
  }

  // `k` reads a cost on the current plan; a window that ran on another plan reads its % on that one, up to its limit.
  const kPlan = planAt(planHistory, new Date(now).toISOString());
  const estimate = (w: Building) => {
    const percent = k === undefined ? undefined : convertPercent(k * w.limitDollars, kPlan, planAt(planHistory, new Date(w.end - 1).toISOString()), 'fiveHour');
    return percent === undefined ? undefined : Math.min(100, percent);
  };
  return past
    .map((w): FiveHourSpan => {
      // A rate limit stopping the window is the limit reached, whatever the readings or the estimate said.
      const blocked = hitsOf.has(w);
      const peak = blocked ? 100 : w.source === 'reading' ? w.peak : estimate(w);
      return {
        capped: peak !== undefined && peak >= limitThreshold ? true : undefined,
        cappedAt: w.capAt === undefined ? undefined : new Date(w.capAt).toISOString(),
        capPercent: w.capPercent,
        cost: w.cost,
        end: new Date(w.end).toISOString(),
        inProgress: now < w.end ? true : undefined,
        limitHits: hitsOf.get(w),
        messages: w.messages,
        peak,
        peakEstimated: w.source === 'estimated' && !blocked && peak !== undefined ? true : undefined,
        source: w.source,
        start: new Date(w.start).toISOString(),
      };
    });
}

/** Each window's shifts: the share of its cost saved by moving a family's work to another. Only the plan fit reads them. */
export function withShifts<T extends FiveHourSpan>(spans: readonly T[], index: RecordIndex): (T & { shifts: Shifts })[] {
  return spans.map((span) => {
    const savings: Savings = {};
    for (let i = index.lowerBound(Date.parse(span.start)), end = index.lowerBound(Date.parse(span.end)); i < end; i++)
      addSavings(savings, index, i);
    return { ...span, shifts: shiftsOf(savings, span.cost) };
  });
}

/** The windows with their projects, by cost, highest first. */
export function withProjects(spans: readonly FiveHourSpan[], index: RecordIndex): FiveHourWindow[] {
  const projectOf = sessionProjects(index);
  return spans.map((span) => {
    const projects = new Map<string, { name: string; path: string; cost: number }>();
    for (let i = index.lowerBound(Date.parse(span.start)), end = index.lowerBound(Date.parse(span.end)); i < end; i++) {
      const project = projectOf(index.records[i]!);
      const entry = projects.get(project.path) ?? { ...project, cost: 0 };
      entry.cost += index.costs[i]!;
      projects.set(project.path, entry);
    }
    return {
      capped: span.capped,
      cappedAt: span.cappedAt,
      capPercent: span.capPercent,
      cost: span.cost,
      end: span.end,
      inProgress: span.inProgress,
      limitHits: span.limitHits,
      messages: span.messages,
      peak: span.peak,
      peakEstimated: span.peakEstimated,
      projects: [...projects.values()].sort((a, b) => b.cost - a.cost),
      source: span.source,
      start: span.start,
    };
  });
}

/** Every 5-hour window since the first reading or message, newest first (see `fiveHourSpans`). */
export function fiveHourWindows(input: FiveHourWindowsInput & Indexed): FiveHourWindow[] {
  const index = input.index ?? createRecordIndex(input.records);
  return withProjects(fiveHourSpans({ ...input, index }), index);
}

/**
 * The finished windows that started at or after `from`, the sessions the forecast learns
 * from. Windows without Claude Code messages are claude.ai use that transcripts cannot price.
 */
export function finishedSessions(windows: readonly FiveHourSpan[], from: number): FiveHourSpan[] {
  return windows.filter(w => !w.inProgress && w.messages > 0 && Date.parse(w.start) >= from);
}

/**
 * What each session spent from `elapsedMs` after its start to its end: the cost a window
 * at that point of its run can still expect. A session cut short before that point spent nothing.
 */
export function sessionTailCosts(sessions: readonly FiveHourSpan[], elapsedMs: number, costBetween: (from: number, to: number) => number): number[] {
  return sessions.map(w => costBetween(Date.parse(w.start) + elapsedMs, Date.parse(w.end)));
}

/** The counts and medians of `windows`; the medians leave out the window in progress. */
export function sessionStats(windows: readonly FiveHourSpan[]): SessionStats {
  const done = windows.filter(w => !w.inProgress);
  return {
    blocked: windows.filter(w => w.limitHits).length,
    capped: windows.filter(w => w.capped).length,
    count: windows.length,
    medianCost: median(done.filter(w => w.messages > 0).map(w => w.cost)),
    medianPeak: median(done.filter(w => w.source === 'reading' && w.peak !== undefined).map(w => w.peak!)),
  };
}

/** The 5-hour windows of a range, or of the last 7 local days. */
export function buildSessions(args: SessionsInput & Indexed & { spans?: readonly FiveHourSpan[] }): Sessions {
  const { index = createRecordIndex(args.records), range, spans, timeZone, ...input } = args;
  // Step through calendar days at UTC noon so DST never skips or repeats a day.
  const today = Date.parse(`${dayKey(input.now, timeZone)}T12:00:00Z`);
  const last = range ? Date.parse(`${dayKey(Math.min(range.to - 1, input.now), timeZone)}T12:00:00Z`) : today;
  const first = range ? Date.parse(`${dayKey(range.from, timeZone)}T12:00:00Z`) : today - (SESSION_DAYS - 1) * DAY_MS;
  const dayCount = Math.max(0, Math.round((last - first) / DAY_MS) + 1);
  const days = Array.from({ length: dayCount }, (_, i) => new Date(last - i * DAY_MS).toISOString().slice(0, 10));
  const from = range ? range.from : startOfDay(days.at(-1)!, timeZone);
  // Drop windows that are noise: no transcript message fell inside and the reading
  // shows little or no usage. A bigger reading without messages is claude.ai use.
  const shown = withProjects((spans ?? fiveHourSpans({ ...input, index }))
    .filter(w => Date.parse(w.end) > from && (!range || Date.parse(w.start) < range.to))
    .filter(w => w.messages > 0 || (w.peak ?? 0) >= MIN_UNTRACKED_PEAK), index);

  const tomorrow = new Date(today + DAY_MS).toISOString().slice(0, 10);
  const runsIntoTomorrow = last === today && shown.some(w => w.inProgress && Date.parse(w.end) > startOfDay(tomorrow, timeZone));
  return {
    days: runsIntoTomorrow ? [tomorrow, ...days] : days,
    windows: shown,
  };
}
