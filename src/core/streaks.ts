/** Days in a row with a call: Activity's streaks, and those of the year in review and the achievements. */
import type { BlockedDay } from './blockedDays.ts';

import { dayKey } from './aggregate.ts';
import { addDays } from './range.ts';

/** Days in a row with a call, or that the weekly limit took after one. */
export interface Streak {
  days: number;
  from: string;
  to: string;
}

export interface Streaks {
  /** The streak that reaches today, or yesterday while today has no call. */
  current?: Streak;
  /** The longest of all the stored days, the latest of equals. */
  longest?: Streak;
}

/** Every run of the stored days with a call, given oldest first. A blocked day carries a run on and counts in it, but starts none. */
export function streakRuns(days: readonly string[], blocked: readonly BlockedDay[]): Streak[] {
  const blockedDays = new Set(blocked.map(({ day }) => day));
  const runs: Streak[] = [];
  let run: Streak | undefined;
  for (const day of days) {
    if (run && addDays(run.to, 1) === day) {
      run.days++;
      run.to = day;
    }
    else {
      run = { days: 1, from: day, to: day };
      runs.push(run);
    }
    for (let next = addDays(run.to, 1); blockedDays.has(next); next = addDays(next, 1)) {
      run.days++;
      run.to = next;
    }
  }
  return runs;
}

/** The current and the longest streak of the stored days with a call, given oldest first. */
export function streaks(days: readonly string[], blocked: readonly BlockedDay[], { now, timeZone }: { now: number; timeZone: string }): Streaks {
  const runs = streakRuns(days, blocked);
  let longest: Streak | undefined;
  for (const run of runs) {
    if (!longest || run.days >= longest.days)
      longest = run;
  }
  const last = runs.at(-1);
  const yesterday = addDays(dayKey(now, timeZone), -1);
  return { current: last && last.to >= yesterday ? last : undefined, longest };
}
