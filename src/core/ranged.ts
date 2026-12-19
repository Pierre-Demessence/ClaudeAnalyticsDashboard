import type { Activity } from './activity.ts';
import type { UsageRow } from './aggregate.ts';
import type { Breakdown } from './breakdown.ts';
import type { PlanCost } from './planCost.ts';
import type { PlanFitInput } from './planFit.ts';
import type { Range } from './range.ts';
import type { Sessions } from './sessions.ts';
import type { SummaryInput } from './summary.ts';
import type { WeekHistory } from './weekHistory.ts';

import { buildActivity } from './activity.ts';
import { aggregateIndexed, dayKey } from './aggregate.ts';
import { buildBreakdown } from './breakdown.ts';
import { FIVE_HOURS_MS } from './calibration.ts';
import { planCost } from './planCost.ts';
import { buildPlanFitInput } from './planFit.ts';
import { DAILY_RANGE_MAX_DAYS, rangeDays } from './range.ts';
import { buildSessions, withShifts } from './sessions.ts';
import { prepareSummary } from './summary.ts';
import { buildWeekHistory } from './weekHistory.ts';
import { weekBucketer, weekValidUntil } from './weekWindows.ts';

/** The views of the history tabs over one range. */
export interface RangedSummary {
  /** Heatmap, cache and message costs over the range; upgrades within it. */
  activity: Activity;
  breakdown: Breakdown;
  /** What the plan cost for the days of the range, against its API value. */
  planCost: PlanCost;
  /** The weeks of the range and their 5-hour sessions, for the plan comparison. */
  planFit: PlanFitInput;
  range: Range;
  sessions: Sessions;
  /** Usage per bucket and model; `day` is absent when the range is too long for a bar per day. */
  usage: { day?: UsageRow[]; week: UsageRow[] };
  weekHistory: WeekHistory;
}

/** What the history tabs show for a range. */
export function buildRanged(input: SummaryInput, range: Range): RangedSummary {
  const { now, records, timeZone } = input;
  const { calibration, costBetween, current, first, fiveHourCalibration, index, limitThreshold, plan, recordWeekStarts, resets, sessionHits, sessionWindowsFrom, snapshots, subscriptionStart, weekHits, weekLimitThreshold, weeks, weekStartOf } = prepareSummary(input);
  // The range's sessions need the oldest windows of the three readers (a window ends after the range starts: it starts within 5 h of it), asked first so the weeks and the plan fit reuse the build.
  const sessionWindows = sessionWindowsFrom(range.from - FIVE_HOURS_MS);

  const usage = {
    day: rangeDays(range) <= DAILY_RANGE_MAX_DAYS ? aggregateIndexed(index, range.from, range.to, ms => dayKey(ms, timeZone)) : undefined,
    week: aggregateIndexed(index, range.from, range.to, weekBucketer(resets, timeZone), ms => weekValidUntil(ms, resets)),
  };

  const breakdown = buildBreakdown(records, input.titles ?? {}, range.from, range.to, index);
  const weekHistory = buildWeekHistory({
    calibrationK: calibration?.k,
    current,
    hits: weekHits,
    index,
    now,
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
    breakdown,
    planCost: planCost({ apiCost: breakdown.total.cost, firstMessage: records.length > 0 ? first : undefined, now, planHistory: input.planHistory, range, subscriptionStart, timeZone }),
    planFit: buildPlanFitInput({ calibrationK: calibration?.k, costBetween, plan, planHistory: input.planHistory, sessionWindows: withShifts(sessionWindows.filter(w => Date.parse(w.end) >= oldestWeek), index), subscriptionStart, weekHistory }),
    range,
    sessions: buildSessions({ hits: sessionHits, index, k: fiveHourCalibration?.k, limitThreshold, now, planHistory: input.planHistory, range, records, snapshots, spans: sessionWindows, timeZone }),
    usage,
    weekHistory,
    activity: buildActivity({
      cache: range,
      chartFrom: dayKey(range.from, timeZone),
      chartTo: dayKey(range.to - 1, timeZone),
      events: input.events,
      heatmap: range,
      index,
      messages: range,
      now,
      records,
      timeZone,
      weekStartOf,
    }),
  };
}
