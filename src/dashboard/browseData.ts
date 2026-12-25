import type { Achievements } from '@/core/achievements';
import type { Summary } from '@/dashboard/api';
import type { TabId } from '@/dashboard/tabs';
import type { VerdictKind } from '@/dashboard/verdict';

import { bestPlan, evaluatePlans } from '@/core/planFit';
import { PLAN_LABELS } from '@/core/plans';
import { streaks } from '@/core/streaks';
import { openingYear } from '@/core/year';
import { highestTier } from '@/dashboard/achievementsData';
import { formatInteger, formatPercent, formatReadingPercent, formatTokenCount } from '@/dashboard/format';
import { plural } from '@/dashboard/insightsData';
import { sessionStatus, statusNumber, weeklyStatus } from '@/dashboard/limitStatusData';
import { canCompare, FIT_LABEL } from '@/dashboard/plansData';
import { lacksPrompts, modelRanking } from '@/dashboard/tokensData';
import { failedShare, formatFailureShare } from '@/dashboard/toolsData';
import { tokensOf } from '@/dashboard/usageData';
import { statusLabel } from '@/dashboard/verdict';

/** What a Browse row says at its right end. `kind` colors it as the status bar's chip is colored. */
export interface BrowseValue {
  kind?: Exclude<VerdictKind, 'info'>;
  text: string;
}

/** The views' values, as the views and the status bar say them; a view without a value is absent. */
export function browseValues(summary: Summary, now: number, achievements?: Achievements): Partial<Record<TabId, BrowseValue>> {
  const values: Partial<Record<TabId, BrowseValue>> = {};

  const weekly = weeklyStatus(summary.current, now);
  if (weekly) {
    // The chip's word only where the status bar draws a chip, that is, once a projection exists. 'Not enough history' is too
    // long for a phone row, so `info` shows the number alone.
    const kind = weekly.projected === undefined || weekly.verdict.kind === 'info' ? undefined : weekly.verdict.kind;
    const number = statusNumber(weekly.used, weekly.approximate);
    values.overview = kind
      ? { kind, text: `${number} · ${statusLabel(kind, weekly.used).toLowerCase()}` }
      : { text: number };
  }

  // `hit` is set from the week's own plan limit and `weekLimitThreshold`, as the Weeks tab counts it.
  const { weeks } = summary.weekHistory;
  if (weeks.length > 0)
    values.weeks = { text: `${weeks.filter(week => week.hit).length} of ${weeks.length} capped` };

  if (summary.fiveHourSession) {
    const session = sessionStatus(summary.fiveHourSession);
    values.sessions = { text: `${statusNumber(session.used, session.approximate)} now` };
  }

  // The plan the Plans tab names best as it opens, with nothing moved by its what-if.
  if (canCompare(summary.planFit)) {
    const best = bestPlan(evaluatePlans(summary.planFit));
    values.plans = { text: `${PLAN_LABELS[best.plan]} ${FIT_LABEL[best.verdict].toLowerCase()}` };
  }

  if (summary.calibration)
    values.calibration = { text: `Fit ±${formatReadingPercent(summary.calibration.rmse)}` };

  // All six over every call, as Tokens, Projects, Models, Tools and Insights on "Last 4 weeks" and Activity read them
  // without a filter.
  if (summary.usage.projects)
    values.projects = { text: formatInteger(summary.usage.projects) };
  // The family with the most tokens, and its share.
  const [family] = modelRanking(summary.usage.models);
  if (family)
    values.models = { text: `${family.series.label} ${formatPercent(family.share)}` };
  const [fourWeeks] = summary.usage.fourWeeks;
  if (fourWeeks) {
    values.tokens = { text: `${formatTokenCount(tokensOf(fourWeeks))} in 4 weeks` };
    // As the Failed tile of Tools: no share once too many calls were read without the quality fields.
    const share = lacksPrompts(fourWeeks) ? undefined : failedShare(fourWeeks);
    if (share !== undefined)
      values.tools = { text: `${formatFailureShare(share)} failed` };
  }
  const { current } = streaks(summary.usage.days, summary.blockedDays, { now, timeZone: summary.timeZone });
  if (current)
    values.activity = { text: `${current.days}-day streak` };
  const { tips } = summary.usage;
  if (tips > 0)
    values.insights = { text: plural(tips, 'tip') };
  const year = openingYear(summary.usage.days, { now, timeZone: summary.timeZone });
  if (year !== undefined)
    values.year = { text: String(year) };
  // Its own answer, which may come after the summary.
  const tier = achievements && highestTier(achievements);
  if (tier)
    values.achievements = { text: tier };

  return values;
}
