import { describe, expect, it } from 'vitest';

import type { PlanFit, PlanFitInput } from '@/core/planFit';

import { evaluatePlans } from '@/core/planFit';
import { formatDay } from '@/dashboard/format';
import { alternativeText, blockedLine, cappedText, cardVerdict, chartBars, cutText, estimateText, heldBackText, hoursText, metaText, meterWidth, ratioPosition, ratioScale, ratioTicks, switchText, targetsOf, usageChange, usageText, valueText, withFrom } from '@/dashboard/plansData';

const week = (i: number, demand: number, extra = {}) => ({ cost: 100, demand, estimated: false, floor: demand, hiddenHours: 0, hours: 168, plans: ['max5' as const], shifts: {}, start: new Date(Date.UTC(2026, 6, 10 + 7 * i, 7)).toISOString(), ...extra });
const input: PlanFitInput = {
  plan: 'max5',
  sessions: Array.from({ length: 20 }, (_, i) => ({ demand: i === 7 ? 112 : 20 + i, estimated: false, floor: i === 7 ? 112 : 20 + i, hiddenHours: 0, hours: 5, pace: 'typical' as const, plan: 'max5' as const, shifts: {}, start: new Date(Date.UTC(2026, 6, 10, 7 + i)).toISOString() })),
  thisWeekSessions: [],
  weeks: [41, 55, 118, 62].map((demand, i) => week(i, demand, demand > 100 ? { estimated: true } : {})),
};
const fits = Object.fromEntries(evaluatePlans(input).map(f => [f.plan, f])) as Record<PlanFit['plan'], PlanFit>;
/** Ultra holds the sample's weeks; this is a plan that is more than they need. */
const big = { ...fits.max20, busiest: 29.5, busiestFloor: 29.5, typical: 14.625, typicalFloor: 14.625, verdict: 'tooBig' as const };

describe('verdict texts', () => {
  it('says how long a plan blocks you a month, and how much of it a typical week uses', () => {
    const fit = { ...fits.max5, typical: 61, typicalFloor: 61 };
    expect(cardVerdict({ ...fit, blockedPerMonth: 0 })).toEqual({ detail: 'A typical week uses 61% of it.', title: 'Never blocks you.' });
    expect(cardVerdict({ ...fit, blockedPerMonth: 0.5 }).title).toBe('Blocks you under 1 h a month.');
    expect(cardVerdict({ ...fit, blockedPerMonth: 1.4 }).title).toBe('Blocks you ≈ 1 h a month.');
    expect(cardVerdict({ ...fit, blockedPerMonth: 30, verdict: 'tight' }).title).toBe('Blocks you ≈ 30 h a month.');
    expect(cardVerdict({ ...fit, blockedPerMonth: 100, verdict: 'tooSmall' }).title).toBe('Blocks you ≈ 4 days a month.');
  });

  it('marks a typical week that is an estimate, rounded down', () => {
    expect(cardVerdict({ ...fits.max5, typical: 80.9, typicalFloor: 60 }).detail).toBe('A typical week uses ≈ 80% of it.');
  });

  it('says a plan is too big, with its busiest and typical weeks', () => {
    expect(cardVerdict(big)).toEqual({ detail: 'Your busiest week used only 29% of it; a typical week leaves 85% unused.', title: 'Too big.' });
  });

  it('never rounds a busiest week just under half up to 50%', () => {
    expect(cardVerdict({ ...big, busiest: 49.6, busiestFloor: 49.6 }).detail).toBe('Your busiest week used only 49% of it; a typical week leaves 85% unused.');
  });

  it('names the dearer plan that blocks under an hour, and the monthly difference', () => {
    expect(alternativeText(fits.max5, { ...fits.max20, blockedPerMonth: 0 })).toBe('Ultra never blocks you, for $100 more a month.');
    expect(alternativeText(fits.max5, { ...fits.max20, blockedPerMonth: 0.4 })).toBe('Ultra blocks you under 1 h a month, for $100 more a month.');
  });
});

