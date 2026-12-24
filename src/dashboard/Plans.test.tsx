import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import type { MultiplierCheck } from '@/core/multipliers';
import type { PlanFitInput } from '@/core/planFit';
import type { Summary } from '@/dashboard/api';
import type { WhatIfState } from '@/dashboard/plansData';

import { buildSummary } from '@/core/summary';
import { Plans } from '@/dashboard/Plans';
import { DEFAULT_WHAT_IF } from '@/dashboard/plansData';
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
  const [whatIf, setWhatIf] = useState<WhatIfState>(DEFAULT_WHAT_IF);
  return (
    <TipProvider>
      {!phone && <TitleRow busy={false} onRefresh={() => {}} onShare={() => {}} onShareYear={() => {}} onWhatIfChange={setWhatIf} summary={data} tab="plans" whatIf={whatIf} />}
      <Plans onWhatIfChange={setWhatIf} phone={phone} summary={data} whatIf={whatIf} />
    </TipProvider>
  );
}
const renderTab = (data: Summary, phone = false) => render(<Harness data={data} phone={phone} />);
const card = (name: string) => screen.getByRole('heading', { name }).closest('section, article') as HTMLElement;
/** A plan's table row, and its cells after the name: price, fit, typical week, busiest week, blocked, weeks cut, 5-hour capped, API value. */
const row = (plan: string) => screen.getAllByRole('rowheader').find(head => head.textContent!.startsWith(plan))!.closest('tr') as HTMLElement;
const cells = (plan: string) => Array.from(row(plan).querySelectorAll('td'), td => td.textContent!);
const whatIfGroup = () => screen.getByRole('group', { name: 'What-if' });
const shares = () => screen.getByRole('group', { name: 'Share of work moved' });

