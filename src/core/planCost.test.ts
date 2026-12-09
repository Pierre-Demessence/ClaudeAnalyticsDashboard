import { describe, expect, it } from 'vitest';

import type { PlanPeriod } from './types.ts';

import { DAY_MS } from './calibration.ts';
import { planCost, subscriptionStartOf } from './planCost.ts';

const iso = (ms: number) => new Date(ms).toISOString();
const period = (from: number, plan: PlanPeriod['plan']): PlanPeriod => ({ from: iso(from), plan, source: 'manual' });
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);

const NOW = at('2026-10-08') + 12 * 3_600_000;
/** A week of the weekly list price: Max is $100 a month. */
const MAX_DAY = 100 * 12 / 52 / 7;
const PRO_DAY = 20 * 12 / 52 / 7;

const base = { apiCost: 100, now: NOW, timeZone: 'UTC' };

describe('planCost', () => {
  it('prices each day at a seventh of the weekly list price', () => {
    const result = planCost({ ...base, firstMessage: at('2026-09-01'), planHistory: [period(at('2026-01-01'), 'max5')], range: { from: at('2026-10-01'), to: at('2026-10-08') } });
    expect(result.days).toBe(7);
    expect(result.cost).toBeCloseTo(7 * MAX_DAY);
    expect(result.plan).toBe('max5');
    expect(result.ratio).toBeCloseTo(100 / (7 * MAX_DAY));
  });

  it('ends at now, today counting as a day', () => {
    const result = planCost({ ...base, firstMessage: at('2026-09-01'), planHistory: [period(at('2026-01-01'), 'pro')], range: { from: at('2026-10-06'), to: at('2026-10-13') } });
    expect(result.days).toBe(3);
    expect(result.cost).toBeCloseTo(3 * PRO_DAY);
  });

  it('prices each day at the plan active then and names no plan after a change', () => {
    const planHistory = [period(at('2026-01-01'), 'pro'), period(at('2026-10-04'), 'max5')];
    const result = planCost({ ...base, firstMessage: at('2026-09-01'), planHistory, range: { from: at('2026-10-01'), to: at('2026-10-08') } });
    expect(result.days).toBe(7);
    expect(result.cost).toBeCloseTo(3 * PRO_DAY + 4 * MAX_DAY);
    expect(result.plan).toBeUndefined();
    expect(result.ratio).toBeCloseTo(100 / result.cost);
  });

  it('breaks the days and cost down per plan, in the order first used, a plan used again adding to its line', () => {
    const planHistory = [period(at('2026-01-01'), 'pro'), period(at('2026-10-03'), 'max5'), period(at('2026-10-05'), 'pro')];
    const result = planCost({ ...base, firstMessage: at('2026-09-01'), planHistory, range: { from: at('2026-10-01'), to: at('2026-10-08') } });
    expect(result.byPlan).toEqual([
      { cost: expect.closeTo(5 * PRO_DAY), days: 5, plan: 'pro' },
      { cost: expect.closeTo(2 * MAX_DAY), days: 2, plan: 'max5' },
    ]);
    // The lines add up to the total.
    expect(result.byPlan.reduce((sum, line) => sum + line.days, 0)).toBe(result.days);
    expect(result.byPlan.reduce((sum, line) => sum + line.cost, 0)).toBeCloseTo(result.cost);
    expect(planCost({ ...base, firstMessage: at('2026-09-01'), planHistory: [period(at('2026-01-01'), 'max5')], range: { from: at('2026-10-01'), to: at('2026-10-03') } }).byPlan)
      .toEqual([{ cost: expect.closeTo(2 * MAX_DAY), days: 2, plan: 'max5' }]);
  });

  it('starts a plan change that begins during a day on the next one', () => {
    const planHistory = [period(at('2026-01-01'), 'pro'), period(at('2026-10-04') + 6 * 3_600_000, 'max5')];
    const result = planCost({ ...base, firstMessage: at('2026-09-01'), planHistory, range: { from: at('2026-10-03'), to: at('2026-10-06') } });
    expect(result.cost).toBeCloseTo(2 * PRO_DAY + MAX_DAY);
  });

  it('starts at the first message when the range is longer than the data', () => {
    const result = planCost({ ...base, firstMessage: at('2026-10-05') + 3_600_000, planHistory: [period(at('2026-01-01'), 'pro')], range: { from: at('2026-06-01'), to: at('2026-10-09') } });
    expect(result.days).toBe(4);
    expect(result.cost).toBeCloseTo(4 * PRO_DAY);
  });

  it('starts at the subscription start when it is after the first message', () => {
    const result = planCost({ ...base, firstMessage: at('2026-09-01'), planHistory: [period(at('2026-01-01'), 'pro')], range: { from: at('2026-09-20'), to: at('2026-10-09') }, subscriptionStart: at('2026-10-02') + 5 * 3_600_000 });
    expect(result.days).toBe(7);
  });

  it('starts at the range when it is after the subscription start and the first message', () => {
    const result = planCost({ ...base, firstMessage: at('2026-08-01'), planHistory: [period(at('2026-01-01'), 'pro')], range: { from: at('2026-10-05'), to: at('2026-10-07') }, subscriptionStart: at('2026-08-15') });
    expect(result.days).toBe(2);
  });

  it('holds no days for a range before the subscription', () => {
    const result = planCost({ ...base, firstMessage: at('2026-08-01'), planHistory: [period(at('2026-01-01'), 'pro')], range: { from: at('2026-08-05'), to: at('2026-08-12') }, subscriptionStart: at('2026-09-01') });
    expect(result).toEqual({ byPlan: [], cost: 0, days: 0 });
  });

  it('holds no days without a message', () => {
    const result = planCost({ ...base, planHistory: [], range: { from: at('2026-10-01'), to: at('2026-10-08') } });
    expect(result).toEqual({ byPlan: [], cost: 0, days: 0 });
  });

  it('counts from the first message alone without a subscription start', () => {
    const result = planCost({ ...base, firstMessage: at('2026-10-02'), planHistory: [period(at('2026-01-01'), 'max20')], range: { from: at('2026-09-01'), to: at('2026-10-04') } });
    expect(result.days).toBe(2);
    expect(result.plan).toBe('max20');
  });

  it('prices Pro without a plan history', () => {
    const result = planCost({ ...base, firstMessage: at('2026-10-01'), planHistory: [], range: { from: at('2026-10-01'), to: at('2026-10-02') } });
    expect(result.cost).toBeCloseTo(PRO_DAY);
  });

  it('leaves the ratio out at no cost, and keeps it at no usage', () => {
    const range = { from: at('2026-10-01'), to: at('2026-10-02') };
    expect(planCost({ ...base, apiCost: 5, planHistory: [], range }).ratio).toBeUndefined();
    expect(planCost({ ...base, apiCost: 0, firstMessage: at('2026-10-01'), planHistory: [], range }).ratio).toBe(0);
  });
});

describe('subscriptionStartOf', () => {
  const account = Date.parse('2026-05-10T11:03:00Z');
  const july = Date.parse('2026-07-06T00:00:00Z');

  it('takes the start of a manual first plan period over the account\'s date', () => {
    expect(subscriptionStartOf([period(july, 'pro'), period(july + 100 * DAY_MS, 'max5')], account)).toBe(july);
    expect(subscriptionStartOf([period(july, 'pro')], undefined)).toBe(july);
  });

  it('keeps the account\'s date after a detected first period, the epoch placeholder or no history', () => {
    expect(subscriptionStartOf([{ ...period(july, 'pro'), source: 'detected' }, period(july + DAY_MS, 'max5')], account)).toBe(account);
    expect(subscriptionStartOf([period(0, 'pro'), period(july, 'max5')], account)).toBe(account);
    expect(subscriptionStartOf([], account)).toBe(account);
    expect(subscriptionStartOf([], undefined)).toBeUndefined();
  });
});