describe('hoursText', () => {
  it('words the hours, up to 48 h, then in days', () => {
    expect([0, 0.2, 1, 1.4, 47.4, 47.6, 48, 100].map(hoursText)).toEqual(['never', 'under 1 h', '≈ 1 h', '≈ 1 h', '≈ 47 h', '≈ 48 h', '≈ 2 days', '≈ 4 days']);
  });
});

describe('heldBackText', () => {
  const on = (plans: PlanFit['plan'][]): PlanFitInput => ({ ...input, weeks: input.weeks.map(w => ({ ...w, plans })) });

  const note = 'Measured partly on a smaller plan whose limits you ran into: if you held back, expect to use more than this.';

  it('warns that weeks used on a cheaper plan are a minimum when one of them went over its limit', () => {
    expect(heldBackText(fits.max5, on(['pro']), 0)).toBe(note);
    // Only the third week, 118% of Max, went over it.
    expect(heldBackText(fits.max20, on(['max5', 'max20']), 0)).toBe(note);
  });

  it('says nothing when the weeks were used on the best plan, or the weeks on a smaller plan stayed under its limit', () => {
    expect(heldBackText(fits.max5, on(['max5']), 0)).toBeUndefined();
    // Only the 41% week was on Max; the 118% one was on Ultra.
    const mixed = { ...input, weeks: input.weeks.map((w, i) => ({ ...w, plans: [i === 0 ? 'max5' as const : 'max20' as const] })) };
    expect(heldBackText(fits.max20, mixed, 0)).toBeUndefined();
  });

  it('judges the % a week in a usage offer read, not the one at the normal rate', () => {
    // Read 60% then 100% of Pro, in % of Max; both are over Pro's normal limit.
    const read = (percent: number) => ({ ...input, weeks: [week(0, percent / 5, { plans: ['pro'], rate: 2 }), week(1, 5), week(2, 5)] });
    expect(heldBackText(fits.max5, read(60), 0)).toBeUndefined();
    expect(heldBackText(fits.max5, read(100), 0)).toBe(note);
  });

  it('follows the share of Opus work moved to Sonnet', () => {
    const shifted = { ...input, weeks: input.weeks.map(w => ({ ...w, plans: ['max5' as const], shifts: { 'opus>sonnet': 0.5 } })) };
    expect(heldBackText(fits.max20, shifted, 0)).toBe(note);
    // 118% × 0.5 stays under the limit.
    expect(heldBackText(fits.max20, shifted, 1)).toBeUndefined();
  });
});

describe('switchText', () => {
  it('tags the current plan', () => {
    expect(switchText(fits.max5, fits.max5)).toEqual({ tag: 'your plan' });
  });

  it('says what switching does to the monthly bill', () => {
    expect(switchText(fits.pro, fits.max5)).toEqual({ action: { after: ' / month', amount: '$80', before: 'Saves ' }, tag: 'switch from Max' });
    expect(switchText(fits.max20, fits.max5)).toEqual({ action: { after: ' more / month', amount: '$100', before: 'Costs ' }, tag: 'switch from Max' });
  });
});

