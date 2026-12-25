import type { Activity } from './activity.ts';
import type { BlockedDay } from './blockedDays.ts';
import type { Breakdown } from './breakdown.ts';
import type { Insights } from './insights.ts';
import type { ModelUse } from './modelUse.ts';
import type { PlanCost } from './planCost.ts';
import type { PlanFitInput } from './planFit.ts';
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { Sessions } from './sessions.ts';
import type { SummaryInput } from './summary.ts';
import type { ToolUse } from './toolUse.ts';
import type { NamedQueryOptions, UsageAnswers } from './usageQueries.ts';
import type { UsageFilter } from './usageQuery.ts';
import type { WeekHistory } from './weekHistory.ts';
import type { YearSummary } from './year.ts';

import { buildActivity } from './activity.ts';
import { dayKey } from './aggregate.ts';
import { buildBreakdown } from './breakdown.ts';
import { FIVE_HOURS_MS } from './calibration.ts';
import { conversationTable, usualFigures } from './conversations.ts';
import { buildInsights } from './insights.ts';
import { buildModelUse } from './modelUse.ts';
import { planCost } from './planCost.ts';
import { buildPlanFitInput } from './planFit.ts';
import { buildSessions, withShifts } from './sessions.ts';
import { prepareSummary } from './summary.ts';
import { buildToolUse } from './toolUse.ts';
import { runNamedQueries } from './usageQueries.ts';
import { projectKey } from './usageQuery.ts';
import { buildWeekHistory } from './weekHistory.ts';
import { buildYear } from './year.ts';

/** The project a project page is about. */
export interface ProjectPage {
  name: string;
  path: string;
  /** Share of the input read from the cache over every stored call, what the project's is read beside. */
  usualCacheHit?: number;
}

/** The views of the history tabs over one range. */
export interface RangedSummary {
  /** The Claude Code upgrades within the range. */
  activity: Activity;
  /** Every stored day without a call that the weekly limit took; absent unless a view with a streak is asked. */
  blockedDays?: BlockedDay[];
  breakdown: Breakdown;
  /** What Insights works out from single calls and whole conversations; absent unless its view is asked. */
  insights?: Insights;
  /** What Models says each model was used for; absent unless its view is asked. */
  models?: ModelUse;
  /** What the plan cost for the days of the range, against its API value. */
  planCost: PlanCost;
  /** The weeks of the range and their 5-hour sessions, for the plan comparison. */
  planFit: PlanFitInput;
  /** The period asked for the range's changes to compare with. */
  previous?: Range;
  /** The project of the page asked; absent without one, and when no stored call is of a project with its key. */
  project?: ProjectPage;
  range: Range;
  sessions: Sessions;
  /** What Tools counts per tool, per command kind and per prompt; absent unless its view is asked. */
  tools?: ToolUse;
  /** The answer of each named usage query of the view asked that applies to the range (`usageQueries.ts`). */
  usage: UsageAnswers;
  weekHistory: WeekHistory;
  /** What the year in review says besides `usage`; absent unless its view is asked. */
  year?: YearSummary;
}

/** Found among every stored project: a page keeps its project's name over a range without a call of it. */
function projectPage(index: RecordIndex, key: string): ProjectPage | undefined {
  for (const { name, path } of conversationTable(index).projects.values()) {
    if (projectKey(path) === key)
      return { name, path, usualCacheHit: usualFigures(index).cacheHit };
  }
  return undefined;
}

/**
 * What the history tabs show for a range. `asked` picks whose usage queries are answered, the period they compare
 * with and the project of a project page; the `insights`, `models`, `tools` and `year` views add a section of their own.
 * `filter` narrows `usage`, `insights`, `models` and `tools` only, and that page `usage` only: every other section counts
 * all calls.
 */
export function buildRanged(input: SummaryInput, range: Range, filter?: UsageFilter, asked?: Pick<NamedQueryOptions, 'page' | 'previous' | 'view'>): RangedSummary {
  const { now, records, timeZone } = input;
  const { blockedDays, calibration, costBetween, current, first, fiveHourCalibration, index, limitThreshold, plan, recordWeekStarts, resets, sessionHits, sessionWindowsFrom, snapshots, subscriptionStart, weekHits, weekLimitThreshold, weeks, weekStartOf } = prepareSummary(input);
  // The range's sessions need the oldest windows of the three readers (a window ends after the range starts: it starts within 5 h of it), asked first so the weeks and the plan fit reuse the build.
  const sessionWindows = sessionWindowsFrom(range.from - FIVE_HOURS_MS);

  const ctx = { resets, timeZone, titles: input.titles ?? {} };
  const usage = runNamedQueries(index, range, ctx, filter, asked);
  const insights = asked?.view === 'insights' ? buildInsights(index, range, input.events ?? [], ctx, { filter, previous: asked.previous }) : undefined;
  const models = asked?.view === 'models' ? buildModelUse(index, range, timeZone, filter) : undefined;
  const tools = asked?.view === 'tools' ? buildToolUse(index, range, { filter, previous: asked.previous }) : undefined;

  const breakdown = buildBreakdown(records, range.from, range.to, index);
  const weekHistory = buildWeekHistory({
    calibrationK: calibration?.k,
    current,
    hits: weekHits,
    index,
    now,
    offers: input.offers,
    plan,
    planHistory: input.planHistory,
    range,
    records,
    recordWeekStarts,
    sessionWindowsFrom,
    shares: weeks,
    snapshots,
    subscriptionStart,
    weekLimitThreshold,
    weekStartOf,
  });
  // The plan fit reads the windows of the weeks listed, and only their shifts.
  let oldestWeek = Infinity;
  for (const week of weekHistory.weeks)
    oldestWeek = Math.min(oldestWeek, Date.parse(week.start));

  return {
    activity: buildActivity({ chartFrom: dayKey(range.from, timeZone), chartTo: dayKey(range.to - 1, timeZone), index, records, timeZone }),
    blockedDays: asked?.view === 'activity' || asked?.view === 'share' || asked?.view === 'year' ? blockedDays() : undefined,
    breakdown,
    insights,
    models,
    planCost: planCost({ apiCost: breakdown.total.cost, firstMessage: records.length > 0 ? first : undefined, now, planHistory: input.planHistory, range, subscriptionStart, timeZone }),
    planFit: buildPlanFitInput({ calibrationK: calibration?.k, costBetween, offers: input.offers, plan, planHistory: input.planHistory, sessionWindows: withShifts(sessionWindows.filter(w => Date.parse(w.end) >= oldestWeek), index), subscriptionStart, weekHistory }),
    previous: asked?.previous,
    project: asked?.page === undefined ? undefined : projectPage(index, asked.page),
    range,
    sessions: buildSessions({ hits: sessionHits, index, k: fiveHourCalibration?.k, limitThreshold, now, planHistory: input.planHistory, range, records, snapshots, spans: sessionWindows, timeZone }),
    tools,
    usage,
    weekHistory,
    year: asked?.view === 'year' ? buildYear(index, range, usage, ctx) : undefined,
  };
}
