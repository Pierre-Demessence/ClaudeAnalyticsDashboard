import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import type { MultiplierCheck } from '@/core/multipliers';
import type { PlanFitInput } from '@/core/planFit';
import type { Summary } from '@/dashboard/api';
import type { ShareKey } from '@/dashboard/plansData';

import { buildSummary } from '@/core/summary';
import { Plans } from '@/dashboard/Plans';
import { TipProvider } from '@/dashboard/Tip';
import { TitleRow } from '@/dashboard/TitleRow';

const NOW = Date.parse('2026-10-03T12:00:00Z');

/** The design's sample: Max with one week (7 Aug) and two sessions over the limit. */
const percents = [41, 55, 63, 47, 118, 72, 58, 66, 49, 84, 62, 77];
const peaks = [12, 35, 48, 22, 64, 71, 18, 55, 112, 41, 29, 66, 38, 52, 24, 77, 45, 33, 60, 19, 88, 43, 27, 104, 58, 36, 50, 31, 69, 40];
const planFit: PlanFitInput = {
  plan: 'max5',
  sessions: peaks.map((demand, i) => ({ demand, estimated: false, floor: demand, hiddenHours: 0, hours: 5, pace: 'typical' as const, plan: 'max5' as const, shifts: { 'opus>sonnet': 0.3 }, start: new Date(Date.UTC(2026, 6, 10, 7 + i)).toISOString() })),
  thisWeekSessions: [],
  weeklyBudget: 480,
  weeks: percents.map((demand, i) => ({
    cost: demand * 4.8,
    demand,
    estimated: demand > 100,
    floor: demand,
    hiddenHours: 0,
    hours: 168,
    plans: ['max5'],
    shifts: { 'opus>sonnet': 0.3 },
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
/** No week over the limit, so Ultra is too big and Max, with two sessions capped, is the best plan. */
function held(weekExtra: Partial<PlanFitInput['weeks'][number]> = {}) {
  return summary({
    multipliers,
    plan: 'max5',
    planFit: { ...planFit, weeks: planFit.weeks.map(w => ({ ...w, ...w.demand > 100 ? { demand: 98, estimated: false, floor: 98 } : {}, ...weekExtra })) },
  });
}
/** The tab as App wires it: the what-if state is shared by the title row (wide window) and the tab (phone). */
function Harness({ data, phone }: { data: Summary; phone: boolean }) {
  const [shareKey, setShareKey] = useState<ShareKey>('0');
  return (
    <TipProvider>
      {!phone && <TitleRow busy={false} onRefresh={() => {}} onShareKeyChange={setShareKey} shareKey={shareKey} summary={data} tab="plans" />}
      <Plans onShareKeyChange={setShareKey} phone={phone} shareKey={shareKey} summary={data} />
    </TipProvider>
  );
}
const renderTab = (data: Summary, phone = false) => render(<Harness data={data} phone={phone} />);
const card = (name: string) => screen.getByRole('heading', { name }).closest('section, article') as HTMLElement;

describe('plans tab', () => {
  afterEach(cleanup);

  it('asks for more weeks before comparing', () => {
    renderTab(summary({ planFit: { ...planFit, weeks: planFit.weeks.slice(0, 2) } }));
    expect(screen.getByText('Plan comparison needs 3 completed weeks.')).toBeTruthy();
    expect(screen.getByRole('img', { name: '2 of 3 weeks collected' })).toBeTruthy();
    expect(screen.queryByText(/Best plan/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Share of Opus work moved to Sonnet' })).toBeNull();
  });

  it('names the best plan and only that plan, with how long it blocks you', () => {
    renderTab(held());
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('Max')).toBeTruthy();
    expect(within(best).getByText('your current plan')).toBeTruthy();
    expect(within(best).getByText('Blocks you under 1 h a month.')).toBeTruthy();
    expect(best.textContent).toContain('A typical week uses 62% of it.');
    expect(best.textContent).not.toMatch(/Pro|Ultra/);
  });

  it('recommends the cheapest plan that fits, and names the dearer one that never blocks you', () => {
    renderTab(full());
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('Max')).toBeTruthy();
    expect(within(best).getByText('Blocks you ≈ 10 h a month.')).toBeTruthy();
    expect(within(best).getByText('Ultra never blocks you, for $100 more a month.')).toBeTruthy();
    expect(within(card('Ultra')).getByText('Never blocks you.')).toBeTruthy();
    // One week cut short (118%), two windows capped, ≈ 10 h a month in all.
    const facts = card('Max').textContent!;
    expect(facts).toContain('Blocked a month≈ 10 h');
    expect(facts).toContain('Weeks cut short1 of 12');
    expect(facts).toContain('5-hour capped2 of 30');
    expect(card('Ultra').textContent).toContain('5-hour cappedno limit');
  });

  it('says on the best plan when no plan fits and the one that blocks least is named', () => {
    const scale = (d: number) => d * 4;
    const heavy: PlanFitInput = {
      ...planFit,
      sessions: planFit.sessions.map(s => ({ ...s, demand: scale(s.demand), floor: scale(s.floor) })),
      weeks: planFit.weeks.map(w => ({ ...w, demand: scale(w.demand), floor: scale(w.floor) })),
    };
    renderTab(summary({ multipliers, plan: 'max5', planFit: heavy }));
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('Ultra')).toBeTruthy();
    expect(best.textContent).toMatch(/Blocks you ≈ \d+ days a month\./);
  });

  it('warns on the best plan that weeks used on a smaller plan that held them are a minimum, naming no plan', () => {
    renderTab(held({ plans: ['pro'] }));
    const best = card('Best plan for your last 12 weeks');
    expect(best.textContent).toContain('Measured partly on a smaller plan whose limits you ran into');
    expect(best.textContent).not.toMatch(/Pro|Ultra/);
  });

  it('says nothing of a smaller plan when the weeks were used on the best one', () => {
    renderTab(held());
    expect(card('Best plan for your last 12 weeks').textContent).not.toContain('smaller plan');
  });

  it('gives each plan a verdict with its own title', () => {
    renderTab(held());
    expect(within(card('Pro')).getByText(/^Blocks you ≈ \d+ days a month\.$/)).toBeTruthy();
    expect(within(card('Max')).getByText('Blocks you under 1 h a month.')).toBeTruthy();
    expect(within(card('Ultra')).getByText('Too big.')).toBeTruthy();
    expect(within(card('Max')).getByText('current')).toBeTruthy();
    expect(within(card('Ultra')).getByText('$200 / month')).toBeTruthy();
  });

  it('recommends the smallest plan that holds the weeks, not as too big', () => {
    const scale = (d: number) => d * 0.4;
    const light: PlanFitInput = {
      ...planFit,
      sessions: planFit.sessions.map(s => ({ ...s, demand: scale(s.demand), floor: scale(s.floor) })),
      weeks: planFit.weeks.map(w => ({ ...w, demand: scale(w.demand), floor: scale(w.floor) })),
    };
    renderTab(summary({ multipliers, plan: 'max5', planFit: light }));
    expect(card('Best plan for your last 12 weeks').textContent).not.toContain('Too big.');
    expect(within(card('Max')).getByText('Never blocks you.')).toBeTruthy();
    expect(within(card('Pro')).getByText(/days a month\.$/)).toBeTruthy();
    expect(within(card('Ultra')).getByText('Too big.')).toBeTruthy();
  });

  it('re-prices the whole tab when Opus work moves to Sonnet', () => {
    renderTab(full());
    fireEvent.click(within(screen.getByRole('group', { name: 'Share of Opus work moved to Sonnet' })).getByRole('button', { name: 'All' }));
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('All Opus work on Sonnet')).toBeTruthy();
    expect(within(card('Max')).getByText('Never blocks you.')).toBeTruthy();
    expect(within(card('Max')).getByText('0 of 12')).toBeTruthy();
  });

  it('has no card for the what-if: its toggle is in the title row and moves the whole tab', () => {
    renderTab(full());
    expect(screen.queryByRole('heading', { name: 'What if Opus ran on Sonnet?' })).toBeNull();
    const toggle = screen.getByRole('group', { name: 'Share of Opus work moved to Sonnet' });
    expect(toggle.closest('.title-row')).toBeTruthy();
    expect(toggle.closest('.card')).toBeNull();
    expect(within(toggle).getAllByRole('button').map(b => b.textContent)).toEqual(['None', '25%', '50%', 'All']);
    expect(within(toggle).getByRole('button', { name: 'None' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'About the what-if' })).toBeTruthy();
    expect(within(card('Max')).getByText('1 of 12')).toBeTruthy();
    fireEvent.click(within(toggle).getByRole('button', { name: '50%' }));
    expect(within(toggle).getByRole('button', { name: '50%' }).getAttribute('aria-pressed')).toBe('true');
    expect(within(card('Best plan for your last 12 weeks')).getByText('50% of Opus work on Sonnet')).toBeTruthy();
    fireEvent.click(within(toggle).getByRole('button', { name: 'All' }));
    expect(within(card('Max')).getByText('0 of 12')).toBeTruthy();
  });

  it('puts the what-if at the top of the tab on a phone, not in a title row', () => {
    renderTab(full(), true);
    const toggle = screen.getByRole('group', { name: 'Share of Opus work moved to Sonnet' });
    expect(toggle.closest('.title-row')).toBeNull();
    expect(toggle.closest('.card')).toBeNull();
    fireEvent.click(within(toggle).getByRole('button', { name: 'All' }));
    expect(within(card('Best plan for your last 12 weeks')).getByText('All Opus work on Sonnet')).toBeTruthy();
  });

  it('gives the best plan the whole row', () => {
    renderTab(full());
    expect(card('Best plan for your last 12 weeks').closest('.card-cell')!.className).toContain('span-12');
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

  it('shows the reading, not the estimate, on the plan a week ran on', () => {
    const weeks = planFit.weeks.map((w, i) => (i === 4 ? { ...w, demand: 160, estimated: true, floor: 80, hiddenHours: 84 } : w));
    renderTab(summary({ multipliers, plan: 'max5', planFit: { ...planFit, weeks } }));
    expect(within(card('Max')).queryByText('≈ 160%')).toBeNull();
    // The week of 160% of Max is 800% of Pro.
    expect(within(card('Pro')).getByText('≈ 800%')).toBeTruthy();
  });

  it('shows an estimate with its minimum on the cards, and draws it solid up to the minimum', () => {
    // One capped week of another plan read 80% of Max, and its 3.5 hidden days fill it to 160%.
    const weeks = planFit.weeks.map((w, i) => (i === 4 ? { ...w, demand: 160, estimated: true, floor: 80, hiddenHours: 84, plans: ['pro' as const] } : w));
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
    // A bar's tooltip opens with the week as a bold title, then its figures.
    fireEvent.focus(chart.querySelectorAll('.wk-col')[4]!);
    const tip = screen.getByRole('tooltip');
    expect(tip.querySelector('strong')!.textContent).toMatch(/^Week of [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]+$/);
    expect(tip.textContent).toContain('≈ 160% of Max, over the limit\nAt least 80% read · 3.5 days hidden');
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
    renderTab(summary({ multipliers, plan: 'pro', planFit }));
    expect(card('Pro').className).toContain('current');
    expect(card('Max').className).not.toContain('current');
    expect(card('Best plan for your last 12 weeks').querySelector('.fit-action strong')!.textContent).toBe('$80');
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
    expect(screen.getByRole('tooltip').textContent).toContain('Advertised: 5× and 10× Pro.');
  });
});