describe('plans tab', () => {
  afterEach(cleanup);

  it('asks for more weeks before comparing', () => {
    renderTab(summary({ planFit: { ...planFit, weeks: planFit.weeks.slice(0, 2) } }));
    expect(screen.getByText('Plan comparison needs 3 completed weeks.')).toBeTruthy();
    expect(screen.getByRole('img', { name: '2 of 3 weeks collected' })).toBeTruthy();
    expect(screen.queryByText(/Best plan/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'What-if' })).toBeNull();
  });

  it('names the best plan and only that plan, with how long it blocks you', () => {
    renderTab(held());
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('Max')).toBeTruthy();
    expect(within(best).getByText('your plan')).toBeTruthy();
    expect(best.querySelector('.fit-line')!.textContent).toBe('Blocks you under 1 h a month. A typical week uses 62% of it.');
    expect(best.textContent).not.toMatch(/Pro|Ultra/);
  });

  it('recommends the cheapest plan that fits, and names the dearer one that never blocks you', () => {
    renderTab(full());
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('Max')).toBeTruthy();
    expect(best.querySelector('.fit-line')!.textContent).toMatch(/^Blocks you ≈ \d+ h a month\./);
    expect(best.querySelector('.fit-alt')!.textContent).toBe('Ultra never blocks you, for $100 more a month.');
    // One week cut short (118%) and some windows capped, in all a few hours a month.
    const [price, fit, , , blocked, weeks, capped] = cells('Max');
    expect([price, fit, weeks]).toEqual(['$100 / mo', 'Fits', '1 of 12']);
    expect(blocked).toMatch(/^≈ \d+ h$/);
    expect(capped).toMatch(/^\d+ of 30$/);
    expect(cells('Ultra').slice(1)).toEqual(expect.arrayContaining(['Fits', 'never', '0 of 12', 'no limit']));
  });

  it('lays the tab out as the board: the best plan, then one table of the plans with the recommended row tinted', () => {
    renderTab(full());
    expect(Array.from(screen.getAllByRole('columnheader'), th => th.textContent)).toEqual(['Plan', 'Price', 'Fit', 'Typical week', 'Busiest week', 'Blocked a month', 'Weeks cut short', '5-hour capped', 'API value per $']);
    expect(screen.getAllByRole('rowheader').map(head => head.textContent)).toEqual(['Pro', 'MaxRecommendedYour plan', 'Ultra']);
    expect(row('Max').className).toBe('recommended');
    expect(row('Pro').className).toBe('');
    expect(within(row('Ultra')).queryByText('Recommended')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Pro' })).toBeNull();
  });

  it('puts the recommended tag on the best plan and the your-plan tag on the current one', () => {
    renderTab(summary({ multipliers, plan: 'pro', planFit }));
    expect(within(row('Pro')).getByText('Your plan')).toBeTruthy();
    expect(within(row('Pro')).queryByText('Recommended')).toBeNull();
    expect(within(row('Max')).getByText('Recommended')).toBeTruthy();
    expect(within(row('Max')).queryByText('Your plan')).toBeNull();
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
    expect(best.querySelector('.fit-line')!.textContent).toMatch(/^Blocks you ≈ \d+ days a month\./);
  });

  it('warns on the best plan that weeks used on a smaller plan that held them are a minimum, naming no plan', () => {
    renderTab(held({ plans: ['pro'] }));
    const best = card('Best plan for your last 12 weeks');
    expect(best.querySelector('.fit-held')!.textContent).toContain('Measured partly on a smaller plan whose limits you ran into');
    expect(best.textContent).not.toMatch(/Pro|Ultra/);
  });

  it('says nothing of a smaller plan when the weeks were used on the best one', () => {
    renderTab(held());
    expect(card('Best plan for your last 12 weeks').querySelector('.fit-held')!.textContent).toBe('');
  });

  it('gives each plan a fit word and the hours it blocks you', () => {
    renderTab(held());
    expect(cells('Pro')[1]).toBe('Too small');
    expect(cells('Pro')[4]).toMatch(/^≈ \d+ days$/);
    expect([cells('Max')[1], cells('Max')[4]]).toEqual(['Fits', 'under 1 h']);
    expect([cells('Ultra')[1], cells('Ultra')[4], cells('Ultra')[0]]).toEqual(['Too big', 'never', '$200 / mo']);
  });

  it('recommends the smallest plan that holds the weeks, not as too big', () => {
    const scale = (d: number) => d * 0.4;
    const light: PlanFitInput = {
      ...planFit,
      sessions: planFit.sessions.map(s => ({ ...s, demand: scale(s.demand), floor: scale(s.floor) })),
      weeks: planFit.weeks.map(w => ({ ...w, demand: scale(w.demand), floor: scale(w.floor) })),
    };
    renderTab(summary({ multipliers, plan: 'max5', planFit: light }));
    expect(card('Best plan for your last 12 weeks').textContent).not.toContain('Too big');
    expect([cells('Max')[1], cells('Max')[4]]).toEqual(['Fits', 'never']);
    expect(cells('Pro')[4]).toMatch(/days$/);
    expect(cells('Ultra')[1]).toBe('Too big');
  });

  it('re-prices the whole tab when Opus work moves to Sonnet', () => {
    renderTab(full());
    const before = cells('Max');
    fireEvent.click(within(shares()).getByRole('button', { name: 'All' }));
    expect(cells('Max')).not.toEqual(before);
    expect([cells('Max')[4], cells('Max')[5]]).toEqual(['never', '0 of 12']);
  });

  it('has no card for the what-if: its menus and toggle are in the title row and move the whole tab', () => {
    renderTab(full());
    const group = whatIfGroup();
    expect(group.closest('.title-row')).toBeTruthy();
    expect(group.closest('.card')).toBeNull();
    expect(Array.from(group.querySelectorAll('.whatif-label'), el => el.textContent)).toEqual(['What if', 'work was done by']);
    expect(within(shares()).getAllByRole('button').map(b => b.textContent)).toEqual(['None', '25%', '50%', 'All']);
    expect(within(shares()).getByRole('button', { name: 'None' }).getAttribute('aria-pressed')).toBe('true');
    expect(cells('Max')[5]).toBe('1 of 12');
    fireEvent.click(within(shares()).getByRole('button', { name: '50%' }));
    expect(within(shares()).getByRole('button', { name: '50%' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(shares()).getByRole('button', { name: 'All' }));
    expect(cells('Max')[5]).toBe('0 of 12');
  });

  it('lists the four models in the first menu and the other three in the second, and keeps them apart', () => {
    renderTab(full());
    const from = within(whatIfGroup()).getByRole('combobox', { name: 'Model whose work moves' }) as HTMLSelectElement;
    const to = () => within(whatIfGroup()).getByRole('combobox', { name: 'Model that does it' }) as HTMLSelectElement;
    const labels = (select: HTMLSelectElement) => Array.from(select.options, o => o.text);
    expect([from.value, to().value]).toEqual(['opus', 'sonnet']);
    expect(labels(from)).toEqual(['Opus', 'Sonnet', 'Haiku', 'Fable']);
    expect(labels(to())).toEqual(['Sonnet', 'Haiku', 'Fable']);
    fireEvent.change(from, { target: { value: 'sonnet' } });
    expect([from.value, to().value]).toEqual(['sonnet', 'opus']);
    expect(labels(to())).toEqual(['Opus', 'Haiku', 'Fable']);
    fireEvent.change(from, { target: { value: 'haiku' } });
    expect([from.value, to().value]).toEqual(['haiku', 'opus']);
    fireEvent.change(to(), { target: { value: 'fable' } });
    expect(to().value).toBe('fable');
    expect(labels(to())).toEqual(['Opus', 'Sonnet', 'Fable']);
  });

  it('shows the change in usage after the buttons, empty at None, in a slot that is always there', () => {
    const weeks = planFit.weeks.map(w => ({ ...w, shifts: { 'opus>sonnet': 0.3, 'sonnet>opus': -1.4 } }));
    renderTab(summary({ multipliers, plan: 'max5', planFit: { ...planFit, weeks } }));
    const usage = () => document.querySelector('.whatif-usage')!.textContent;
    expect(usage()).toBe('');
    fireEvent.click(within(shares()).getByRole('button', { name: 'All' }));
    expect(usage()).toBe('Usage −30%');
    fireEvent.click(within(shares()).getByRole('button', { name: '50%' }));
    expect(usage()).toBe('Usage −15%');
    fireEvent.change(within(whatIfGroup()).getByRole('combobox', { name: 'Model whose work moves' }), { target: { value: 'sonnet' } });
    expect(usage()).toBe('Usage +70%');
    fireEvent.click(within(shares()).getByRole('button', { name: 'None' }));
    expect(usage()).toBe('');
  });

  it('keeps every slot in place at every share and every pair', () => {
    renderTab(full());
    const from = within(whatIfGroup()).getByRole('combobox', { name: 'Model whose work moves' });
    const to = () => within(whatIfGroup()).getByRole('combobox', { name: 'Model that does it' });
    const best = card('Best plan for your last 12 weeks');
    const shape = () => ({
      cells: Array.from(document.querySelectorAll('tbody tr'), tr => tr.children.length),
      slots: Array.from(best.children, child => child.className),
      usage: document.querySelectorAll('.whatif-usage').length,
    });
    const reference = shape();
    expect(reference.slots).toEqual(['card-head', 'fit-best-name', 'fit-line fit-slot', 'fit-alt fit-slot', 'fit-held fit-slot']);
    for (const pair of [['opus', 'sonnet'], ['opus', 'haiku'], ['sonnet', 'fable'], ['haiku', 'opus'], ['fable', 'opus']] as const) {
      fireEvent.change(from, { target: { value: pair[0] } });
      fireEvent.change(to(), { target: { value: pair[1] } });
      for (const name of ['None', '25%', '50%', 'All']) {
        fireEvent.click(within(shares()).getByRole('button', { name }));
        expect(shape()).toEqual(reference);
        expect(card('Best plan for your last 12 weeks').querySelector('.fit-line')!.textContent).not.toBe('');
      }
    }
  });

  it('puts the what-if at the top of the tab on a phone, not in a title row, and stacks the plans', () => {
    renderTab(full(), true);
    const group = whatIfGroup();
    expect(group.closest('.title-row')).toBeNull();
    expect(group.closest('.card')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    const rows = document.querySelectorAll('.fit-row');
    expect(Array.from(rows, r => r.querySelector('.fit-row-head strong')!.textContent)).toEqual(['Pro', 'Max', 'Ultra']);
    expect(rows[1]!.className).toContain('recommended');
    expect(rows[1]!.querySelector('.fit-row-meta')!.textContent).toMatch(/^Busiest week .+ · 1 of 12 weeks cut short · \d+ sessions? capped$/);
    expect(rows[2]!.querySelector('.fit-row-line')!.textContent).toBe('FitsNever blocks you');
    expect(rows[2]!.querySelector('.fit-row-meta')!.textContent).toMatch(/ · no 5-hour limit$/);
    fireEvent.click(within(shares()).getByRole('button', { name: 'All' }));
    expect(document.querySelectorAll('.fit-row')[1]!.querySelector('.fit-row-meta')!.textContent).toContain('0 of 12 weeks cut short');
  });

  it('gives the best plan and the table the whole row each', () => {
    renderTab(full());
    expect(card('Best plan for your last 12 weeks').closest('.card-cell')!.className).toContain('span-12');
    expect(card('Each plan on your last 12 weeks').closest('.card-cell')!.className).toContain('span-12');
  });

  it('suggests a cheaper plan with what switching saves', () => {
    const light: PlanFitInput = { ...planFit, plan: 'max20', sessions: [], weeks: planFit.weeks.map(w => ({ ...w, demand: w.demand / 4, floor: w.demand / 4 })) };
    renderTab(summary({ multipliers, plan: 'max20', planFit: light }));
    const best = card('Best plan for your last 12 weeks');
    expect(within(best).getByText('Max')).toBeTruthy();
    expect(within(best).getByText('switch from Ultra')).toBeTruthy();
    expect(best.querySelector('.fit-action')!.textContent).toBe('Saves $100 / month');
  });

  it('shows the API value per dollar, or a dash without a calibration', () => {
    renderTab(full());
    expect(cells('Max')[7]).toMatch(/^≈ \d+×$/);
    cleanup();
    renderTab(summary({ multipliers, plan: 'max5', planFit: { ...planFit, weeklyBudget: undefined } }));
    expect(cells('Max')[7]).toBe('–');
  });

  it('opens the weekly chart on the recommended plan until another is picked', () => {
    renderTab(summary({ multipliers, plan: 'pro', planFit }));
    const chart = card('Each past week on');
    expect(within(chart).getByRole('button', { name: 'Max' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(chart).getByRole('button', { name: 'Pro' }));
    expect(within(chart).getByRole('button', { name: 'Pro' }).getAttribute('aria-pressed')).toBe('true');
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
    expect(within(row('Max')).queryByText('≈ 160%')).toBeNull();
    // The week of 160% of Max is 800% of Pro.
    expect(within(row('Pro')).getByText('≈ 800%')).toBeTruthy();
  });

  it('shows an estimate with its minimum in a tooltip, and draws it solid up to the minimum', () => {
    // One capped week of another plan read 80% of Max, and its 3.5 hidden days fill it to 160%.
    const weeks = planFit.weeks.map((w, i) => (i === 4 ? { ...w, demand: 160, estimated: true, floor: 80, hiddenHours: 84, plans: ['pro' as const] } : w));
    renderTab(summary({ multipliers, plan: 'max5', planFit: { ...planFit, weeks } }));
    const max5 = row('Max');
    const busiest = within(max5).getByText('≈ 160%');
    // The busiest week took at least as much as the highest minimum (84%, the 10th week).
    fireEvent.focus(busiest);
    expect(screen.getByRole('tooltip').textContent).toBe('At least 84% read');
    expect(max5.querySelectorAll('.plan-bar-floor')).toHaveLength(1);
    // The typical week is the median of the others, which the hidden week does not move.
    expect(max5.querySelectorAll('td')[2]!.querySelector('strong')!.getAttribute('tabindex')).toBeNull();
    const chart = card('Each past week on');
    fireEvent.click(within(chart).getByRole('button', { name: 'Max' }));
    expect(chart.querySelectorAll('.fit-bar-floor')).toHaveLength(1);
    // The solid base under the stripes is the use read, named in the legend.
    expect(within(chart.querySelector('.legend') as HTMLElement).getByText('measured')).toBeTruthy();
    expect(within(chart).getByText('≈160%')).toBeTruthy();
    expect(within(chart).getByRole('button', { name: 'About the estimates' })).toBeTruthy();
    // A bar's tooltip opens with the week as a bold title, then its figures.
    fireEvent.focus(chart.querySelectorAll('.wk-col')[4]!);
    const tip = screen.getByRole('tooltip');
    expect(tip.querySelector('strong')!.textContent).toMatch(/^Week of [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]+$/);
    expect(tip.textContent).toContain('≈ 160% of Max, over the limit\nAt least 80% read · 3.5 days hidden');
  });

  it('says that the weeks of a usage offer count at the normal rate, only with one compared', () => {
    const text = '2× usage weeks count at the normal rate';
    renderTab(full());
    expect(screen.queryByText(text)).toBeNull();
    cleanup();
    // The last week read 40% of Max in the offer, and its 2 hidden days fill it to 60%: 120% at the normal rate.
    const weeks = planFit.weeks.map((w, i) => (i === 11 ? { ...w, demand: 60, estimated: true, floor: 40, hiddenHours: 48, rate: 2 } : w));
    renderTab(summary({ multipliers, plan: 'max5', planFit: { ...planFit, offer: 2, weeks } }));
    expect(screen.getByText(text).closest('section')!.querySelector('h2')!.textContent).toBe('Each plan on your last 12 weeks');
    fireEvent.focus(within(row('Max')).getByText('≈ 120%'));
    expect(screen.getByRole('tooltip').textContent).toBe('At least 118%');
    const chart = card('Each past week on');
    fireEvent.click(within(chart).getByRole('button', { name: 'Max' }));
    fireEvent.focus(chart.querySelectorAll('.wk-col')[11]!);
    expect(screen.getByRole('tooltip').textContent).toContain('≈ 120% of Max, over the limit\nAt least 80% · 2 days hidden');
  });

  it('marks the limit on each bar at half its length, and cuts the bars at twice the limit', () => {
    renderTab(held());
    for (const name of ['Pro', 'Max', 'Ultra'])
      expect(row(name).querySelectorAll('.plan-limit')).toHaveLength(2);
    // Pro's typical week is far over: its bar is hatched red and full.
    expect((row('Pro').querySelector('.plan-bar.over') as HTMLElement).style.width).toBe('100%');
    expect((row('Ultra').querySelector('.plan-bar') as HTMLElement).style.width).not.toBe('100%');
  });

  it('bolds the amount a switch changes', () => {
    renderTab(summary({ multipliers, plan: 'pro', planFit }));
    expect(card('Best plan for your last 12 weeks').querySelector('.fit-action strong')!.textContent).toBe('$80');
  });

  it('lists in the chart legend only the bars it draws', () => {
    renderTab(held());
    const chart = card('Each past week on');
    expect(chart.querySelector('.legend')!.textContent).toContain('measured');
    expect(chart.querySelector('.legend')!.textContent).not.toContain('over the limit');
    fireEvent.click(within(chart).getByRole('button', { name: 'Pro' }));
    expect(chart.querySelector('.legend')!.textContent).toContain('over the limit (cut at 150%)');
    // The red entry closes the legend.
    expect(chart.querySelector('.legend li:last-child')!.textContent).toBe('over the limit (cut at 150%)');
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
