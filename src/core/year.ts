/** The year in review: the span of a local year, the year it opens on and the kinds of user the year makes. */
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { UsageAnswers } from './usageQueries.ts';
import type { QueryContext, UsageQueryRow } from './usageQuery.ts';

import { dayKey, startOfDay } from './aggregate.ts';
import { HOUR_MS } from './calibration.ts';
import { familyOf } from './family.ts';
import { addDays } from './range.ts';
import { median } from './stats.ts';
import { runQuery } from './usageQuery.ts';

export type UserKind = 'all-rounder' | 'conductor' | 'deep-thinker' | 'early-bird' | 'explorer' | 'homebody' | 'juggler' | 'marathoner' | 'night-owl' | 'nine-to-fiver' | 'one-model' | 'weekender';

/** A kind the year makes, with the figure that earns it: a percentage, a count or hours. */
export interface FoundKind {
  id: UserKind;
  /** Short of its start: one of the kinds an All-rounder is nearest to. */
  almost?: true;
  value: number;
}

/** What the year in review says besides its usage queries. */
export interface YearSummary {
  /** The main kind first; empty without a token. */
  kinds: FoundKind[];
  /** The most active time of one conversation within the year, ms. */
  longestConversationMs: number;
}

/** What the kinds are read from: the year's `hours`, model and project rows, its totals, and two figures of its conversations. */
export interface KindFigures {
  /** The median conversations of an active day, scripted ones aside. */
  conversationsPerDay: number;
  hours: readonly UsageQueryRow[];
  longestConversationMs: number;
  models: readonly UsageQueryRow[];
  projects: readonly UsageQueryRow[];
  /** The row of `yearTotals`: the tokens of subagents and the output spent thinking. */
  totals?: UsageQueryRow;
}

/**
 * Each kind with its figure's start, from which it holds, and its end, where the habit is about as strong as it gets,
 * in the order that settles a tie. Homebody and One-model fan end above 100: a single project or model reaches 100 %
 * without a habit, and would otherwise always get those two.
 */
export const KIND_SCALES = [
  { id: 'night-owl', end: 50, start: 25 },
  { id: 'early-bird', end: 50, start: 25 },
  { id: 'nine-to-fiver', end: 85, start: 45 },
  { id: 'weekender', end: 80, start: 40 },
  { id: 'homebody', end: 130, start: 60 },
  { id: 'explorer', end: 30, start: 10 },
  { id: 'juggler', end: 40, start: 10 },
  { id: 'marathoner', end: 24, start: 8 },
  { id: 'conductor', end: 90, start: 40 },
  { id: 'deep-thinker', end: 80, start: 50 },
  { id: 'one-model', end: 130, start: 80 },
] as const satisfies readonly { id: UserKind; end: number; start: number }[];

/** How far to its start a figure makes an All-rounder "Almost" a kind. */
const ALMOST_SHARE = 0.75;
/** The kinds shown, the main one included. */
const KINDS_SHOWN = 3;

/** The span of a local year, up to the end of today for the current one. */
export function yearRange(year: number, { now, timeZone }: { now: number; timeZone: string }): Range {
  const from = startOfDay(`${year}-01-01`, timeZone);
  const end = startOfDay(`${year + 1}-01-01`, timeZone);
  const tomorrow = startOfDay(addDays(dayKey(now, timeZone), 1), timeZone);
  return { from, to: tomorrow > from && tomorrow < end ? tomorrow : end };
}

/** The years holding a call, oldest first; `days` are the local days with one, oldest first. */
export function callYears(days: readonly string[]): number[] {
  return [...new Set(days.map(day => Number(day.slice(0, 4))))];
}

/**
 * The year the review opens on: the current one, or in January the previous one when that has a call; the latest with
 * a call when the one it would open on has none. Undefined without any call.
 */
export function openingYear(days: readonly string[], { now, timeZone }: { now: number; timeZone: string }): number | undefined {
  const years = callYears(days);
  const today = dayKey(now, timeZone);
  const current = Number(today.slice(0, 4));
  const wanted = today.slice(5, 7) === '01' && years.includes(current - 1) ? current - 1 : current;
  return years.includes(wanted) ? wanted : years.at(-1);
}

const tokensOf = ({ cacheRead = 0, cacheWrite = 0, input = 0, output = 0 }: UsageQueryRow) => cacheRead + cacheWrite + input + output;

