import { describe, expect, it } from 'vitest';

import type { FitSession, FitWeek, PlanFit, PlanFitInput } from './planFit.ts';
import type { FiveHourSpan } from './sessions.ts';
import type { ShiftPair, Shifts } from './shifts.ts';
import type { Plan, PlanPeriod } from './types.ts';
import type { WeekRow } from './weekHistory.ts';

import { DAY_MS, HOUR_MS, WEEK_MS } from './calibration.ts';
import { alternativeTo, bestPlan, buildPlanFitInput, evaluatePlans } from './planFit.ts';
import { PLAN_PRICES } from './plans.ts';

const START = Date.parse('2026-07-10T07:00:00Z');
const iso = (ms: number) => new Date(ms).toISOString();
const HOUR = HOUR_MS;

function week(i: number, demand: number, extra: Partial<FitWeek> = {}): FitWeek {
  return { cost: 100, demand, estimated: false, floor: demand, hiddenHours: 0, hours: 168, plans: ['max5'], shifts: {}, start: iso(START + i * WEEK_MS), ...extra };
}

function session(demand: number, extra: Partial<FitSession> = {}): FitSession {
  return { demand, estimated: false, floor: demand, hiddenHours: 0, hours: 5, pace: 'typical', plan: 'max5', shifts: {}, start: iso(START), ...extra };
}

const opusToSonnet = (shift: number) => ({ 'opus>sonnet': shift });

type TestWindow = FiveHourSpan & { shifts?: Shifts };

/** The sample of the design: Max with one week (118%) and two sessions (112% and 104%) over the limit. */
function sample(extra: Partial<PlanFitInput> = {}): PlanFitInput {
  const percents = [41, 55, 63, 47, 118, 72, 58, 66, 49, 84, 62, 77];
  const peaks = [12, 35, 48, 22, 64, 71, 18, 55, 112, 41, 29, 66, 38, 52, 24, 77, 45, 33, 60, 19, 88, 43, 27, 104, 58, 36, 50, 31, 69, 40];
  return {
    plan: 'max5',
    sessions: peaks.map(peak => session(peak, { shifts: opusToSonnet(0.3) })),
    thisWeekSessions: [],
    weeks: percents.map((percent, i) => week(i, percent, { estimated: percent > 100, shifts: opusToSonnet(0.3) })),
    ...extra,
  };
}

const byPlan = (input: PlanFitInput, share = 0, pair?: ShiftPair) => Object.fromEntries(evaluatePlans(input, share, pair).map(fit => [fit.plan, fit])) as Record<Plan, PlanFit>;
const inputOf = (weeks: FitWeek[], sessions: FitSession[] = []): PlanFitInput => ({ plan: 'max5', sessions, thisWeekSessions: [], weeks });
const fitOf = (plan: Plan, verdict: PlanFit['verdict'], blockedPerMonth: number): PlanFit => ({ blockedPerMonth, busiest: 0, busiestFloor: 0, plan, price: PLAN_PRICES[plan], typical: 0, typicalFloor: 0, verdict, weeksCut: 0 });
/** Hours a month that `hours` blocked over `weeks` compared weeks come to: a month is 52 / 12 weeks. */
const perMonth = (hours: number, weeks: number) => hours * 52 / 12 / weeks;

