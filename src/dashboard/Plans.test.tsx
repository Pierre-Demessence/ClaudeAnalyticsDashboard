import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { MultiplierCheck } from '@/core/multipliers';
import type { PlanFitInput } from '@/core/planFit';
import type { Summary } from '@/dashboard/api';

import { buildSummary } from '@/core/summary';
import { Plans } from '@/dashboard/Plans';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.parse('2026-10-03T12:00:00Z');

/** The design's sample: Max with one week (7 Aug) and two sessions over the limit. */
const percents = [41, 55, 63, 47, 118, 72, 58, 66, 49, 84, 62, 77];
const peaks = [12, 35, 48, 22, 64, 71, 18, 55, 112, 41, 29, 66, 38, 52, 24, 77, 45, 33, 60, 19, 88, 43, 27, 104, 58, 36, 50, 31, 69, 40];
const planFit: PlanFitInput = {
  plan: 'max5',
  sessions: peaks.map((demand, i) => ({ demand, estimated: false, floor: demand, hiddenHours: 0, pace: 'typical' as const, plan: 'max5' as const, shift: 0.3, start: new Date(Date.UTC(2026, 6, 10, 7 + i)).toISOString() })),
  thisWeekSessions: [],
  weeklyBudget: 480,
  weeks: percents.map((demand, i) => ({
    cost: demand * 4.8,
    demand,
    estimated: demand > 100,
    floor: demand,
    hiddenHours: 0,
    plans: ['max5'],
    shift: 0.3,
    start: new Date(Date.UTC(2026, 6, 10 + 7 * i, 7)).toISOString(),
  })),
};
const multipliers: MultiplierCheck[] = [
  { advertised: 5, from: 'pro', measured: { fromWeeks: 6, high: 5.4, low: 3.9, toWeeks: 6, value: 4.6 }, to: 'max5' },
  { advertised: 2, from: 'max5', to: 'max20' },
];

function summary(extra: Partial<Summary> = {}): Summary {
  return { ...buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [], snapshots: [], timeZone: 'UTC' }), status: {}, ...extra };
}

const full = () => summary({ multipliers, plan: 'max5', planFit });
/** No week over the limit, so Ultra is too big and Max, over in two sessions, is the best plan. */
function held(weekExtra: Partial<PlanFitInput['weeks'][number]> = {}) {
  return summary({
    multipliers,
    plan: 'max5',
    planFit: { ...planFit, weeks: planFit.weeks.map(w => ({ ...w, ...w.demand > 100 ? { demand: 98, estimated: false, floor: 98 } : {}, ...weekExtra })) },
  });
}
const renderTab = (data: Summary) => render(<TipProvider><Plans summary={data} /></TipProvider>);
const card = (name: string) => screen.getByRole('heading', { name }).closest('section, article') as HTMLElement;

