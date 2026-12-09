import type { Range } from './range.ts';
import type { Plan, PlanPeriod } from './types.ts';

import { dayKey, startOfDay } from './aggregate.ts';
import { PLAN_PRICES } from './plans.ts';
import { addDays } from './range.ts';

/** What the plan cost for the days of a range, set against the range's usage. */
export interface PlanCost {
  /** `cost` and `days` per plan, in the order each was first used; empty without days. */
  byPlan: { plan: Plan; cost: number; days: number }[];
  /** List price of the plan active on each day, a day at a time. */
  cost: number;
  /** Local days from the start of the plan's cost to the range's end or now. */
  days: number;
  /** The plan every one of those days ran on; absent when the plan changed or there are no days. */
  plan?: Plan;
  /** The range's API value over `cost`; absent when `cost` is 0. */
  ratio?: number;
}

export interface PlanCostInput {
  /** What the usage of the range would have cost at public API prices. */
  apiCost: number;
  /** Time of the first stored message; absent without data. */
  firstMessage?: number;
  now: number;
  planHistory: readonly PlanPeriod[];
  range: Range;
  /** When the paid subscription started (see `subscriptionStartOf`). */
  subscriptionStart?: number;
  timeZone: string;
}

/**
 * When the paid subscription started: the first plan period's start when it was set by hand,
 * else the account's date. A detected first period only marks when the collector first saw the
 * plan, and one from the epoch keeps the plan assumed before any history.
 */
export function subscriptionStartOf(planHistory: readonly PlanPeriod[], accountStart: number | undefined): number | undefined {
  const first = planHistory[0];
  const from = first ? Date.parse(first.from) : 0;
  return first?.source === 'manual' && from > 0 ? from : accountStart;
}

/** The plan a local day starts on: a period begun later in that day applies from the next one. */
function dayPlans(planHistory: readonly PlanPeriod[], timeZone: string): (day: string) => Plan {
  const effective = planHistory.map((period) => {
    const from = Date.parse(period.from);
    const day = dayKey(from, timeZone);
    return { day: from <= startOfDay(day, timeZone) ? day : addDays(day, 1), plan: period.plan };
  });
  return (day) => {
    let active = planHistory[0]?.plan ?? 'pro';
    for (const period of effective) {
      if (period.day <= day)
        active = period.plan;
    }
    return active;
  };
}

/**
 * The plan's price for the days of a range, from the latest of its start, the first message and the
 * subscription start (the first message alone without a subscription start), to its end or now: the
 * data holds no usage before the first message, and the plan was not paid for before the subscription.
 * Each local day costs a seventh of the weekly list price (the monthly one × 12 / 52) of the plan
 * active on it.
 */
export function planCost({ apiCost, firstMessage, now, planHistory, range, subscriptionStart, timeZone }: PlanCostInput): PlanCost {
  const from = firstMessage === undefined ? Infinity : Math.max(range.from, firstMessage, subscriptionStart ?? -Infinity);
  const to = Math.min(range.to, now);
  if (!(from < to))
    return { byPlan: [], cost: 0, days: 0 };

  const planOf = dayPlans(planHistory, timeZone);
  const last = dayKey(to - 1, timeZone);
  const plans = new Map<Plan, { plan: Plan; cost: number; days: number }>();
  let cost = 0;
  let days = 0;
  for (let day = dayKey(from, timeZone); day <= last; day = addDays(day, 1)) {
    const plan = planOf(day);
    const price = PLAN_PRICES[plan] * 12 / 52 / 7;
    let entry = plans.get(plan);
    if (!entry) {
      entry = { cost: 0, days: 0, plan };
      plans.set(plan, entry);
    }
    entry.cost += price;
    entry.days++;
    cost += price;
    days++;
  }
  const byPlan = [...plans.values()];
  return { byPlan, cost, days, ...byPlan.length === 1 && { plan: byPlan[0]!.plan }, ...cost > 0 && { ratio: apiCost / cost } };
}