/** The figure of each kind, or undefined without a token. */
function kindValues({ conversationsPerDay, hours, longestConversationMs, models, projects, totals }: KindFigures): Record<typeof KIND_SCALES[number]['id'], number> | undefined {
  let total = 0;
  let night = 0;
  let early = 0;
  let office = 0;
  let weekend = 0;
  for (const row of hours) {
    const [weekday, hour] = row.bucket!.split('-').map(Number) as [number, number];
    const tokens = tokensOf(row);
    total += tokens;
    if (hour < 5)
      night += tokens;
    else if (hour < 9)
      early += tokens;
    // Weekdays count from Monday.
    if (weekday >= 5)
      weekend += tokens;
    else if (hour >= 9 && hour < 18)
      office += tokens;
  }
  if (total === 0)
    return undefined;

  const families = new Map<string, number>();
  for (const row of models) {
    const family = familyOf(row.key ?? '');
    // `other` gathers unknown models: it is no one family.
    if (family !== 'other')
      families.set(family, (families.get(family) ?? 0) + tokensOf(row));
  }
  const sizes = projects.map(tokensOf);
  // Multiplied first, so that a part of exactly a start gives that start.
  const percent = (part: number, whole = total) => (whole > 0 ? part * 100 / whole : 0);

  return {
    'conductor': percent(totals?.subagentTokens ?? 0),
    'deep-thinker': percent(totals?.thinking ?? 0, totals?.output ?? 0),
    'early-bird': percent(early),
    'explorer': sizes.filter(size => size * 100 > total).length,
    'homebody': percent(Math.max(0, ...sizes)),
    'juggler': conversationsPerDay,
    'marathoner': longestConversationMs / HOUR_MS,
    'night-owl': percent(night),
    'nine-to-fiver': percent(office),
    'one-model': percent(Math.max(0, ...families.values())),
    'weekender': percent(weekend),
  };
}

/**
 * The kinds of user the year makes, the main one first: up to three that hold, strongest first. When none does, an
 * All-rounder, then up to two kinds it is nearest to.
 */
export function userKinds(figures: KindFigures): FoundKind[] {
  const values = kindValues(figures);
  if (!values)
    return [];
  const scaled = KIND_SCALES.map(({ id, end, start }) => ({ id, end, start, value: values[id] }));
  const strength = ({ end, start, value }: typeof scaled[number]) => (value - start) / (end - start);
  // Sorting is stable: a tie keeps the order of the scales.
  const held = scaled.filter(kind => kind.value >= kind.start).sort((a, b) => strength(b) - strength(a));
  if (held.length > 0)
    return held.slice(0, KINDS_SHOWN).map(({ id, value }) => ({ id, value }));
  const near = scaled.filter(kind => kind.value >= kind.start * ALMOST_SHARE).sort((a, b) => b.value / b.start - a.value / a.start);
  return [{ id: 'all-rounder', value: 0 }, ...near.slice(0, KINDS_SHOWN - 1).map(({ id, value }) => ({ id, almost: true as const, value }))];
}

/**
 * The median conversations of a local day with one, over `range`. Scripts make conversations by the thousand: those of
 * an SDK entrypoint are left aside, and a call without an entrypoint counts.
 */
function conversationsPerDay(index: RecordIndex, range: Range, timeZone: string): number {
  const days = new Map<string, Set<string>>();
  for (let i = index.lowerBound(range.from), end = index.lowerBound(range.to); i < end; i++) {
    const { entrypoint, sessionId } = index.records[i]!;
    if (!sessionId || entrypoint?.startsWith('sdk'))
      continue;
    const day = dayKey(index.times[i]!, timeZone);
    let sessions = days.get(day);
    if (!sessions) {
      sessions = new Set();
      days.set(day, sessions);
    }
    sessions.add(sessionId);
  }
  return median([...days.values()].map(sessions => sessions.size)) ?? 0;
}

/** The year's section of `/api/range`, from the answers of `view=year` over `range`. */
export function buildYear(index: RecordIndex, range: Range, usage: UsageAnswers, ctx: QueryContext): YearSummary {
  // Only the longest is kept: the conversations themselves would answer thousands of rows with their titles.
  let longestConversationMs = 0;
  for (const row of runQuery(index, range, { by: 'conversation', measures: ['activeMs'] }, undefined, ctx)) {
    // A call without a session id belongs to no conversation.
    if (row.key)
      longestConversationMs = Math.max(longestConversationMs, row.activeMs!);
  }
  const kinds = userKinds({
    conversationsPerDay: conversationsPerDay(index, range, ctx.timeZone),
    hours: usage.hours ?? [],
    longestConversationMs,
    models: usage.yearByDay ?? [],
    projects: usage.projectList ?? [],
    totals: usage.yearTotals?.[0],
  });
  return { kinds, longestConversationMs };
}