describe('evaluatePlans', () => {
  it('converts every week and session with the advertised multipliers', () => {
    const { max20, max5, pro } = byPlan(sample());
    expect(max5).toMatchObject({ busiest: 118, sessionsCapped: 2, typical: 62.5, weeksCut: 1 });
    expect(pro).toMatchObject({ busiest: 590, typical: 312.5 });
    expect(max20).toMatchObject({ busiest: 59, typical: 31.25, weeksCut: 0 });
  });

  it('reports the minimums next to the estimates, converted and shifted the same way', () => {
    const plain = inputOf([week(0, 30), week(1, 80, { floor: 60, shifts: opusToSonnet(0.5) }), week(2, 200, { floor: 100 })]);
    // Max's own weeks read as they were: no estimate above the minimum.
    expect(byPlan(plain).max5).toMatchObject({ busiest: 100, busiestFloor: 100, typical: 60, typicalFloor: 60 });
    expect(byPlan(plain).pro).toMatchObject({ busiest: 1000, busiestFloor: 500, typical: 400, typicalFloor: 300 });
    // All Opus on Sonnet: the 60 floor of the second week loses half, like its estimate.
    expect(byPlan(plain, 1).max5).toMatchObject({ busiest: 100, busiestFloor: 100, typical: 30, typicalFloor: 30 });
    expect(byPlan(plain, 1).pro).toMatchObject({ busiest: 1000, busiestFloor: 500, typical: 200, typicalFloor: 150 });
  });

  it('moves the work of the chosen pair, and a dearer target raises the usage', () => {
    const input = inputOf([40, 60, 80].map((demand, i) => week(i, demand, { shifts: { 'opus>fable': -1, 'opus>sonnet': 0.5, 'sonnet>opus': -0.25 } })));
    const typical = (share: number, pair: ShiftPair) => byPlan(input, share, pair).max5.typical;
    expect(typical(0, 'opus>fable')).toBe(60);
    expect(typical(1, 'opus>sonnet')).toBe(30);
    expect(typical(1, 'opus>fable')).toBe(120);
    expect(typical(0.5, 'sonnet>opus')).toBe(60 * 1.125);
    // A pair without work to move changes nothing.
    expect(typical(1, 'haiku>fable')).toBe(60);
  });

  describe('a week on the plan it ran on', () => {
    // Read 100% of Max, with 232% of demand once the limit's hidden time is filled.
    const cut = inputOf([week(0, 232, { floor: 100 }), week(1, 40), week(2, 40)]);

    it('shows its reading on that plan and the estimate on the others', () => {
      const { max20, max5, pro } = byPlan(cut);
      expect(max5).toMatchObject({ busiest: 100, busiestFloor: 100 });
      expect(max20).toMatchObject({ busiest: 116, busiestFloor: 50 });
      expect(pro).toMatchObject({ busiest: 1160, busiestFloor: 500 });
    });

    it('moves the share off the reading', () => {
      const shifted = { ...cut, weeks: cut.weeks.map(w => ({ ...w, shifts: opusToSonnet(0.4) })) };
      expect(byPlan(shifted, 0.5).max5.busiest).toBeCloseTo(80);
    });

    it('shows the estimate for a week on several plans, or on another plan', () => {
      expect(byPlan(inputOf([week(0, 232, { floor: 100, plans: ['pro', 'max5'] })])).max5.busiest).toBe(232);
      expect(byPlan(inputOf([week(0, 232, { floor: 100, plans: ['pro'] })])).max5.busiest).toBe(232);
    });
  });

  it('has no 5-hour windows to count on Ultra', () => {
    expect(byPlan(sample()).max20.sessionsCapped).toBeUndefined();
    expect(byPlan(sample({ plan: 'max20' })).max5.sessionsCapped).toBeUndefined();
  });

  describe('blocked hours', () => {
    const calm = (extra: FitSession[] = []) => inputOf([week(0, 30), week(1, 30), week(2, 30)], extra);

    it('estimates a week from its demand: its length × (1 − 100 / the estimate)', () => {
      // 200% of Max: half of the week is more than the limit gives, 84 h.
      const fit = byPlan(inputOf([week(0, 30), week(1, 30), week(2, 200)])).max5;
      expect(fit.blockedPerMonth).toBeCloseTo(perMonth(84, 3));
      expect(fit.weeksCut).toBe(1);
    });

    it('blocks nothing under the limit, or exactly at it', () => {
      expect(byPlan(inputOf([week(0, 99.9), week(1, 100)])).max5).toMatchObject({ blockedPerMonth: 0, weeksCut: 0 });
    });

    it('takes the hours measured on the plan the week ran on, over the estimate', () => {
      // Read at the limit for the last 5 h; the 232% estimate alone would give 95.5 h.
      const measured = inputOf([week(0, 232, { floor: 100, ownBlocked: 5 }), week(1, 40), week(2, 40)]);
      expect(byPlan(measured).max5.blockedPerMonth).toBeCloseTo(perMonth(5, 3));
      // On Ultra it is the estimate: 116%.
      expect(byPlan(measured).max20.blockedPerMonth).toBeCloseTo(perMonth(168 * (1 - 100 / 116), 3));
    });

    it('counts a measured week with no hidden time to fill (demand equal to its reading) as blocking nothing', () => {
      // 20 h measured, but the estimate is exactly 100%: it caps the measure at 0.
      const noPace = inputOf([week(0, 100, { floor: 100, ownBlocked: 20 }), week(1, 40), week(2, 40)]);
      expect(byPlan(noPace).max5).toMatchObject({ blockedPerMonth: 0, weeksCut: 0 });
    });

    it('ignores hours measured on another plan than the one compared', () => {
      const own = inputOf([week(0, 232, { floor: 100, ownBlocked: 5, plans: ['pro'] })]);
      expect(byPlan(own).max5.blockedPerMonth).toBeCloseTo(perMonth(168 * (1 - 100 / 232), 1));
    });

    it('caps the measured hours by the estimate, shifted with the share, and clears them under the limit', () => {
      // 168 × (1 − 100 / 103) = 4.9 h estimated: the measured hour stands.
      const hour = inputOf([week(0, 103, { floor: 100, ownBlocked: 1, shifts: opusToSonnet(0.3) }), week(1, 40), week(2, 40)]);
      expect(byPlan(hour).max5.blockedPerMonth).toBeCloseTo(perMonth(1, 3));
      // 25% of the work moved: 103 × (1 − 0.25 × 0.3) = 95.3%.
      expect(byPlan(hour, 0.25).max5).toMatchObject({ blockedPerMonth: 0, weeksCut: 0 });
      // 168 × (1 − 100 / 106) = 9.5 h estimated against 20 measured, at every share: no jump at the first one.
      const long = inputOf([week(0, 106, { floor: 100, ownBlocked: 20, shifts: opusToSonnet(0.3) }), week(1, 40), week(2, 40)]);
      expect(byPlan(long).max5.blockedPerMonth).toBeCloseTo(perMonth(168 * (1 - 100 / 106), 3));
      expect(byPlan(long, 0.1).max5.blockedPerMonth).toBeCloseTo(perMonth(168 * (1 - 100 / (106 * 0.97)), 3));
    });

    it('estimates a 5-hour window from its demand, and measures one on the plan it ran on', () => {
      // 125% of the window: 5 h × (1 − 100 / 125) = 1 h; 625% on Pro.
      const windows = calm([session(125)]);
      expect(byPlan(windows).max5).toMatchObject({ sessionsCapped: 1 });
      expect(byPlan(windows).max5.blockedPerMonth).toBeCloseTo(perMonth(1, 3));
      expect(byPlan(windows).pro.sessionsCapped).toBe(1);
      expect(byPlan(calm([session(125, { ownBlocked: 0.5 })])).max5.blockedPerMonth).toBeCloseTo(perMonth(0.5, 3));
      // Another plan than the one it ran on: the estimate.
      expect(byPlan(calm([session(125, { ownBlocked: 0.5, plan: 'pro' })])).max5.blockedPerMonth).toBeCloseTo(perMonth(1, 3));
    });

    it('caps a measured window by its estimate, shifted with the share', () => {
      // 5 h × (1 − 100 / 110) = 0.45 h estimated against 3 measured.
      const windows = calm([session(110, { ownBlocked: 3, shifts: opusToSonnet(0.5) })]);
      expect(byPlan(windows).max5.blockedPerMonth).toBeCloseTo(perMonth(5 * (1 - 100 / 110), 3));
      // 110 × (1 − 0.5 × 0.5) = 82.5%: no longer capped.
      expect(byPlan(windows, 0.5).max5).toMatchObject({ blockedPerMonth: 0, sessionsCapped: 0 });
    });

    describe('a window after its week ran out', () => {
      // Week 2 is at 200% of Max: blocked from 84 h in until the reset. Its windows are blocked for half their length.
      const at = (hours: number) => iso(START + 2 * WEEK_MS + hours * HOUR);
      const blocked = (windows: FitSession[]) => byPlan(inputOf([week(0, 30), week(1, 30), week(2, 200)], windows)).max5.blockedPerMonth;

      it('counts a window before it as it is', () => {
        expect(blocked([session(200, { start: at(10) })])).toBeCloseTo(perMonth(84 + 2.5, 3));
      });

      it('counts only the part of a window before it', () => {
        // 2.5 h blocked from 82.5 h to 85 h; the week ran out at 84 h.
        expect(blocked([session(200, { start: at(80) })])).toBeCloseTo(perMonth(84 + 1.5, 3));
      });

      it('counts nothing of a window after it', () => {
        expect(blocked([session(200, { start: at(100) })])).toBeCloseTo(perMonth(84, 3));
      });
    });
  });

  it('judges the design sample: Pro too small, Max and Ultra fit', () => {
    const { max20, max5, pro } = byPlan(sample());
    expect([pro.verdict, max5.verdict, max20.verdict]).toEqual(['tooSmall', 'fits', 'fits']);
  });

  it('re-prices with the Opus share moved to Sonnet', () => {
    // 118 × (1 − 0.3) and 112 × (1 − 0.3) both end under the limit.
    const { max5 } = byPlan(sample(), 1);
    expect(max5).toMatchObject({ blockedPerMonth: 0, busiest: 118 * 0.7, sessionsCapped: 0, verdict: 'fits', weeksCut: 0 });
    expect(byPlan(sample(), 0.5).max5.busiest).toBeCloseTo(118 * 0.85);
  });

  describe('through a 2× usage offer', () => {
    it('weighs a week and its minimum at the normal rate on every plan', () => {
      const { max20, max5, pro } = byPlan(inputOf([week(0, 10), week(1, 10), week(2, 40, { rate: 2 })]));
      expect(max5).toMatchObject({ busiest: 80, busiestFloor: 80 });
      expect(pro).toMatchObject({ busiest: 400, busiestFloor: 400 });
      expect(max20).toMatchObject({ busiest: 40, busiestFloor: 40 });
    });

    it('takes neither the reading nor the measured hours of a week as those of its plan\'s normal limit', () => {
      const { max5 } = byPlan(inputOf([week(0, 120, { floor: 100, ownBlocked: 10, rate: 2 })]));
      expect(max5).toMatchObject({ busiest: 240, busiestFloor: 200 });
      expect(max5.blockedPerMonth).toBeCloseTo(perMonth(168 * (1 - 100 / 240), 1));
    });

    it('weighs a 5-hour window the same, stopped by the limit or not', () => {
      const weeks = [week(0, 30), week(1, 30), week(2, 30)];
      // 60 % read is 120 % at the normal rate; a window stopped at 100 % with an hour left is 200 %, half of its 5 h.
      const open = byPlan(inputOf(weeks, [session(60, { rate: 2 })])).max5;
      expect(open.sessionsCapped).toBe(1);
      expect(open.blockedPerMonth).toBeCloseTo(perMonth(5 / 6, 3));
      const stopped = byPlan(inputOf(weeks, [session(100, { hiddenHours: 1, ownBlocked: 1, rate: 2 })])).max5;
      expect(stopped.blockedPerMonth).toBeCloseTo(perMonth(2.5, 3));
    });

    it('prices the hidden part of a week at the normal rate, never what was spent', () => {
      // $100 spent, and 50 % hidden that would have been 100 %, at $4.80 per %.
      const { max20 } = byPlan({ ...inputOf([week(0, 150, { floor: 100, rate: 2 })]), weeklyBudget: 480 });
      expect(max20.apiValueRatio).toBeCloseTo(580 * 52 / 12 / PLAN_PRICES.max20);
    });
  });

  describe('verdicts', () => {
    // One block of `hours` among 13 weeks: a third of it a month. Its estimate (151 h) is above every block tried.
    const blocking = (hours: number) => byPlan(inputOf([week(0, 1000, { floor: 100, ownBlocked: hours }), ...Array.from({ length: 12 }, (_, i) => week(i + 1, 50))])).max5;
    const verdictOf = (weeks: number[]) => byPlan(inputOf(weeks.map((w, i) => week(i, w)))).max5.verdict;

    it('fits at 12 h a month or less, tight up to 48 h, too small above', () => {
      expect(blocking(35.9).verdict).toBe('fits');
      expect(blocking(36.1).verdict).toBe('tight');
      expect(blocking(143.9).verdict).toBe('tight');
      expect(blocking(144.1).verdict).toBe('tooSmall');
    });

    it('fits when the busiest week reaches half the limit', () => {
      expect(verdictOf([30, 50, 40])).toBe('fits');
    });

    it('is too big when it fits, the busiest week stays under half and the cheaper plan fits', () => {
      // On Pro: 50%, 75% and 60%, which fits.
      expect(verdictOf([10, 15, 12])).toBe('tooBig');
    });

    it('fits however roomy when the cheaper plan is too small', () => {
      // On Pro: 150%, 249.5% and 200%, cut every week.
      expect(verdictOf([30, 49.9, 40])).toBe('fits');
    });

    it('is not too big next to a cheaper plan that is only tight, and is next to one that fits', () => {
      // Pro was read at its limit for 7 h a week: 30 h a month. Its estimate, 56 h, is above that.
      const tight = inputOf([0, 1, 2].map(i => week(i, 30, { floor: 20, ownBlocked: 7, plans: ['pro'] })));
      expect(evaluatePlans(tight).map(f => f.verdict)).toEqual(['tight', 'fits', 'tooBig']);
    });

    it('never calls Pro too big: nothing is cheaper', () => {
      expect(byPlan(inputOf([1, 2, 1].map((w, i) => week(i, w)))).pro.verdict).toBe('fits');
    });
  });

  describe('aPI value per dollar paid', () => {
    const costs = (extra: Partial<PlanFitInput> = {}): PlanFitInput => ({ plan: 'max5', sessions: [], thisWeekSessions: [], weeklyBudget: 480, weeks: [0, 1, 2].map(i => week(i, 60, { cost: 300 })), ...extra });

    it('counts only the usage that fits under each plan', () => {
      const { max20, max5, pro } = byPlan(costs());
      // A month is 52 / 12 weeks. Pro's limit is a fifth of Max's $480: $96.
      expect(pro!.apiValueRatio).toBeCloseTo(96 * 52 / 12 / 20);
      expect(max5!.apiValueRatio).toBeCloseTo(300 * 52 / 12 / 100);
      expect(max20!.apiValueRatio).toBeCloseTo(300 * 52 / 12 / 200);
    });

    it('adds the hidden part of each week at the budget per %', () => {
      // $4.8 per % of Max: the weeks cost $300, $300 and $300 + 40 % × $4.8; the median stays $300.
      const hidden = costs({ weeks: [week(0, 60, { cost: 300 }), week(1, 60, { cost: 300 }), week(2, 100, { cost: 300, floor: 60 })] });
      expect(byPlan(hidden).max5!.apiValueRatio).toBeCloseTo(300 * 52 / 12 / 100);
      const mostly = costs({ weeks: [week(0, 100, { cost: 300, floor: 60 }), week(1, 100, { cost: 300, floor: 60 }), week(2, 60, { cost: 300 })] });
      expect(byPlan(mostly).max5!.apiValueRatio).toBeCloseTo(480 * 52 / 12 / 100);
    });

    it('is absent without a calibrated budget, and follows the shift', () => {
      expect(byPlan(costs({ weeklyBudget: undefined })).max5!.apiValueRatio).toBeUndefined();
      const shifted = costs({ weeks: [0, 1, 2].map(i => week(i, 60, { cost: 300, shifts: opusToSonnet(0.5) })) });
      expect(byPlan(shifted, 1).max5!.apiValueRatio).toBeCloseTo(150 * 52 / 12 / 100);
    });
  });
});