describe('plans tab', () => {
  afterEach(cleanup);

  it('asks for more weeks before comparing', () => {
    renderTab(summary({ planFit: { ...planFit, weeks: planFit.weeks.slice(0, 2) } }));
    expect(screen.getByText('Plan comparison needs 3 completed weeks.')).toBeTruthy();
    expect(screen.getByRole('img', { name: '2 of 3 weeks collected' })).toBeTruthy();
    expect(screen.queryByText(/Best plan/)).toBeNull();
  });

  it('names the best plan with its verdict, and only that plan', () => {
    renderTab(held());
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('Max')).toBeTruthy();
    expect(within(best).getByText('your current plan')).toBeTruthy();
    expect(within(best).getByText('Close.')).toBeTruthy();
    expect(best.textContent).toContain('Over the limit in 2 of 30 sessions');
    expect(best.textContent).not.toMatch(/Pro|Ultra/);
  });

  it('recommends Ultra when its weekly limit holds the week that Max does not', () => {
    renderTab(full());
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('Ultra')).toBeTruthy();
    expect(within(best).getByText('switch from Max')).toBeTruthy();
    expect(within(best).getByText('Fits every week and session.')).toBeTruthy();
    expect(card('Max').textContent).toContain('Over the limit in 1 of 12 weeks and 2 of 30 sessions');
  });

  it('warns on the best plan that weeks used on a smaller plan that held them are a minimum, naming no plan', () => {
    renderTab(held({ plans: ['pro'] }));
    const best = card('Best plan for your last 12 weeks');
    expect(best.textContent).toContain('Measured on a smaller plan whose limits you ran into');
    expect(best.textContent).not.toMatch(/Pro|Ultra/);
  });

  it('says nothing of a smaller plan when the weeks were used on the best one', () => {
    renderTab(held());
    expect(card('Best plan for your last 12 weeks').textContent).not.toContain('smaller plan');
  });

  it('gives each plan a verdict with its own title', () => {
    renderTab(held());
    expect(within(card('Pro')).getByText('Too small.')).toBeTruthy();
    expect(within(card('Max')).getByText('Close.')).toBeTruthy();
    expect(within(card('Ultra')).getByText('Too big.')).toBeTruthy();
    expect(within(card('Max')).getByText('current')).toBeTruthy();
    expect(within(card('Ultra')).getByText('$200 / month')).toBeTruthy();
  });

  it('recommends the smallest plan that holds the weeks with room to grow, not as too big', () => {
    const scale = (d: number) => d * 0.4;
    const light: PlanFitInput = {
      ...planFit,
      sessions: planFit.sessions.map(s => ({ ...s, demand: scale(s.demand), floor: scale(s.floor) })),
      weeks: planFit.weeks.map(w => ({ ...w, demand: scale(w.demand), floor: scale(w.floor) })),
    };
    renderTab(summary({ multipliers, plan: 'max5', planFit: light }));
    expect(within(card('Best plan for your last 12 weeks')).getByText('Fits, with room to grow.')).toBeTruthy();
    expect(within(card('Max')).getByText('Fits, with room to grow.')).toBeTruthy();
    expect(within(card('Pro')).getByText('Too small.')).toBeTruthy();
    expect(within(card('Ultra')).getByText('Too big.')).toBeTruthy();
  });

  it('re-prices the whole tab when Opus work moves to Sonnet', () => {
    renderTab(full());
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('All Opus work on Sonnet')).toBeTruthy();
    expect(within(best).getByText('Fits every week and session.')).toBeTruthy();
    expect(within(card('Max')).getByText('Fits every week and session.')).toBeTruthy();
    expect(within(card('Max')).getByText('0 of 12')).toBeTruthy();
  });

  it('suggests a cheaper plan with what switching saves', () => {
    const light: PlanFitInput = { ...planFit, plan: 'max20', sessions: [], weeks: planFit.weeks.map(w => ({ ...w, demand: w.demand / 4, floor: w.demand / 4 })) };
    renderTab(summary({ multipliers, plan: 'max20', planFit: light }));
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('Max')).toBeTruthy();
    expect(within(best).getByText('switch from Ultra')).toBeTruthy();
    expect(best.querySelector('.fit-action')!.textContent).toBe('Saves $100 / month');
  });

  it('draws the weeks on the chosen plan, hatching and flagging the ones over the limit', () => {
    renderTab(full());
    const chart = card('Each past week on');
    expect(chart.querySelectorAll('.wk-bar.hit')).toHaveLength(1);
    fireEvent.click(within(chart).getByRole('button', { name: 'Pro' }));
    expect(within(chart).getByText('590%')).toBeTruthy();
    expect(chart.querySelectorAll('.wk-bar.hit')).toHaveLength(12);
    fireEvent.click(within(chart).getByRole('button', { name: 'Ultra' }));
    expect(chart.querySelectorAll('.wk-bar.hit')).toHaveLength(0);
  });

  it('shows an estimate with its minimum on the cards, and draws it solid up to the minimum', () => {
    // One capped week read 80%, and its 3.5 hidden days fill it to 160%.
    const weeks = planFit.weeks.map((w, i) => (i === 4 ? { ...w, demand: 160, estimated: true, floor: 80, hiddenHours: 84 } : w));
    renderTab(summary({ multipliers, plan: 'max5', planFit: { ...planFit, weeks } }));
    const max5 = card('Max');
    expect(within(max5).getByText('≈ 160%')).toBeTruthy();
    // The busiest week took at least as much as the highest minimum (84%, the 10th week).
    expect(within(max5).getByText('at least 84%')).toBeTruthy();
    expect(max5.querySelectorAll('.plan-bar-floor')).toHaveLength(1);
    // The typical week is the median of the others, which the hidden week does not move.
    expect(max5.querySelectorAll('.fit-minimum')).toHaveLength(1);
    const chart = card('Each past week on');
    expect(chart.querySelectorAll('.fit-bar-floor')).toHaveLength(1);
    expect(within(chart).getByText('≈160%')).toBeTruthy();
    expect(within(chart).getByRole('button', { name: 'About the estimates' })).toBeTruthy();
  });

  it('marks the limit on each bar at half its length, and cuts the bars at twice the limit', () => {
    renderTab(held());
    for (const name of ['Pro', 'Max', 'Ultra'])
      expect(card(name).querySelectorAll('.plan-limit')).toHaveLength(2);
    // Pro's typical week is far over: its bar is hatched red and full.
    expect((card('Pro').querySelector('.plan-bar.over') as HTMLElement).style.width).toBe('100%');
    expect((card('Ultra').querySelector('.plan-bar') as HTMLElement).style.width).not.toBe('100%');
  });

  it('outlines the current plan and bolds the amount a switch changes', () => {
    renderTab(full());
    expect(card('Max').className).toContain('current');
    expect(card('Pro').className).not.toContain('current');
    expect(card('Best plan for your last 12 weeks').querySelector('.fit-action strong')!.textContent).toBe('$100');
  });

  it('lists in the chart legend only the bars it draws', () => {
    renderTab(held());
    const chart = card('Each past week on');
    expect(chart.querySelector('.legend')!.textContent).toContain('fits the plan');
    expect(chart.querySelector('.legend')!.textContent).not.toContain('over the limit');
    fireEvent.click(within(chart).getByRole('button', { name: 'Pro' }));
    expect(chart.querySelector('.legend')!.textContent).toContain('over the limit (cut at 150%)');
  });

  it('shows the measured multiplier, or says it is not measured', () => {
    renderTab(full());
    const trust = card('How far to trust the conversions');
    expect(trust.textContent).toContain('measured 4.6× (3.9×–5.4×)');
    expect(trust.textContent).toContain('advertised 5×; 6 weeks on Pro, 6 on Max');
    expect(within(trust).getByText('not measured')).toBeTruthy();
    expect(trust.textContent).toContain('advertised 2× is used');
    // One scale for both rows, with whole ticks: the next multiple of 4 above the largest ratio, 5.4×.
    expect(trust.querySelector('.mult-scale')!.textContent).toBe('0×2×4×6×8×');
    fireEvent.focus(within(trust).getByRole('button', { name: 'About the conversions' }));
    expect(screen.getByRole('tooltip').textContent).toContain('Anthropic advertises 5× and 10× Pro\'s weekly usage');
  });
});