describe('chartBars', () => {
  it('draws each week on the chosen plan, cut at the chart top', () => {
    const bars = chartBars(input, 'pro', 0, 'UTC');
    expect(bars.map(b => b.label)).toEqual(['205%', '275%', '590%', '310%']);
    expect(bars.every(b => b.over && b.height === 100)).toBe(true);
    const own = chartBars(input, 'max5', 0, 'UTC');
    expect(own.map(b => b.over)).toEqual([false, false, true, false]);
    expect(own[0]!.height).toBeCloseTo(41 / 150 * 100);
  });

  it('marks an estimated week unless it is over the limit, and follows the share', () => {
    expect(chartBars(input, 'max5', 0, 'UTC')[2]).toMatchObject({ estimated: false, over: true });
    const weeks = [week(0, 60, { estimated: true, shifts: { 'opus>sonnet': 0.5 } }), week(1, 60), week(2, 60)];
    const moved = chartBars({ plan: 'max5', sessions: [], thisWeekSessions: [], weeks }, 'max5', 1, 'UTC');
    expect(moved[0]).toMatchObject({ estimated: true, label: '30%' });
    expect(moved[0]!.tip).toContain('Estimated');
  });

  it('splits a bar with hidden time into its minimum and the estimate, and says so in the tooltip', () => {
    const weeks = [week(0, 190, { estimated: true, floor: 71.5, hiddenHours: 120 }), week(1, 60), week(2, 60)];
    const [capped, plain] = chartBars({ plan: 'pro', sessions: [], thisWeekSessions: [], weeks }, 'pro', 0, 'UTC');
    expect(capped).toMatchObject({ label: '≈190%', over: true });
    expect(capped!.height).toBe(100);
    expect(capped!.floorHeight).toBeCloseTo(71.5 / 150 * 100);
    expect(capped!.tip).toBe('≈ 190% of Pro, over the limit\nAt least 72% read · 5 days hidden');
    expect(plain!.floorHeight).toBeUndefined();
    expect(plain!.tip).not.toContain('hidden');
  });

  it('draws a week in a usage offer at the normal rate, and calls no % of it read', () => {
    const weeks = [week(0, 40, { rate: 2 }), week(1, 60, { estimated: true, floor: 50, hiddenHours: 36, rate: 2 }), week(2, 60)];
    const [plain, stopped] = chartBars({ plan: 'max5', sessions: [], thisWeekSessions: [], weeks }, 'max5', 0, 'UTC');
    expect(plain).toMatchObject({ label: '80%', over: false, tip: '80% of Max' });
    expect(stopped!.tip).toBe('≈ 120% of Max, over the limit\nAt least 100% · 1.5 days hidden');
  });

  it('converts the minimum with the estimate when the chart shows another plan', () => {
    const weeks = [week(0, 40, { estimated: true, floor: 20, hiddenHours: 36 }), week(1, 60), week(2, 60)];
    const [bar] = chartBars({ plan: 'max5', sessions: [], thisWeekSessions: [], weeks }, 'max20', 0, 'UTC');
    expect(bar).toMatchObject({ label: '≈20%' });
    expect(bar!.floorHeight).toBeCloseTo(10 / 150 * 100);
    expect(bar!.tip).toContain('At least 10% read · 1.5 days hidden');
  });
});

describe('estimateText', () => {
  it('puts ≈ on an estimate above its minimum, with the minimum under it', () => {
    expect(estimateText(190, 71.5)).toEqual({ main: '≈ 190%', minimum: 'at least 72%' });
  });

  it('is the plain % when the estimate is the minimum at the displayed precision', () => {
    expect(estimateText(62, 62)).toEqual({ main: '62%' });
    expect(estimateText(62.2, 62)).toEqual({ main: '62%' });
  });

  it('marks the numbers of the verdicts that are estimates', () => {
    expect(cardVerdict({ ...big, busiest: 80, busiestFloor: 60 }).detail).toContain('only ≈ 80% of it');
    expect(cardVerdict({ ...big, busiestFloor: 20 }).detail).toContain('only ≈ 29% of it');
  });
});

describe('small texts', () => {
  it('words the API value', () => {
    expect(valueText(12.6)).toBe('≈ 13×');
    expect(valueText(undefined)).toBe('–');
  });
});

describe('card bars and the ratio scale', () => {
  const check = (advertised: number, high?: number) => ({ advertised, from: 'pro' as const, measured: high === undefined ? undefined : { fromWeeks: 3, high, low: 1, toWeeks: 3, value: 2 }, to: 'max5' as const });

  it('draws a card bar over 0 to 200% of the limit', () => {
    expect(meterWidth(50)).toBe('25%');
    expect(meterWidth(100)).toBe('50%');
    expect(meterWidth(312)).toBe('100%');
  });

  it('scales the ratios to the next multiple of 4 above the largest, so every tick is whole', () => {
    expect(ratioScale([check(2)])).toBe(4);
    expect(ratioScale([check(5, 5.4), check(2)])).toBe(8);
    expect(ratioScale([check(10)])).toBe(12);
    expect(ratioTicks(12)).toEqual(['0×', '3×', '6×', '9×', '12×']);
    expect(ratioPosition(3, 12)).toBe('25%');
    expect(ratioPosition(20, 12)).toBe('100%');
  });

  it('gives each chart bar its first day', () => {
    expect(chartBars(input, 'max5', 0, 'UTC')[0]!.date).toBe(formatDay('2026-07-10'));
  });
});