describe('bestPlan', () => {
  const best = (input: PlanFitInput, share = 0) => bestPlan(evaluatePlans(input, share)).plan;

  it('picks the cheapest plan that fits', () => {
    // Max is cut 25.6 h in a week and 0.7 h in two windows: 9.5 h a month.
    expect(best(sample())).toBe('max5');
    expect(best(sample(), 1)).toBe('max5');
  });

  it('picks the smallest plan that holds the weeks, however roomy', () => {
    // Pro is cut in every week, so Max fits with room to grow and Ultra is too big.
    const roomy = inputOf([week(0, 20), week(1, 30), week(2, 10), week(3, 25)]);
    expect(evaluatePlans(roomy).map(f => f.verdict)).toEqual(['tooSmall', 'fits', 'tooBig']);
    expect(best(roomy)).toBe('max5');
    const heavy = inputOf([week(0, 150), week(1, 150), week(2, 150), week(3, 150), week(4, 30)]);
    expect(evaluatePlans(heavy).map(f => f.verdict)).toEqual(['tooSmall', 'tooSmall', 'fits']);
    expect(best(heavy)).toBe('max20');
  });

  it('picks the cheapest tight plan when none fits', () => {
    expect(bestPlan([fitOf('pro', 'tooSmall', 90), fitOf('max5', 'tight', 30), fitOf('max20', 'tight', 20)]).plan).toBe('max5');
  });

  it('picks the plan that blocks least when none fits or is tight, the cheaper on a tie', () => {
    const heavy = inputOf([400, 400, 400, 400].map((d, i) => week(i, d)));
    expect(evaluatePlans(heavy).map(f => f.verdict)).toEqual(['tooSmall', 'tooSmall', 'tooSmall']);
    expect(best(heavy)).toBe('max20');
    const equal = evaluatePlans(heavy).map(f => ({ ...f, blockedPerMonth: 100 }));
    expect(bestPlan(equal).plan).toBe('pro');
  });
});

