import type { FamilyPace } from './activeTime.ts';
import type { Family } from './family.ts';
import type { Offer } from './offers.ts';
import type { ModelCap, UsageRecord } from './types.ts';

import { activeByFamily } from './activeTime.ts';
import { HOUR_MS } from './calibration.ts';
import { clockMs } from './offers.ts';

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
  /** `ms` ends at the family's own weekly cap, which runs out before the shared limit. */
  cap?: true;
  /** `ms` reached the time to the reset: at this family's pace the limit is not hit before it. */
  lasts?: true;
  /** From an estimated pace: the family has too little active time of its own. */
  lowConfidence?: true;
  /** Active time (ms) left if only this family is used. */
  ms: number;
}

/** Where the time left starts, to count the usage offers it runs through: `now` in ms. Without it, none counts. */
interface OfferClock {
  now?: number;
  /** Every known one by default. */
  offers?: readonly Offer[];
}

/** Active time at the normal rate as the time it lasts from `now`, used without a pause: longer while an offer runs. */
const onClock = (ms: number, { now, offers }: OfferClock) => (now === undefined ? ms : clockMs(now, ms, offers));

/**
 * Active time left before the limit if only each family were used, at its own pace; never past the reset.
 * A family with a weekly cap of its own (`caps`, matched by display name) stops at the sooner of the limit and that cap.
 */
export function activeLeftByFamily({ caps, k, now, offers, paces, until, used }: OfferClock & { caps?: readonly ModelCap[]; k?: number; paces: readonly FamilyPace[]; until?: number; used: number }): FamilyActiveLeft[] {
  return paces.flatMap(({ family, lowConfidence, pace }) => {
    const toLimit = activeTimeLeft({ k, now, offers, pace, until, used });
    if (toLimit === undefined)
      return [];
    const toCap = capTimeLeft({ cap: caps?.find(c => c.model.toLowerCase() === family), k: k!, now, offers, pace });
    const cap = toCap !== undefined && toCap < toLimit;
    const ms = cap ? toCap : toLimit;
    // The time left is cut at the reset, so reaching it means the limit holds that long.
    const lasts = until !== undefined && until > 0 && ms >= until;
    return [{ ...cap && { cap: true as const }, family, ...lasts && { lasts: true as const }, ...lowConfidence && { lowConfidence }, ms }];
  });
}

/**
 * The caps as they stand now: each reading plus its model's cost since (`since`, per family, in limit dollars),
 * at `k` % of the week per dollar, like the weekly % the time left starts from. A cap of unknown size cannot take it.
 */
export function capsNow(caps: readonly ModelCap[], since: ReadonlyMap<Family, { cost: number }>, k: number): ModelCap[] {
  return caps.map((cap) => {
    const cost = since.get(cap.model.toLowerCase() as Family)?.cost ?? 0;
    if (!cap.allowance || cost <= 0)
      return cap;
    return { ...cap, percent: Math.min(100, cap.percent + cost * k * 100 / cap.allowance) };
  });
}

/**
 * Active time (ms) until a model's weekly cap is used up at `pace` $/hour. The cap's room is a share of the
 * week (`allowance`), so it converts with the week's `k`; a full cap has none even when its size is unknown.
 */
function capTimeLeft({ cap, k, now, offers, pace }: OfferClock & { cap?: ModelCap; k: number; pace: number }): number | undefined {
  if (!cap)
    return undefined;
  if (cap.percent >= 100)
    return 0;
  if (cap.allowance === undefined)
    return undefined;
  return onClock((100 - cap.percent) * cap.allowance / 100 / k / pace * HOUR_MS, { now, offers });
}

/**
 * Active time (ms) until `used` reaches 100 % at `pace` $/hour, with `k` % per dollar, and never more
 * than `until`, the time to the reset: the use after it counts toward the next window.
 */
export function activeTimeLeft({ k, now, offers, pace, until = Infinity, used }: OfferClock & { k?: number; pace?: number; until?: number; used: number }): number | undefined {
  if (!k || !pace || k < 0 || pace < 0 || used >= 100)
    return undefined;
  return Math.min(onClock((100 - used) / k / pace * HOUR_MS, { now, offers }), Math.max(0, until));
}
