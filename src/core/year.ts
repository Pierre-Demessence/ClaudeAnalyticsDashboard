/** The year in review: the span of a local year, the year it opens on and the kind of user the year makes. */
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { UsageAnswers } from './usageQueries.ts';
import type { QueryContext, UsageQueryRow } from './usageQuery.ts';

import { dayKey, startOfDay } from './aggregate.ts';
import { HOUR_MS } from './calibration.ts';
import { familyOf } from './family.ts';
import { addDays } from './range.ts';
import { runQuery } from './usageQuery.ts';

export type UserKind = 'early-bird' | 'explorer' | 'marathoner' | 'night-owl' | 'one-model' | 'weekender';

/** What the year in review says besides its usage queries. */
export interface YearSummary {
  /** Absent when no rule of `userKind` holds. */
  kind?: UserKind;
  /** The most active time of one conversation within the year, ms. */
  longestConversationMs: number;
}

/** What the kind of user is read from: the year's `hours` and model rows, and two figures of its conversations and projects. */
export interface KindFigures {
  hours: readonly UsageQueryRow[];
  longestConversationMs: number;
  models: readonly UsageQueryRow[];
  projects: number;
}

/** The shares of the year's tokens, in percent, and the figures from which a kind is named. */
const NIGHT_PERCENT = 25;
const EARLY_PERCENT = 25;
const WEEKEND_PERCENT = 40;
const ONE_MODEL_PERCENT = 80;
const MARATHON_MS = 8 * HOUR_MS;
const EXPLORER_PROJECTS = 20;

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

/** The kind of user the year makes: the first of these rules that holds. */
export function userKind({ hours, longestConversationMs, models, projects }: KindFigures): UserKind | undefined {
  let total = 0;
  let night = 0;
  let early = 0;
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

  const holds = (part: number, percent: number) => part * 100 >= total * percent;
  if (holds(night, NIGHT_PERCENT))
    return 'night-owl';
  if (holds(early, EARLY_PERCENT))
    return 'early-bird';
  if (holds(weekend, WEEKEND_PERCENT))
    return 'weekender';
  if (longestConversationMs >= MARATHON_MS)
    return 'marathoner';
  if (projects >= EXPLORER_PROJECTS)
    return 'explorer';
  return [...families.values()].some(tokens => holds(tokens, ONE_MODEL_PERCENT)) ? 'one-model' : undefined;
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
  const kind = userKind({ hours: usage.hours ?? [], longestConversationMs, models: usage.yearByDay ?? [], projects: usage.projectList?.length ?? 0 });
  return { ...kind && { kind }, longestConversationMs };
}
