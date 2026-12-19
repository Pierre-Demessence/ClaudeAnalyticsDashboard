import type { CurrentWeek, FiveHourSession } from '@/core/summary';
import type { Verdict } from '@/dashboard/verdict';

import { FIVE_HOURS_MS, STALE_WARNING_MS } from '@/core/calibration';
import { formatLimitPercent, formatPercent } from '@/dashboard/format';
import { limitVerdict, statusFoot } from '@/dashboard/verdict';

/**
 * The limits at a glance: the weekly and 5-hour use, as the status bar (desktop) and Summary's
 * Limits card (phone) show them. Both lay out what `LimitStatus.tsx` renders from these; what
 * they say and when they say it is decided here, so the two cannot drift.
 */

export const NO_READING = 'No reading yet';

export interface WeeklyStatus {
  /** Read as "≈": an estimate, not a reading. */
  approximate: boolean;
  /** When the cap is expected ("Tue 8 Dec, 03:49"), for a chip that has room for it; absent unless a cap is expected. */
  capFoot?: string;
  /** Projected % at the reset; absent before a projection exists. */
  projected?: number;
  readAt: string;
  stale: boolean;
  /** The % in use, as the meter and the number show it. */
  used: number;
  verdict: Verdict;
}

/** The weekly part's state; undefined while the week has no reading or estimate to show. */
export function weeklyStatus(current: CurrentWeek | undefined, now: number): WeeklyStatus | undefined {
  if (!current || (current.withoutReading && current.estimatedNow === undefined))
    return undefined;
  const used = current.estimatedNow ?? current.weekly;
  const stale = !current.withoutReading && now - Date.parse(current.readAt) > STALE_WARNING_MS;
  const { forecast } = current;
  const verdict = limitVerdict({ forecast, used });
  return {
    approximate: current.estimatedNow !== undefined || stale,
    capFoot: verdict.kind === 'cap' ? statusFoot({ forecast, now, used })?.replace(/^around /, '') : undefined,
    projected: forecast?.median,
    readAt: current.readAt,
    stale,
    used,
    verdict,
  };
}

export interface SessionStatus {
  approximate: boolean;
  /** When the window resets (ms): a manual reading has no reset time and counts for 5 hours from when it was taken. */
  resetsAt: number;
  used: number;
}

export function sessionStatus(fiveHour: FiveHourSession): SessionStatus {
  return {
    approximate: fiveHour.estimatedNow !== undefined,
    resetsAt: fiveHour.resetsAt ? Date.parse(fiveHour.resetsAt) : Date.parse(fiveHour.readAt) + FIVE_HOURS_MS,
    used: fiveHour.estimatedNow ?? fiveHour.percent,
  };
}

/** The number as printed: "≈ 52%". */
export const statusNumber = (used: number, approximate: boolean) => `${approximate ? '≈ ' : ''}${formatLimitPercent(used)}`;

export function weeklyMeterLabel({ projected, used }: WeeklyStatus) {
  return `Weekly limit ${formatLimitPercent(used)} used${projected === undefined ? '' : `, projected ${formatPercent(projected)}`}`;
}

export const sessionMeterLabel = ({ used }: SessionStatus) => `5-hour session ${formatLimitPercent(used)} used`;
