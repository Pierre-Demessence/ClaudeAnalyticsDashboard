import type { Family } from './family.ts';
import type { UsageRecord } from './types.ts';

import { HOUR_MS } from './calibration.ts';
import { familyOf } from './family.ts';
import { costAt, messageCost, priceFor } from './pricing.ts';

/** A longer gap between two messages is a pause, not active use. */
export const IDLE_GAP_MS = 15 * 60_000;

/** A family with less active time than this has too little data for its own pace. */
export const MIN_FAMILY_ACTIVE_MS = 2 * HOUR_MS;

const FAMILY_ORDER: readonly Family[] = ['opus', 'sonnet', 'haiku', 'fable', 'other'];

export interface FamilyActivity {
  activeMs: number;
  cost: number;
  /** The family's most recent priced model in the range (or its latest, when none is priced): its price stands for the family. */
  model: string;
  /** Tokens of every kind. */
  tokens: number;
}

export interface FamilyPace {
  /** Active time behind the pace, ms. */
  activeMs: number;
  family: Family;
  /** Estimated from the pooled pace and the price: too little active time to measure. */
  lowConfidence?: true;
  /** API-equivalent dollars per hour of active use. */
  pace: number;
}

/**
 * Active time and cost per model family for records with `from <= ts < to`.
 * Active time is the sum of the gaps between consecutive messages up to
 * `IDLE_GAP_MS`, on one timeline across sessions since they share the limits;
 * each gap is credited to the message that ended it. A subagent's message counts
 * for the family of its session's main thread (its latest main message, else the
 * first one in range, else its own): the subagent's time and cost are part of the
 * work done on that model, and its messages keep the timeline active while the
 * main thread waits for it. `weightOf` scales a message's cost by its time, for limit dollars in place of dollars.
 */
export function activeByFamily(records: readonly UsageRecord[], from: number, to: number, weightOf: (ms: number) => number = () => 1): Map<Family, FamilyActivity> {
  const points = records
    .map(r => ({ ms: Date.parse(r.ts), record: r }))
    .filter(p => p.ms >= from && p.ms < to);
  // Records usually come in time order already.
  if (points.some((point, i) => i > 0 && point.ms < points[i - 1]!.ms))
    points.sort((a, b) => a.ms - b.ms);

  const mainFamily = new Map<string, Family>();
  for (const { record } of points) {
    if (!record.sidechain && record.sessionId && !mainFamily.has(record.sessionId))
      mainFamily.set(record.sessionId, familyOf(record.model));
  }

  const byFamily = new Map<Family, FamilyActivity>();
  for (const [i, { ms, record }] of points.entries()) {
    const own = familyOf(record.model);
    if (!record.sidechain && record.sessionId)
      mainFamily.set(record.sessionId, own);
    const family = record.sidechain && record.sessionId ? mainFamily.get(record.sessionId) ?? own : own;
    const activity = byFamily.get(family) ?? { activeMs: 0, cost: 0, model: family === own ? record.model : '', tokens: 0 };
    const gap = i > 0 ? ms - points[i - 1]!.ms : Infinity;
    if (gap <= IDLE_GAP_MS)
      activity.activeMs += gap;
    activity.cost += messageCost(record).cost * weightOf(ms);
    activity.tokens += record.input + record.output + record.cacheRead + record.cacheWrite1h + record.cacheWrite5m;
    // An unpriced id (a model newer than the price table) must not replace a priced one: the price stands for the family.
    if (family === own && (priceFor(record.model) || !priceFor(activity.model)))
      activity.model = record.model;
    byFamily.set(family, activity);
  }
  return byFamily;
}

/** Active time of all families together, as `activeByFamily` measured it: one timeline, so no gap is counted twice. */
export function sumActiveMs(byFamily: ReadonlyMap<Family, FamilyActivity>): number {
  let activeMs = 0;
  for (const activity of byFamily.values())
    activeMs += activity.activeMs;
  return activeMs;
}

/**
 * $ per active hour of each family present, in a fixed order. A family with at
 * least `MIN_FAMILY_ACTIVE_MS` is measured. A thinner one is estimated: the
 * pooled pace, scaled by what the range's tokens would cost on the family's
 * model against what they cost on their own (every kind of token: cache reads,
 * most of the cost, are priced at different shares of input across models). A
 * family without a price, and every family when there is no active time, is left out.
 * `byFamily` is `activeByFamily` of the same records and span, when the caller has it.
 */
export function familyPaces(records: readonly UsageRecord[], from: number, to: number, byFamily = activeByFamily(records, from, to)): FamilyPace[] {
  let cost = 0;
  let activeMs = 0;
  for (const activity of byFamily.values()) {
    cost += activity.cost;
    activeMs += activity.activeMs;
  }
  if (activeMs === 0 || cost === 0)
    return [];
  const pooled = cost / (activeMs / HOUR_MS);
  // The usual mix of tokens, at standard speed on the models it ran on; unpriced models are left out of both sides.
  const mix = records.filter((record) => {
    const ms = Date.parse(record.ts);
    return ms >= from && ms < to && priceFor(record.model);
  });
  const mixCost = mix.reduce((sum, record) => sum + costAt(record, record.model)!, 0);

  const paces: FamilyPace[] = [];
  for (const family of FAMILY_ORDER) {
    const activity = byFamily.get(family);
    if (!activity)
      continue;
    if (activity.activeMs >= MIN_FAMILY_ACTIVE_MS && activity.cost > 0) {
      paces.push({ activeMs: activity.activeMs, family, pace: activity.cost / (activity.activeMs / HOUR_MS) });
      continue;
    }
    const familyCost = mix.reduce((sum, record) => sum + (costAt(record, activity.model) ?? 0), 0);
    if (familyCost > 0 && mixCost > 0)
      paces.push({ activeMs: activity.activeMs, family, lowConfidence: true, pace: pooled * familyCost / mixCost });
  }
  return paces;
}