describe('alternativeTo', () => {
  const alternative = (pro: number, max5: number, max20: number, best: Plan) => {
    const fits = [fitOf('pro', 'fits', pro), fitOf('max5', 'fits', max5), fitOf('max20', 'fits', max20)];
    return alternativeTo(fits, fits.find(f => f.plan === best)!)?.plan;
  };

  it('is the cheapest dearer plan under 1 h when the best blocks 1 h or more', () => {
    expect(alternative(30, 4, 0.5, 'max5')).toBe('max20');
    expect(alternative(30, 4, 0.5, 'pro')).toBe('max20');
    expect(alternative(30, 0.99, 0.5, 'pro')).toBe('max5');
    expect(alternative(1, 0, 0, 'pro')).toBe('max5');
  });

  it('is none when the best blocks under 1 h, or no dearer plan does', () => {
    expect(alternative(30, 0.99, 0, 'max5')).toBeUndefined();
    expect(alternative(30, 4, 1, 'max5')).toBeUndefined();
    expect(alternative(30, 4, 0.5, 'max20')).toBeUndefined();
  });
});

describe('buildPlanFitInput', () => {
  const row = (i: number, extra: Partial<WeekRow> = {}): WeekRow => ({
    blockedSessions: 0,
    cappedSessions: 0,
    cost: 100,
    days: [],
    end: iso(START + (i + 1) * WEEK_MS),
    messages: 10,
    percent: 50,
    projectCount: 0,
    projects: [],
    sessions: 0,
    shifts: { 'opus>sonnet': 0.2 },
    source: 'reading',
    start: iso(START + i * WEEK_MS),
    ...extra,
  });
  const window = (startMs: number, extra: Partial<TestWindow> = {}): TestWindow => ({
    cost: 10,
    end: iso(startMs + 5 * HOUR),
    messages: 5,
    peak: 40,
    shifts: { 'opus>sonnet': 0.1 },
    source: 'reading',
    start: iso(startMs),
    ...extra,
  });
  // Newest first, as weekHistory has them.
  const history = (rows: WeekRow[]) => ({ stats: { blocked: 0, hit: 0 }, weeks: rows });
  const base = { plan: 'max5', planHistory: [{ from: iso(START - WEEK_MS), plan: 'max5', source: 'manual' }], sessionWindows: [], costBetween: () => 0 } as const;
  /** Three weeks that reached 90% after `hours` and stopped at 100%. */
  const capped = (hours: number, extra: Partial<WeekRow> = {}) => [2, 1, 0].map(i => row(i, { percent: 100, pressureAt: iso(START + i * WEEK_MS + hours * HOUR), pressurePercent: 90, ...extra }));

  it('keeps the finished weeks with a percent, oldest first', () => {
    const input = buildPlanFitInput({ ...base, weekHistory: history([row(3, { inProgress: true }), row(2), row(1, { percent: undefined }), row(0, { percent: 30, shifts: undefined })]) });
    expect(input.weeks.map(w => w.start)).toEqual([iso(START), iso(START + 2 * WEEK_MS)]);
    expect(input.weeks[0]).toEqual({ cost: 100, demand: 30, estimated: false, floor: 30, hiddenHours: 0, hours: 168, plans: ['max5'], shifts: {}, start: iso(START) });
  });

  it('keeps the plan each week was used on, the current one when a week has none', () => {
    const input = buildPlanFitInput({ ...base, weekHistory: history([row(1), row(0, { plan: 'pro' })]) });
    expect(input.weeks.map(w => w.plans)).toEqual([['pro'], ['max5']]);
  });

  describe('the hours the limit blocked on the plan a week ran on', () => {
    const ownBlocked = (rows: WeekRow[]) => buildPlanFitInput({ ...base, weekHistory: history([row(2), row(1), ...rows]) }).weeks[0]!.ownBlocked;

    it('runs from the hit to the reset', () => {
      expect(ownBlocked([row(0, { hitAt: iso(START + 6 * DAY_MS + 12 * HOUR) })])).toBeCloseTo(12);
    });

    it('is absent for a week without a hit', () => {
      expect(ownBlocked([row(0)])).toBeUndefined();
    });

    it('runs from a hit to the restart of a free reset, not to the end of the week', () => {
      const hitAt = START + 2 * DAY_MS;
      const restart = hitAt + 9 * 60_000;
      const parts = [
        { end: iso(restart), hitAt: iso(hitAt), percent: 100, plan: 'max5' as const, planPercent: 100, start: iso(START) },
        { end: iso(START + WEEK_MS), percent: 5, plan: 'max5' as const, planPercent: 5, start: iso(restart) },
      ];
      expect(ownBlocked([row(0, { hitAt: iso(hitAt), parts, percent: 105 })])).toBeCloseTo(9 / 60);
    });

    it('adds the parts that hit up', () => {
      const parts = [
        { end: iso(START + DAY_MS), hitAt: iso(START + DAY_MS - HOUR), percent: 100, plan: 'max5' as const, planPercent: 100, start: iso(START) },
        { end: iso(START + WEEK_MS), hitAt: iso(START + WEEK_MS - 2 * HOUR), percent: 100, plan: 'max5' as const, planPercent: 100, start: iso(START + DAY_MS) },
      ];
      expect(ownBlocked([row(0, { parts, percent: 200 })])).toBeCloseTo(3);
    });

    it('is absent for a week on several plans', () => {
      const parts = [
        { end: iso(START + DAY_MS), hitAt: iso(START + DAY_MS - HOUR), percent: 100, plan: 'pro' as const, planPercent: 100, start: iso(START) },
        { end: iso(START + WEEK_MS), percent: 5, plan: 'max5' as const, planPercent: 5, start: iso(START + DAY_MS) },
      ];
      expect(ownBlocked([row(0, { parts, percent: 105 })])).toBeUndefined();
    });
  });

  it('keeps the length of each week, and its shift as the Opus-to-Sonnet pair', () => {
    const { weeks } = buildPlanFitInput({ ...base, weekHistory: history([row(0)]) });
    expect(weeks[0]).toMatchObject({ hours: 168, shifts: { 'opus>sonnet': 0.2 } });
  });

  it('keeps a restarted week and the sessions that started in it', () => {
    const input = buildPlanFitInput({
      ...base,
      sessionWindows: [window(START + 2 * HOUR), window(START + WEEK_MS + 2 * HOUR), window(START + 2 * WEEK_MS + 2 * HOUR)],
      weekHistory: history([row(2), row(1, { planChange: true }), row(0)]),
    });
    expect(input.weeks.map(w => w.start)).toEqual([iso(START), iso(START + WEEK_MS), iso(START + 2 * WEEK_MS)]);
    expect(input.sessions).toHaveLength(3);
  });

  it('stops each part of a restarted week at its own pressure point, and adds the parts up', () => {
    const restart = START + WEEK_MS + 3 * DAY_MS;
    const parts = [
      { end: iso(restart), percent: 20, plan: 'pro' as const, planPercent: 100, pressureAt: iso(START + WEEK_MS + DAY_MS), pressurePercent: 18, start: iso(START + WEEK_MS) },
      { end: iso(START + 2 * WEEK_MS), percent: 10, plan: 'max5' as const, planPercent: 10, start: iso(restart) },
    ];
    const input = buildPlanFitInput({ ...base, weekHistory: history([row(2), row(1, { parts, percent: 30, planChange: true }), row(0)]) });
    const restarted = input.weeks[1]!;
    // The first part is read for 1 day then hidden for 2; the second is whole.
    expect(restarted.hiddenHours).toBeCloseTo(48);
    // The pace pools the two plain weeks (50% over 168 h each) and the parts' cutoffs (18% + 10% over 24 h + 96 h).
    const pace = (50 + 50 + 28) / (168 + 168 + 120);
    expect(restarted.demand).toBeCloseTo(28 + 48 * pace);
    expect(restarted).toMatchObject({ estimated: true, floor: 30, plans: ['pro', 'max5'] });
    // Each part alone: the first fills its 2 hidden days from its cutoff; the second, never hidden, is its reading.
    expect(restarted.parts).toHaveLength(2);
    expect(restarted.parts![0]!.demand).toBeCloseTo(18 + 48 * pace);
    expect(restarted.parts![1]!.demand).toBe(10);
    // A week that never restarted has no parts.
    expect(input.weeks[0]!.parts).toBeUndefined();
  });

  it('leaves a part before the subscription out of the pace, and counts it hidden', () => {
    const restart = START + 3 * DAY_MS;
    const parts = [
      { end: iso(restart), percent: 20, plan: 'pro' as const, planPercent: 100, start: iso(START) },
      { end: iso(START + WEEK_MS), percent: 10, plan: 'max5' as const, planPercent: 10, start: iso(restart) },
    ];
    const input = buildPlanFitInput({ ...base, subscriptionStart: restart, weekHistory: history([row(2), row(1), row(0, { parts, percent: 30 })]) });
    // The first part's 3 days precede the subscription: hidden, and its 20% is not in the pace.
    expect(input.weeks[0]!.hiddenHours).toBeCloseTo(72);
    const pace = (50 + 50 + 10) / (168 + 168 + 96);
    expect(input.weeks[0]!.demand).toBeCloseTo(Math.max(30, 30 + 72 * pace));
  });

  it('marks a week without a final reading as estimated', () => {
    const input = buildPlanFitInput({ ...base, weekHistory: history([row(0, { percentEstimated: true })]) });
    expect(input.weeks[0]).toMatchObject({ demand: 50, estimated: true, floor: 50 });
  });

  it('keeps the capped 100 of a week that has no pace to fill it with', () => {
    // 90% after 20 h: the weeks hold under 72 h together.
    const input = buildPlanFitInput({ ...base, calibrationK: 0.5, weekHistory: history(capped(10).slice(0, 2)) });
    expect(input.weeks.map(w => [w.demand, w.estimated])).toEqual([[100, false], [100, false]]);
    expect(input.weeks[0]!.hiddenHours).toBeCloseTo(158);
  });

  it('recovers the demand of a steady user whose weeks the limit cut at 90%', () => {
    // 150%/168 h of true demand: 90% is read after 100.8 h, and the last 67.2 h are hidden.
    const input = buildPlanFitInput({ ...base, weekHistory: history(capped(100.8)) });
    for (const week of input.weeks) {
      expect(week.demand).toBeCloseTo(150);
      expect(week).toMatchObject({ estimated: true, floor: 100 });
      expect(week.hiddenHours).toBeCloseTo(67.2);
    }
  });

  it('keeps the final % when it is higher than the estimate', () => {
    // 90% after 150 h; the pooled pace (100 % over 486 h) fills the last 18 h with less than the 10% the week went on to read.
    const input = buildPlanFitInput({ ...base, weekHistory: history([row(2, { percent: 5 }), row(1, { percent: 5 }), row(0, { percent: 100, pressureAt: iso(START + 150 * HOUR), pressurePercent: 90 })]) });
    expect(input.weeks[0]).toMatchObject({ demand: 100, estimated: false, floor: 100 });
  });

  it('starts the hidden time at a weekly-limit hit that came before the pressure point', () => {
    const input = buildPlanFitInput({
      ...base,
      weekHistory: history([row(2), row(1), row(0, { limitHits: [iso(START + 2 * DAY_MS)], percent: 100, pressureAt: iso(START + 3 * DAY_MS), pressurePercent: 91 })]),
    });
    // Observed: 2 + 7 + 7 days at 100 + 50 + 50 %: 200 / 384 h. The hit week is 5 days hidden.
    expect(input.weeks[0]!.hiddenHours).toBeCloseTo(5 * 24);
    expect(input.weeks[0]!.demand).toBeCloseTo(100 + 120 * 200 / 384);
  });

  it('counts the time before the subscription as hidden, and leaves it out of the pace', () => {
    const input = buildPlanFitInput({ ...base, subscriptionStart: START + 5 * DAY_MS, weekHistory: history([row(2, { percent: 50 }), row(1, { percent: 50 }), row(0, { percent: 40 })]) });
    // Week 0: 40% over its last 2 days. The pace is (40 + 50 + 50) / (48 + 168 + 168) h.
    const pace = 140 / 384;
    expect(input.weeks[0]!.hiddenHours).toBeCloseTo(120);
    expect(input.weeks[0]!.demand).toBeCloseTo(40 + 120 * pace);
    expect(input.weeks[1]!.demand).toBe(50);
  });

  it('counts the time before the oldest transcript as hidden in a week estimated from transcripts', () => {
    // Week 0's transcripts start on its day 6: its 10% comes from its last 2 days.
    const partial = row(0, { percent: 10, percentEstimated: true, source: 'estimated', transcriptsFrom: iso(START + 5 * DAY_MS) });
    const input = buildPlanFitInput({ ...base, weekHistory: history([row(2, { percent: 35 }), row(1, { percent: 35 }), partial]) });
    // The pace is (10 + 35 + 35) / (48 + 168 + 168) h.
    expect(input.weeks[0]!.hiddenHours).toBeCloseTo(120);
    expect(input.weeks[0]!.demand).toBeCloseTo(10 + 120 * 80 / 384);
    expect(input.weeks[1]!.demand).toBe(35);
  });

  it('leaves a week without observed time out of the pace', () => {
    // Subscribed at the very end of week 0, which reads 5%: only weeks 1 and 2 (50% over 168 h each) set the pace.
    const input = buildPlanFitInput({ ...base, subscriptionStart: START + WEEK_MS, weekHistory: history([row(2), row(1), row(0, { percent: 5 })]) });
    expect(input.weeks[0]!.demand).toBeCloseTo(5 + 168 * 50 / 168);
  });

  it('counts the rest of a 5-hour session capped inside the observed time as hidden', () => {
    const blocked = window(START + DAY_MS, { cappedAt: iso(START + DAY_MS + 3 * HOUR), capPercent: 100, peak: 100 });
    const input = buildPlanFitInput({ ...base, sessionWindows: [blocked], weekHistory: history([row(2), row(1), row(0)]) });
    expect(input.weeks[0]!.hiddenHours).toBeCloseTo(2);
    // Cap after the cutoff (the week stopped at 90% first) counts for nothing.
    const after = buildPlanFitInput({ ...base, sessionWindows: [blocked], weekHistory: history([row(2), row(1), row(0, { percent: 95, pressureAt: iso(START + HOUR), pressurePercent: 90 })]) });
    expect(after.weeks[0]!.hiddenHours).toBeCloseTo(167);
  });

  it('keeps the readings when the weeks hold too little observed time', () => {
    const input = buildPlanFitInput({ ...base, subscriptionStart: START + 3 * WEEK_MS, weekHistory: history([row(2), row(1), row(0)]) });
    expect(input.weeks.map(w => [w.demand, w.estimated, w.hiddenHours])).toEqual([[50, false, 168], [50, false, 168], [50, false, 168]]);
  });

  it('estimates the parts of the week in progress that ended at a restart, not the running one, without comparing them', () => {
    const from = START + 2 * WEEK_MS;
    const parts = [
      { end: iso(from + 3 * DAY_MS), percent: 20, plan: 'pro' as const, planPercent: 100, pressureAt: iso(from + DAY_MS), pressurePercent: 18, start: iso(from) },
      { end: iso(from + WEEK_MS), percent: 10, plan: 'max5' as const, planPercent: 10, start: iso(from + 3 * DAY_MS) },
    ];
    const input = buildPlanFitInput({ ...base, weekHistory: history([row(2, { inProgress: true, parts, percent: 30 }), row(1), row(0)]) });
    // The pace is the two finished weeks' alone: 50% over 168 h each.
    expect(input.thisWeekParts).toHaveLength(1);
    expect(input.thisWeekParts![0]!.demand).toBeCloseTo(18 + 48 * 100 / 336);
    expect(input.weeks).toHaveLength(2);
    expect(buildPlanFitInput({ ...base, weekHistory: history([row(1), row(0)]) }).thisWeekParts).toBeUndefined();
  });

  it('keeps each part\'s reading as its demand when the weeks hold too little observed time', () => {
    const restart = START + 3 * DAY_MS;
    const parts = [
      { end: iso(restart), percent: 20, plan: 'pro' as const, planPercent: 100, start: iso(START) },
      { end: iso(START + WEEK_MS), percent: 10, plan: 'max5' as const, planPercent: 10, start: iso(restart) },
    ];
    const input = buildPlanFitInput({ ...base, subscriptionStart: START + 3 * WEEK_MS, weekHistory: history([row(2), row(1), row(0, { parts, percent: 30 })]) });
    expect(input.weeks.find(w => w.parts)!.parts).toEqual([{ demand: 20 }, { demand: 10 }]);
  });

  describe('through a 2× usage offer', () => {
    const weekFrom = (i: number) => START + i * WEEK_MS;
    const offers = [{ from: weekFrom(2), multiplier: 2, to: weekFrom(3) }];
    const build = (rows: WeekRow[], extra: Partial<Parameters<typeof buildPlanFitInput>[0]> = {}) => buildPlanFitInput({ ...base, offers, weekHistory: history(rows), ...extra });

    it('keeps the % read of a week and gives the factor to the normal rate, on the weeks it touches only', () => {
      const input = build([row(2, { percent: 40 }), row(1), row(0)]);
      expect(input.offer).toBe(2);
      expect(input.weeks[2]).toMatchObject({ demand: 40, estimated: false, floor: 40, rate: 2 });
      expect(input.weeks.slice(0, 2).every(w => !('rate' in w))).toBe(true);
      expect(byPlan(input).max5.busiest).toBe(80);
      expect(byPlan(input).pro.busiest).toBe(400);
      expect('offer' in build([row(1), row(0)])).toBe(false);
    });

    it('takes the factor of a week half in it from its dollars, else from its time', () => {
      const half = [{ from: weekFrom(2) + WEEK_MS / 2, multiplier: 2, to: weekFrom(3) }];
      expect(build([row(2)], { offers: half }).weeks[0]!.rate).toBeCloseTo(4 / 3);
      // $30 before it and $10 in it, which weigh $35.
      const costBetween = (from: number, to: number) => (from <= weekFrom(2) + DAY_MS && to > weekFrom(2) + DAY_MS ? 30 : 0) + (from <= weekFrom(3) - DAY_MS && to > weekFrom(3) - DAY_MS ? 10 : 0);
      expect(build([row(2)], { costBetween, offers: half }).weeks[0]!.rate).toBeCloseTo(40 / 35);
      // Nothing spent in it: the week is at the normal rate.
      expect('rate' in build([row(2)], { offers: half, costBetween: (from, to) => (from <= weekFrom(2) && to > weekFrom(2) ? 30 : 0) }).weeks[0]!).toBe(false);
    });

    it('weighs the parts of a restarted week by their %', () => {
      const restart = weekFrom(2) + 3 * DAY_MS;
      const parts = [
        { end: iso(restart), percent: 30, plan: 'max5' as const, planPercent: 30, start: iso(weekFrom(2)) },
        { end: iso(weekFrom(3)), percent: 10, plan: 'max5' as const, planPercent: 10, start: iso(restart) },
      ];
      const [fit] = build([row(2, { parts, percent: 40 })], { offers: [{ ...offers[0]!, from: restart }] }).weeks;
      expect(fit!.rate).toBeCloseTo((30 + 2 * 10) / 40);
    });

    it('pools the typical pace at the normal rate and fills the hidden time of a week at its own', () => {
      const stopped = row(2, { percent: 100, pressureAt: iso(weekFrom(2) + 100 * HOUR), pressurePercent: 90 });
      const { demand } = build([stopped, row(1, { percent: 84 }), row(0, { percent: 84 })]).weeks[2]!;
      const pace = (84 + 84 + 2 * 90) / (168 + 168 + 100);
      expect(demand).toBeCloseTo(90 + 68 * pace / 2);
    });

    it('does the same for the 5-hour windows', () => {
      const calm = window(weekFrom(1) + DAY_MS);
      const inOffer = window(weekFrom(2) + DAY_MS);
      const stopped = window(weekFrom(2) + 2 * DAY_MS, { cappedAt: iso(weekFrom(2) + 2 * DAY_MS + 2 * HOUR), capPercent: 100, peak: 100 });
      const { sessions } = build([row(2), row(1)], { sessionWindows: [calm, inOffer, stopped] });
      expect(sessions.map(s => s.rate)).toEqual([undefined, 2, 2]);
      expect(sessions.map(s => s.floor)).toEqual([40, 40, 100]);
      expect(sessions[1]).toMatchObject({ demand: 40, estimated: false });
      expect(sessions[2]!.demand).toBeCloseTo(100 + 3 * ((40 + 2 * 40 + 2 * 100) / 12) / 2);
    });
  });

  it('budgets the weekly limit in dollars from the calibration', () => {
    expect(buildPlanFitInput({ ...base, calibrationK: 0.25, weekHistory: history([]) }).weeklyBudget).toBe(400);
    expect(buildPlanFitInput({ ...base, weekHistory: history([]) }).weeklyBudget).toBeUndefined();
    expect(buildPlanFitInput({ ...base, calibrationK: 0, weekHistory: history([]) }).weeklyBudget).toBeUndefined();
  });

  it('keeps the finished 5-hour windows with a peak that started in a kept week', () => {
    const input = buildPlanFitInput({
      ...base,
      weekHistory: history([row(0)]),
      sessionWindows: [
        window(START + DAY_MS, { inProgress: true }),
        window(START + 2 * DAY_MS),
        window(START + 3 * DAY_MS, { peak: undefined }),
        window(START - DAY_MS),
        window(START + 4 * DAY_MS, { peakEstimated: true, shifts: undefined }),
        // Starts in a week that has no percent.
        window(START + 8 * DAY_MS),
      ],
    });
    expect(input.sessions).toEqual([
      { demand: 40, estimated: false, floor: 40, hiddenHours: 0, hours: 5, pace: 'typical', plan: 'max5', shifts: { 'opus>sonnet': 0.1 }, start: iso(START + 2 * DAY_MS) },
      { demand: 40, estimated: true, floor: 40, hiddenHours: 0, hours: 5, pace: 'typical', plan: 'max5', shifts: {}, start: iso(START + 4 * DAY_MS) },
    ]);
  });

  it('converts the peak of a window taken on another plan', () => {
    const input = buildPlanFitInput({
      ...base,
      planHistory: [{ from: iso(START - 2 * WEEK_MS), plan: 'pro', source: 'manual' }, { from: iso(START + 3 * DAY_MS), plan: 'max5', source: 'manual' }],
      weekHistory: history([row(0)]),
      sessionWindows: [
        window(START + DAY_MS, { peak: 50 }),
        window(START + 4 * DAY_MS, { peak: 50 }),
      ],
    });
    // 50% on Pro is 10% on Max.
    expect(input.sessions.map(s => s.demand)).toEqual([10, 50]);
  });

  it('drops a window taken on Ultra, which has no 5-hour % on another plan', () => {
    const input = buildPlanFitInput({
      ...base,
      planHistory: [{ from: iso(START - 2 * WEEK_MS), plan: 'max20', source: 'manual' }, { from: iso(START + 3 * DAY_MS), plan: 'max5', source: 'manual' }],
      weekHistory: history([row(0)]),
      sessionWindows: [
        window(START + DAY_MS, { peak: 50 }),
        window(START + 4 * DAY_MS, { peak: 50 }),
      ],
    });
    expect(input.sessions.map(s => s.demand)).toEqual([50]);
  });

  describe('a window around an upgrade', () => {
    const planHistory: PlanPeriod[] = [{ from: iso(START - 2 * WEEK_MS), plan: 'pro', source: 'manual' }, { from: iso(START + 3 * DAY_MS), plan: 'max5', source: 'manual' }];
    const sessions = (windows: TestWindow[]) => buildPlanFitInput({ ...base, planHistory, sessionWindows: windows, weekHistory: history([row(0)]) }).sessions;

    it('takes the plan the window ended on, although it started before the change', () => {
      // Starts 10 minutes before the upgrade: the usage it read is on Max.
      expect(sessions([window(START + 3 * DAY_MS - 10 * 60_000, { peak: 50 })]).map(s => s.demand)).toEqual([50]);
    });

    it('carries the window\'s start and the plan it ended on', () => {
      const crossing = START + 3 * DAY_MS - 10 * 60_000;
      expect(sessions([window(START + DAY_MS), window(crossing)]).map(s => [s.start, s.plan])).toEqual([[iso(START + DAY_MS), 'pro'], [iso(crossing), 'max5']]);
    });

    it('converts the peak of an estimated window like a read one, from the plan it ran on', () => {
      // 50% of Pro is 10% of Max.
      expect(sessions([window(START + DAY_MS, { peak: 50, peakEstimated: true })]).map(s => s.demand)).toEqual([10]);
    });
  });

  describe('capped sessions', () => {
    const sessions = (windows: TestWindow[]) => buildPlanFitInput({ ...base, sessionWindows: windows, weekHistory: history([row(0)]) }).sessions;
    const calm = [window(START + DAY_MS, { peak: 20 }), window(START + 2 * DAY_MS, { peak: 20 })];
    const cap = (startMs: number, extra: Partial<TestWindow> = {}) => window(startMs, { cappedAt: iso(startMs + 2 * HOUR), capPercent: 100, peak: 100, ...extra });

    it('fills the time after the cap at the typical session pace', () => {
      // (20 + 20 + 100) % over (5 + 5 + 2) h; 3 h hidden.
      const [, , capped] = sessions([...calm, cap(START + 3 * DAY_MS)]);
      expect(capped!.demand).toBeCloseTo(100 + 3 * 140 / 12);
      expect(capped).toMatchObject({ estimated: true, floor: 100 });
    });

    it('carries the hours after the cap, 0 for a window that never capped', () => {
      const [, , capped, uncapped] = sessions([...calm, cap(START + 3 * DAY_MS), window(START + 4 * DAY_MS, { peak: 30 })]);
      expect(capped!.hiddenHours).toBe(3);
      expect(uncapped!.hiddenHours).toBe(0);
    });

    it('measures the hours from the first rate-limit hit, or from a cap at 100 %, to the window\'s end', () => {
      const hit = window(START + DAY_MS, { cappedAt: iso(START + DAY_MS + 4 * HOUR), capPercent: 100, limitHits: [iso(START + DAY_MS + 3 * HOUR), iso(START + DAY_MS + 4 * HOUR)], peak: 100 });
      const reading = window(START + 2 * DAY_MS, { cappedAt: iso(START + 2 * DAY_MS + 2 * HOUR), capPercent: 100, peak: 100 });
      const early = window(START + 3 * DAY_MS, { cappedAt: iso(START + 3 * DAY_MS + HOUR), capPercent: 96, peak: 99 });
      const both = window(START + 4 * DAY_MS, { cappedAt: iso(START + 4 * DAY_MS + HOUR), capPercent: 96, limitHits: [iso(START + 4 * DAY_MS + 4 * HOUR)], peak: 100 });
      const none = window(START + 5 * DAY_MS, { peak: 20 });
      expect(sessions([hit, reading, early, both, none]).map(s => s.ownBlocked)).toEqual([2, 3, undefined, 1, undefined]);
    });

    it('estimates the finished windows of the week in progress at the same pace, without comparing them', () => {
      const thisWeek = START + WEEK_MS;
      const input = buildPlanFitInput({
        ...base,
        sessionWindows: [...calm, cap(START + 3 * DAY_MS), cap(thisWeek + DAY_MS), window(thisWeek + 2 * DAY_MS, { inProgress: true })],
        weekHistory: history([row(1, { inProgress: true }), row(0)]),
      });
      // The pace stays (20 + 20 + 100) % over (5 + 5 + 2) h: this week's window has no say in it.
      expect(input.sessions.map(s => s.start)).toEqual([iso(START + DAY_MS), iso(START + 2 * DAY_MS), iso(START + 3 * DAY_MS)]);
      expect(input.thisWeekSessions).toHaveLength(1);
      expect(input.thisWeekSessions[0]).toMatchObject({ estimated: true, floor: 100, hiddenHours: 3, start: iso(thisWeek + DAY_MS) });
      expect(input.thisWeekSessions[0]!.demand).toBeCloseTo(100 + 3 * 140 / 12);
    });

    it('gives a window to the week it started in, at the reset included, and skips one without a peak', () => {
      const thisWeek = START + WEEK_MS;
      const input = buildPlanFitInput({
        ...base,
        sessionWindows: [...calm, cap(thisWeek - HOUR), cap(thisWeek), window(thisWeek + DAY_MS, { peak: undefined })],
        weekHistory: history([row(1, { inProgress: true }), row(0)]),
      });
      expect(input.sessions.map(s => s.start)).toContain(iso(thisWeek - HOUR));
      expect(input.thisWeekSessions.map(s => s.start)).toEqual([iso(thisWeek)]);
    });

    it('has no windows of the week in progress without one', () => {
      expect(buildPlanFitInput({ ...base, sessionWindows: [...calm, cap(START + WEEK_MS + DAY_MS)], weekHistory: history([row(0)]) }).thisWeekSessions).toEqual([]);
    });

    it('starts at the cap\'s own % when a reading at the threshold capped it', () => {
      const [, , capped] = sessions([...calm, cap(START + 3 * DAY_MS, { capPercent: 96, peak: 99 })]);
      // (20 + 20 + 96) / 12 h = 11.33 %/h.
      expect(capped!.demand).toBeCloseTo(96 + 3 * 136 / 12);
    });

    it('caps an estimated window at its hit', () => {
      const [, , capped] = sessions([...calm, cap(START + 3 * DAY_MS, { peak: 60, peakEstimated: true, source: 'estimated' })]);
      expect(capped!.demand).toBeGreaterThan(100);
      expect(capped!.floor).toBe(60);
    });

    it('keeps the peak when the windows hold too little observed time, and for a window that never capped', () => {
      expect(sessions([cap(START + DAY_MS)]).map(s => s.demand)).toEqual([100]);
      expect(sessions([...calm, window(START + 3 * DAY_MS, { peak: 30 })]).map(s => s.demand)).toEqual([20, 20, 30]);
    });

    describe('at its own pace', () => {
      // A capped window: 100% after 2 h, 3 h hidden. Its pool: uncapped windows whose first 2 h cost `early` dollars and their last 3 h `late`.
      const pool = (starts: number[], early: number, late: number) => starts.map(start => ({ early, late, start }));
      const spend = (rows: { early: number; late: number; start: number }[]) => (from: number, to: number) => rows.reduce((sum, { early, late, start }) => {
        const overlap = (a: number, b: number) => Math.max(0, Math.min(to, b) - Math.max(from, a)) / HOUR;
        return sum + overlap(start, start + 2 * HOUR) * early / 2 + overlap(start + 2 * HOUR, start + 5 * HOUR) * late / 3;
      }, 0);
      // Inside the week, after the pool.
      const capStart = START + 6 * DAY_MS + 12 * HOUR;
      const days = (n: number) => Array.from({ length: n }, (_, i) => START + (i + 1) * DAY_MS);
      const run = (rows: { early: number; late: number; start: number }[], windows: TestWindow[]) => buildPlanFitInput({
        ...base,
        costBetween: spend(rows),
        sessionWindows: windows,
        weekHistory: history([row(0)]),
      });
      // Five busy windows (20 $ in their first 2 h, 15 $ in the last 3 h) and a quiet one (2 $, 3 $): the busy ones slow to (75 / 15) / (100 / 10) = 0.5.
      const busy = [...pool(days(5), 20, 15), ...pool([START + 6 * DAY_MS], 2, 3)];
      const windows = busy.map(({ start }) => window(start, { peak: 30 }));

      it('slows the pace before the cap as the busiest uncapped sessions slow', () => {
        const input = run(busy, [...windows, cap(capStart)]);
        const capped = input.sessions.at(-1)!;
        // 100% in 2 h is 50 %/h, slowed to 25 %/h over 3 h hidden.
        expect(capped.demand).toBeCloseTo(100 + 3 * 25);
        expect(capped).toMatchObject({ estimated: true, floor: 100, pace: 'own' });
        expect(input.sessions.slice(0, -1).every(s => s.pace === 'typical' && s.demand === 30)).toBe(true);
      });

      it('never goes under the peak', () => {
        const input = run(busy, [...windows, cap(capStart, { capPercent: 90, peak: 200 })]);
        expect(input.sessions.at(-1)!.demand).toBe(200);
      });

      it('falls back to the typical pace with fewer than 5 busy sessions', () => {
        const few = busy.slice(1);
        const input = run(few, [...windows.slice(1), cap(capStart)]);
        const capped = input.sessions.at(-1)!;
        expect(capped.pace).toBe('typical');
        // (30 × 5 + 100) % over (5 × 5 + 2) h; 3 h hidden.
        expect(capped.demand).toBeCloseTo(100 + 3 * 250 / 27);
      });

      it('never counts a window without cost in the first hours as busy', () => {
        // 7 of the 9 windows spend nothing in their first 2 h, so the 75th percentile is 0: counting them would make 9 busy.
        const idle = [...pool([...days(5), START + 6 * DAY_MS, START + 6 * DAY_MS + 6 * HOUR], 0, 15), ...pool([START + DAY_MS + 6 * HOUR, START + 2 * DAY_MS + 6 * HOUR], 20, 15)];
        const input = run(idle, [...idle.map(({ start }) => window(start, { peak: 30 })), cap(capStart + 6 * HOUR)]);
        expect(input.sessions.at(-1)!.pace).toBe('typical');
      });

      it('leaves out the windows shorter than the observed time', () => {
        const short = windows.map((w, i) => i === 0 ? { ...w, end: iso(Date.parse(w.start) + HOUR) } : w);
        expect(run(busy, [...short, cap(capStart)]).sessions.at(-1)!.pace).toBe('typical');
      });

      it('ignores the capped windows of the pool', () => {
        const input = run(busy, [...windows.slice(0, 4), cap(days(5)[4]!), windows[5]!, cap(capStart)]);
        expect(input.sessions.at(-1)!.pace).toBe('typical');
      });

      it('falls back to the typical pace for a window capped at its start', () => {
        expect(run(busy, [...windows, cap(capStart, { cappedAt: iso(capStart) })]).sessions.at(-1)!.pace).toBe('typical');
      });

      it('gives the week in progress the same estimate from the compared weeks', () => {
        const thisWeek = START + WEEK_MS + DAY_MS;
        const input = buildPlanFitInput({
          ...base,
          costBetween: spend(busy),
          sessionWindows: [...windows, cap(thisWeek)],
          weekHistory: history([row(1, { inProgress: true }), row(0)]),
        });
        expect(input.thisWeekSessions[0]).toMatchObject({ pace: 'own' });
        expect(input.thisWeekSessions[0]!.demand).toBeCloseTo(175);
      });
    });

    it('uses the real end of a window cut short', () => {
      const short = window(START + 3 * DAY_MS, { cappedAt: iso(START + 3 * DAY_MS + HOUR), capPercent: 100, end: iso(START + 3 * DAY_MS + 2 * HOUR), peak: 100 });
      // (20 + 20 + 100) % over (5 + 5 + 1) h; 1 h hidden.
      expect(sessions([...calm, short])[2]!.demand).toBeCloseTo(100 + 140 / 11);
    });
  });
});