describe('what-if', () => {
  it('offers every model but the source as the target, and moves the target off a source picked as the same', () => {
    expect(targetsOf('opus')).toEqual(['sonnet', 'haiku', 'fable']);
    expect(targetsOf('fable')).toEqual(['opus', 'sonnet', 'haiku']);
    const state = { from: 'opus' as const, share: '0.5' as const, to: 'sonnet' as const };
    expect(withFrom(state, 'haiku')).toEqual({ from: 'haiku', share: '0.5', to: 'sonnet' });
    expect(withFrom(state, 'sonnet')).toEqual({ from: 'sonnet', share: '0.5', to: 'opus' });
    expect(withFrom({ ...state, from: 'sonnet', to: 'haiku' }, 'haiku')).toEqual({ from: 'haiku', share: '0.5', to: 'sonnet' });
  });

  it('averages the change in usage over the weeks, the bigger ones counting more', () => {
    const weeks = [week(0, 100, { shifts: { 'opus>sonnet': 0.4 } }), week(1, 300, { shifts: { 'opus>sonnet': 0.2 } }), week(2, 100)];
    const moved = { ...input, weeks };
    expect(usageChange(moved, 1, 'opus>sonnet')).toBeCloseTo(-(40 + 60) / 500);
    expect(usageChange(moved, 0.5, 'opus>sonnet')).toBeCloseTo(-(40 + 60) / 500 / 2);
    expect(usageChange(moved, 1, 'sonnet>opus')).toBeCloseTo(0);
    expect(usageChange({ ...input, weeks: [] }, 1, 'opus>sonnet')).toBe(0);
    // A week in a usage offer has the size it has at the normal rate.
    expect(usageChange({ ...input, weeks: [{ ...weeks[0]!, demand: 50, rate: 2 }, ...weeks.slice(1)] }, 1, 'opus>sonnet')).toBeCloseTo(-(40 + 60) / 500);
  });

  it('words the usage, empty with nothing moved, with a minus sign and a plus sign', () => {
    expect(usageText(0, -0.3)).toBe('');
    expect(usageText(1, -0.3)).toBe('Usage −30%');
    expect(usageText(0.5, 1.4)).toBe('Usage +140%');
    expect(usageText(0.25, 0.001)).toBe('Usage 0%');
  });
});

describe('plan rows', () => {
  it('words the blocked time of a phone row', () => {
    expect(blockedLine(0)).toBe('Never blocks you');
    expect(blockedLine(0.4)).toBe('Blocked under 1 h a month');
    expect(blockedLine(100)).toBe('Blocked ≈ 4 days a month');
  });

  it('words the weeks cut short and the windows capped, or the lack of a 5-hour limit', () => {
    expect(cutText({ ...fits.max5, weeksCut: 2 }, 10)).toBe('2 of 10');
    expect(cappedText({ ...fits.max5, sessionsCapped: 1 }, 179)).toBe('1 of 179');
    expect(cappedText({ ...fits.max5, sessionsCapped: undefined }, 179)).toBe('no limit');
  });

  it('puts the busiest week, the weeks cut and the windows capped on one line', () => {
    const fit = { ...fits.max5, busiest: 100, busiestFloor: 100, weeksCut: 2 };
    expect(metaText({ ...fit, sessionsCapped: 1 }, 10)).toBe('Busiest week 100% · 2 of 10 weeks cut short · 1 session capped');
    expect(metaText({ ...fit, busiest: 582, busiestFloor: 400, sessionsCapped: 132 }, 10)).toBe('Busiest week ≈ 582% · 2 of 10 weeks cut short · 132 sessions capped');
    expect(metaText({ ...fit, sessionsCapped: undefined }, 10)).toBe('Busiest week 100% · 2 of 10 weeks cut short · no 5-hour limit');
  });
});
