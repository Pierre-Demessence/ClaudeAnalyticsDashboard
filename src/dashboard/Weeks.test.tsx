import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { ApiEvent, Snapshot, UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { buildSummary } from '@/core/summary';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';
import { Weeks } from '@/dashboard/Weeks';

const NOW = Date.parse('2026-10-03T12:00:00Z');

/** The tooltip text `el` shows when focused. */
function tipOf(el: Element): string {
  fireEvent.focus(el);
  const text = screen.getByRole('tooltip').textContent ?? '';
  fireEvent.blur(el);
  return text;
}

/** $20 of Opus 5.5 output. */
function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 1_000_000, project: 'p', sessionId: 's1', ts, ...extra };
}

function reading(ts: string, weekly: number, weeklyResetsAt: string): Snapshot {
  return { source: 'endpoint', ts, weekly, weeklyResetsAt };
}

function summary(records: UsageRecord[], snapshots: Snapshot[] = [], events: ApiEvent[] = []): Summary {
  return { ...buildSummary({ endpointEnabled: true, events, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' }), status: {} };
}

/** Thu 1 Oct 07:00 starts the running window; the week before ended at a 100% reading; the one before has none. */
const records = [
  rec('2026-10-02T09:00:00Z'),
  rec('2026-10-03T08:00:00Z', { cwd: 'S:\\Dev\\tool', sessionId: 's2' }),
  rec('2026-09-26T10:00:00Z'),
  rec('2026-09-27T10:00:00Z'),
  rec('2026-09-20T10:00:00Z'),
];
const snapshots = [
  reading('2026-09-30T20:00:00Z', 100, '2026-10-01T07:00:00.000Z'),
  reading('2026-10-03T11:00:00Z', 40, '2026-10-08T07:00:00.000Z'),
];

const renderTab = (data: Summary) => render(<TipProvider><Weeks summary={data} /></TipProvider>);
const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

/** The tile whose label starts with `label`. */
const tile = (label: string) => [...screen.getByRole('region', { name: 'Weeks summary' }).querySelectorAll('.tile')].find(t => t.querySelector('.tile-label')!.textContent!.startsWith(label))!;
const value = (label: string) => tile(label).querySelector('.tile-value')!.textContent;

/** The chart's bars, oldest first. */
const columns = () => [...card('Peak per week').querySelectorAll('.wk-col')];
/** The list's rows, newest first. */
const listRows = () => within(card('Week list')).getAllByRole('row').slice(1);

/** The week ended by the 100% reading, with an estimate of 212% without the limit; the week before has no percent. */
function withUncapped(data: Summary): Summary {
  const finished = data.weekHistory.weeks.find(w => w.percent === 100)!;
  const fit = { cost: 40, demand: 212, estimated: true, floor: 100, hiddenHours: 86.4, plans: ['max5' as const], shift: 0, start: finished.start };
  return { ...data, planFit: { ...data.planFit, weeks: [fit] } };
}

describe('weeks tab', () => {
  afterEach(cleanup);

  it('shows one empty state without any window', () => {
    renderTab(summary([]));
    expect(screen.getByText('No weekly window yet.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Weeks summary' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Week list' })).toBeNull();
  });

  it('counts the weeks, the hits and the medians of the finished ones', () => {
    renderTab(summary(records, snapshots));
    expect(value('Weeks')).toBe('3');
    expect(tile('Weeks').querySelector('.tile-foot')!.textContent).toBe('17 Sept – 8 Oct');
    expect(value('Hit the limit')).toBe('1');
    expect(tile('Hit the limit').className).toContain('tile-cap');
    // Finished weeks: 100% ($40) and one without a percent ($20).
    expect(value('Median peak')).toBe('100%');
    expect(value('Median cost')).toBe('$30');
  });

  it('lists the weeks newest first, flagging the one in progress, the hit and the missing percent', () => {
    renderTab(summary(records, snapshots));
    const rows = listRows();
    expect(rows).toHaveLength(3);
    expect(rows[0]!.textContent).toContain('Thu 1 Oct');
    expect(rows[0]!.textContent).toContain('in progress');
    expect(rows[0]!.textContent).toContain('app, tool');
    expect(rows[0]!.textContent).toContain('40%');
    expect(rows[1]!.textContent).toContain('100%');
    expect(rows[2]!.textContent).toContain('–');
    expect(rows[2]!.textContent).toContain('$20.00');
  });

  it('hides the source column while every week has the same source', () => {
    const data = summary(records, snapshots);
    renderTab(data);
    expect(within(card('Week list')).queryByRole('columnheader', { name: /Source/ })).toBeNull();
    cleanup();
    const [first, ...rest] = data.weekHistory.weeks;
    renderTab({ ...data, weekHistory: { ...data.weekHistory, weeks: [first!, { ...rest[0]!, source: 'estimated' }, ...rest.slice(1)] } });
    expect(within(card('Week list')).getByRole('columnheader', { name: /Source/ })).toBeTruthy();
    expect(listRows()[1]!.textContent).toContain('estimated');
  });

  it('puts a triangle beside the peak of a week that hit the limit, and nowhere else', () => {
    renderTab(summary(records, snapshots));
    const peaks = listRows().map(row => row.querySelector('.week-peak')!);
    expect(peaks[1]!.querySelector('.week-bar.hit')).toBeTruthy();
    expect(peaks[1]!.querySelector('svg')).toBeTruthy();
    expect(peaks[0]!.querySelector('.week-bar.hit')).toBeNull();
    expect(peaks[0]!.querySelector('svg')).toBeNull();
  });

  it('flags the week a plan change started in, in the list', () => {
    const planHistory = [
      { from: '2026-09-01T00:00:00Z', plan: 'pro', source: 'detected' },
      { from: '2026-10-02T00:00:00Z', plan: 'max5', source: 'manual' },
    ] as const;
    renderTab({ ...buildSummary({ endpointEnabled: true, events: [], now: NOW, planHistory, records, snapshots, timeZone: 'UTC' }), status: {} });
    const rows = listRows();
    const pill = [...rows[0]!.querySelectorAll('.week-pill')].find(p => p.textContent === 'plan change')!;
    const text = tipOf(pill);
    expect(text).toContain('Usage restarted with the change to Max on Fri 2 Oct 00:00.');
    expect(text).toContain('Pro until Fri 2 Oct 00:00: ~0% of Pro');
    expect(text).toContain('Max from Fri 2 Oct 00:00: 40% of Max');
    expect(text).toContain('The peak adds the parts up, on Max.');
    expect(rows[1]!.textContent).not.toContain('plan change');
    // The chart's tooltip for that week says it too.
    expect(tipOf(columns()[2]!)).toContain('The peak adds the parts up, on Max.');
  });

  it('shows a week from an earlier plan on that plan: its bar, its peak, its estimate and the typical week in the tooltip', () => {
    const planHistory = [
      { from: '2026-09-01T00:00:00Z', plan: 'pro', source: 'detected' },
      { from: '2026-10-02T00:00:00Z', plan: 'max5', source: 'manual' },
    ] as const;
    const data: Summary = { ...buildSummary({ endpointEnabled: true, events: [], now: NOW, planHistory, records, snapshots, timeZone: 'UTC' }), status: {} };
    // The week before the upgrade read 100% of Pro: 20% of Max, and 42% of Max without the limit.
    const pro = data.weekHistory.weeks[1]!;
    renderTab({ ...data, planFit: { ...data.planFit, weeks: [{ cost: 40, demand: 42, estimated: true, floor: 20, hiddenHours: 86.4, plans: ['pro'], shift: 0, start: pro.start }] } });
    const row = listRows()[1]!;
    expect(row.querySelector<HTMLElement>('.week-bar.hit')!.style.width).toBe('100%');
    // Its plan is not named on the row, only in the tooltips.
    expect(row.querySelector('.week-peak-text')!.textContent).toBe('100%');
    expect(row.querySelector('.week-uncapped')!.textContent).toBe('≈ 210%');
    expect(tipOf(row.querySelector('.week-uncapped')!)).toContain('At least 100% of Pro: 3.6 days were hidden');
    // The median peak, 20% of Max, is the Pro limit.
    expect(tipOf(columns()[1]!)).toContain('Typical week: 100% of Pro (20% of Max)');
    expect(card('Peak per week').querySelector('.wk-legend')!.textContent).toContain('typical week');
    // The week in progress restarted with the upgrade: its parts add up on Max.
    expect(listRows()[0]!.querySelector('.week-peak-text')!.textContent).not.toContain('Pro');
  });

  it('flags a week whose usage reset without a plan change, with its own badge', () => {
    const data = summary(records, [
      reading('2026-10-02T10:00:00Z', 60, '2026-10-08T07:00:00.000Z'),
      reading('2026-10-03T11:00:00Z', 20, '2026-10-08T07:00:00.000Z'),
    ]);
    renderTab(data);
    const pill = [...listRows()[0]!.querySelectorAll('.week-pill')].find(p => p.textContent === 'usage reset')!;
    const text = tipOf(pill);
    expect(text).toContain('Usage reset on Sat 3 Oct 11:00, without a plan change.');
    expect(text).toContain('Pro until Sat 3 Oct 11:00: 60% of Pro');
    expect(text).toContain('The peak adds the parts up, on Pro.');
  });

  it('marks a week ended by an early reading as estimated, without a hit', () => {
    // The last reading is 2 days before the reset, and reads 100%: extended, so only an estimate.
    renderTab(summary([rec('2026-09-10T09:00:00Z')], [reading('2026-09-15T07:00:00Z', 100, '2026-09-17T07:00:00.000Z')]));
    const [, row] = listRows();
    expect(row!.querySelector('.week-bar.estimated')).toBeTruthy();
    expect(row!.querySelector('.week-bar.hit')).toBeNull();
    expect(row!.textContent).toContain('~100%');
    expect(value('Hit the limit')).toBe('0');
    expect(tile('Hit the limit').className).not.toContain('tile-cap');
    const bars = columns().map(col => col.querySelector('.wk-bar'));
    expect(bars.some(bar => bar?.classList.contains('estimated'))).toBe(true);
    expect(bars.some(bar => bar?.classList.contains('hit'))).toBe(false);
  });

  it('writes the cost of each day, empty after now', () => {
    renderTab(summary(records, snapshots));
    const cells = [...listRows()[0]!.querySelectorAll('.week-cell')];
    expect(cells.map(cell => cell.textContent)).toEqual(['$0', '$20', '$20', '', '', '', '']);
    expect(listRows()[0]!.querySelectorAll('.week-cell.later')).toHaveLength(4);
    expect(tipOf(cells[1]!)).toBe('Fri: $20.00');
  });

  it('gives each week name a tooltip with its range, cost and counts', () => {
    renderTab(summary(records, snapshots));
    const name = listRows()[0]!.querySelector('.cost-name > span')!;
    expect(tipOf(name)).toBe('Thu 1 Oct → Thu 8 Oct (in progress)\n$40.00 · 2 messages · 2 sessions');
  });

  it('explains the sessions column and the chart in tooltips', () => {
    renderTab(summary(records, snapshots));
    expect(tipOf(screen.getByRole('button', { name: 'About sessions' }))).toContain('5-hour windows started in the week');
    expect(tipOf(screen.getByRole('button', { name: 'About peak per week' }))).toContain('typical week');
  });

  it('says the day cells are 24-hour blocks from the weekly reset', () => {
    renderTab(summary(records, snapshots));
    expect(tipOf(screen.getByRole('button', { name: 'About cost per day' }))).toBe('Each cell is the cost of 24 hours from the weekly reset (Thu 07:00), not of a calendar day.');
  });

  describe('peak per week chart', () => {
    it('draws one bar per week, oldest first, with its peak and date', () => {
      renderTab(summary(records, snapshots));
      const cols = columns();
      expect(cols).toHaveLength(3);
      // The oldest week has no percent: no bar.
      expect(cols[0]!.querySelector('.wk-bar')).toBeNull();
      expect(cols[1]!.querySelector('.wk-bar.hit')).toBeTruthy();
      expect(cols[1]!.querySelector('.wk-value > span')!.textContent).toBe('100%');
      expect(cols[2]!.querySelector('.wk-value > span')!.textContent).toBe('40%');
      expect(cols.map(col => col.querySelector('.wk-date')!.textContent)).toEqual(['17 Sept', '24 Sept', '1 Oct']);
      expect(cols[2]!.querySelector('.wk-date.now')).toBeTruthy();
    });

    it('draws the typical week and the limit as lines', () => {
      renderTab(summary(records, snapshots));
      const chart = card('Peak per week');
      expect(chart.querySelector('.wk-typical')!.textContent).toBe('typical 100%');
      expect(chart.querySelector('.wk-limit')!.textContent).toBe('limit 100%');
    });

    it('outlines how far a week would have gone without the limit, with the figure beside its peak', () => {
      renderTab(withUncapped(summary(records, snapshots)));
      const col = columns()[1]!;
      expect(col.querySelector('.wk-over')).toBeTruthy();
      expect([...col.querySelectorAll('.wk-value > span')].map(span => span.textContent)).toEqual(['100%', '→ 212%']);
      expect(columns()[2]!.querySelector('.wk-over')).toBeNull();
      expect(card('Peak per week').querySelector('.wk-legend')!.textContent).toContain('how far it would have gone without the limit');
      expect(tipOf(col)).toContain('At least 100%: 3.6 days were hidden');
    });

    it('projects the week in progress to its reset when a forecast says it will go higher', () => {
      const data = summary(records, snapshots);
      renderTab({ ...data, current: { ...data.current!, forecast: { high: 150, low: 60, median: 90, method: 'trend' } } });
      const col = columns()[2]!;
      expect(col.querySelector('.wk-projected')).toBeTruthy();
      expect([...col.querySelectorAll('.wk-value > span')].map(span => span.textContent)).toEqual(['40%', '→ 90%']);
      expect(tipOf(col)).toContain('Projected 90% at the reset.');
      expect(card('Peak per week').querySelector('.wk-legend')!.textContent).toContain('this week, projected');
      expect(columns()[1]!.querySelector('.wk-projected')).toBeNull();
    });

    it('leaves out the legend entries nothing in the chart uses', () => {
      const data = summary(records, snapshots);
      renderTab({ ...data, current: { ...data.current!, forecast: undefined }, planFit: { ...data.planFit, weeks: [] } });
      const legend = card('Peak per week').querySelector('.wk-legend')!.textContent;
      expect(legend).toContain('peak of the week');
      expect(legend).not.toContain('estimated');
      expect(legend).not.toContain('projected');
    });
  });

  describe('estimate without the limit', () => {
    it('hides the column and the figure when the estimate equals the readings', () => {
      const data = summary(records, snapshots);
      renderTab({ ...data, planFit: { ...data.planFit, weeks: data.planFit.weeks.map(w => ({ ...w, demand: w.floor })) } });
      expect(document.querySelector('.week-uncapped')).toBeNull();
      expect(within(card('Week list')).queryByRole('columnheader', { name: /Without the limit/ })).toBeNull();
      expect(tile('Median peak').querySelector('.tile-foot')).toBeNull();
    });

    it('writes the estimate in the list, under the median peak and beside the bar', () => {
      renderTab(withUncapped(summary(records, snapshots)));
      expect(within(card('Week list')).getByRole('columnheader', { name: /Without the limit/ })).toBeTruthy();
      expect(listRows()[1]!.querySelector('.week-uncapped')!.textContent).toBe('≈ 212%');
      expect(listRows()[0]!.querySelector('.week-uncapped')!.textContent).toBe('');
      expect(tile('Median peak').querySelector('.tile-foot')!.textContent).toBe('≈ 212% without the limit');
    });

    it('keeps the reading as the bar and the hit icon, and explains the estimate in a tooltip', () => {
      renderTab(withUncapped(summary(records, snapshots)));
      const row = listRows()[1]!;
      expect(row.querySelector<HTMLElement>('.week-bar.hit')!.style.width).toBe('100%');
      expect(row.querySelector('.week-peak svg')).toBeTruthy();
      expect(row.querySelector('.week-peak-text')!.textContent).toBe('100%');
      expect(tipOf(row.querySelector('.week-uncapped')!)).toContain('At least 100%: 3.6 days were hidden');
    });
  });

  describe('rate-limit hits seen in the transcripts', () => {
    const events: ApiEvent[] = [
      // Inside the 5-hour window opened by the 09:00 message of the running week.
      { key: 'session-hit', kind: 'limit', limitType: 'five_hour', ts: '2026-10-02T09:30:00.000Z' },
      // The weekly limit, in the week before.
      { key: 'week-hit', kind: 'limit', limitType: 'seven_day', ts: '2026-09-27T12:00:00.000Z' },
    ];

    it('counts the weeks apart from the ones that reached the threshold', () => {
      renderTab(summary(records, snapshots, events));
      expect(tile('Hit the limit').querySelector('.tile-foot')!.textContent).toBe('2 blocked by a rate limit');
      expect(value('Hit the limit')).toBe('1');
    });

    it('flags each week in the list with what blocked it, and says when in the tooltip', () => {
      renderTab(summary(records, snapshots, events));
      const pill = (i: number) => listRows()[i]!.querySelector('.week-sessions .week-pill');
      expect(pill(0)!.textContent).toBe('1 blocked');
      expect(pill(0)!.querySelector('.icon-blocked')).toBeTruthy();
      expect(tipOf(pill(0)!)).toBe('1 session blocked by a rate limit');
      expect(pill(1)!.textContent).toBe('1 blocked');
      expect(tipOf(pill(1)!)).toBe('Weekly limit hit: Sun 27 Sept 12:00');
      expect(pill(2)).toBeNull();
    });

    it('says what blocked a week in the chart tooltip too', () => {
      renderTab(summary(records, snapshots, events));
      expect(tipOf(columns()[1]!)).toContain('Weekly limit hit: Sun 27 Sept 12:00');
    });
  });
});

describe('weeks tab over a range', () => {
  afterEach(cleanup);

  // One message a week, Thursdays 10:00 from 4 Jun to 1 Oct, UTC: 18 weekly windows.
  const thursdays = Array.from({ length: 18 }, (_, i) => new Date(Date.parse('2026-06-04T10:00:00Z') + i * 7 * 86_400_000).toISOString());
  const input = { endpointEnabled: true, now: NOW, planHistory: [], records: thursdays.map(ts => rec(ts)), snapshots: [], timeZone: 'UTC' };
  const renderOver = (choice: RangeChoice = { from: '2026-06-01', kind: 'custom', to: '2026-10-02' }) => {
    const { summary: data, view } = viewOver(input, choice);
    return render(<TipProvider><Weeks summary={data} view={view} /></TipProvider>);
  };

  it('shows every window that starts in the range as a bar, and counts them', () => {
    renderOver();
    expect(columns()).toHaveLength(18);
    expect(value('Weeks')).toBe('18');
  });

  it('pages the week list by 12', () => {
    renderOver();
    const list = card('Week list');
    expect(within(list).getAllByRole('row')).toHaveLength(13);
    expect(list.querySelector('.card-foot')!.textContent).toContain('1–12 of 18');
    fireEvent.click(within(list).getByRole('button', { name: 'Next page' }));
    expect(within(list).getAllByRole('row')).toHaveLength(7);
    expect(list.querySelector('.card-foot')!.textContent).toContain('13–18 of 18');
  });

  it('shows no pager and no estimate without the limit for a short range', () => {
    renderOver({ from: '2026-09-01', kind: 'custom', to: '2026-10-02' });
    expect(screen.queryByRole('navigation', { name: 'Week list pages' })).toBeNull();
    expect(document.querySelector('.week-uncapped')).toBeNull();
  });

  it('says so when the range holds no window', () => {
    renderOver({ from: '2025-01-01', kind: 'custom', to: '2025-01-31' });
    expect(screen.getByText('No weekly window in this range.')).toBeTruthy();
  });
});
