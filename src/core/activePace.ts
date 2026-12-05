import type { FamilyPace } from './activeTime.ts';
import type { Family } from './family.ts';
import type { UsageRecord } from './types.ts';

import { activeByFamily } from './activeTime.ts';
import { HOUR_MS } from './calibration.ts';

/**
 * $ per hour of active use for records with `from <= ts < to`, all models
 * together (see `activeByFamily` for how active time is measured, which the caller can pass
 * as `byFamily` when it has it).
 */
export function activeHourlyPace(records: readonly UsageRecord[], from: number, to: number, byFamily = activeByFamily(records, from, to)): number | undefined {
  let cost = 0;
  let activeMs = 0;
  for (const activity of byFamily.values()) {
    cost += activity.cost;
    activeMs += activity.activeMs;
  }
  // Unpriced models cost $0: no pace rather than an endless time left.
  return activeMs > 0 && cost > 0 ? cost / (activeMs / HOUR_MS) : undefined;
}

export interface FamilyActiveLeft {
  family: Family;
  /** `ms` reached the time to the reset: at this family's pace the limit is not hit before it. */
  lasts?: true;
  /** From an estimated pace: the family has too little active time of its own. */
  lowConfidence?: true;
  /** Active time (ms) left if only this family is used. */
  ms: number;
}

/** Active time left before the limit if only each family were used, at its own pace; never past the reset. */
export function activeLeftByFamily({ k, paces, until, used }: { k?: number; paces: readonly FamilyPace[]; until?: number; used: number }): FamilyActiveLeft[] {
  return paces.flatMap(({ family, lowConfidence, pace }) => {
    const ms = activeTimeLeft({ k, pace, until, used });
    if (ms === undefined)
      return [];
    // The time left is cut at the reset, so reaching it means the limit holds that long.
    const lasts = until !== undefined && until > 0 && ms >= until;
    return [{ family, ...lasts && { lasts: true as const }, ...lowConfidence && { lowConfidence }, ms }];
  });
}

/**
 * Active time (ms) until `used` reaches 100 % at `pace` $/hour, with `k` % per dollar, and never more
 * than `until`, the time to the reset: the use after it counts toward the next window.
 */
export function activeTimeLeft({ k, pace, until = Infinity, used }: { k?: number; pace?: number; until?: number; used: number }): number | undefined {
  if (!k || !pace || k < 0 || pace < 0 || used >= 100)
    return undefined;
  return Math.min((100 - used) / k / pace * HOUR_MS, Math.max(0, until));
}
