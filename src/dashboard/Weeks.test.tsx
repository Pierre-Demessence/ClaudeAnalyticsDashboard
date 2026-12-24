import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { ApiEvent, PlanPeriod, Snapshot, UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';
import type { History, LoadedView } from '@/dashboard/history';

import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';
import { Weeks } from '@/dashboard/Weeks';
import { CHART_TOP } from '@/dashboard/weeksData';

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

/** What the tab reads: the summary and the view of 1 Sep to 3 Oct. */
interface Tab {
  summary: Summary;
  view: LoadedView;
}

function tab(records: UsageRecord[], snapshots: Snapshot[] = [], events: ApiEvent[] = [], planHistory: readonly PlanPeriod[] = []): Tab {
  return viewOver({ endpointEnabled: true, events, now: NOW, planHistory, records, snapshots, timeZone: 'UTC' }, { from: '2026-09-01', kind: 'custom', to: '2026-10-03' });
}

/** `data` with some of its history's sections replaced. */
const withHistory = ({ summary, view }: Tab, patch: Partial<History>): Tab => ({ summary, view: { ...view, history: { ...view.history, ...patch } } });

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

const renderTab = ({ summary, view }: Tab) => render(<TipProvider><Weeks summary={summary} view={view} /></TipProvider>);
const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

/** The tile whose label starts with `label`. */
const tile = (label: string) => [...screen.getByRole('region', { name: 'Weeks summary' }).querySelectorAll('.tile')].find(t => t.querySelector('.tile-label')!.textContent!.startsWith(label))!;
const value = (label: string) => tile(label).querySelector('.tile-value')!.textContent;

/** The chart's bars, oldest first. */
const columns = () => [...card('Peak per week').querySelectorAll('.wk-col')];
/** The list's rows, newest first. */
const listRows = () => within(card('Week list')).getAllByRole('row').slice(1);

/** The week ended by the 100% reading, with an estimate of 212% without the limit; the week before has no percent. */
function withUncapped(data: Tab): Tab {
  const { planFit, weekHistory } = data.view.history;
  const finished = weekHistory.weeks.find(w => w.percent === 100)!;
  const fit = { cost: 40, demand: 212, estimated: true, floor: 100, hiddenHours: 86.4, hours: 168, plans: ['max5' as const], shifts: {}, start: finished.start };
  return withHistory(data, { planFit: { ...planFit, weeks: [fit] } });
}

describe('weeks tab', () => {
  afterEach(cleanup);

  it('shows one empty state without any window', () => {
    renderTab(tab([]));
    expect(screen.getByText('No weekly window in this range.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Weeks summary' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Week list' })).toBeNull();
  });

  it('counts the weeks, the hits and the medians of the finished ones', () => {
    renderTab(tab(records, snapshots));
    expect(value('Weeks')).toBe('3');
    expect(tile('Weeks').querySelector('.tile-foot')!.textContent).toBe('17 Sept – 8 Oct');
    expect(value('Hit the limit')).toBe('1');
    expect(tile('Hit the limit').className).toContain('tile-cap');
    // Finished weeks: 100% ($40) and one without a percent ($20).
    expect(value('Median peak')).toBe('100%');
    expect(value('Median cost')).toBe('$30');
  });

  it('lists the weeks newest first, flagging the one in progress, the hit and the missing percent', () => {
    renderTab(tab(records, snapshots));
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

  it('has no source or messages column: the "~" marks an estimated peak', () => {
    const data = tab(records, snapshots);
    const { weekHistory } = data.view.history;
    const [first, ...rest] = weekHistory.weeks;
    renderTab(withHistory(data, { weekHistory: { ...weekHistory, weeks: [first!, { ...rest[0]!, source: 'estimated' }, ...rest.slice(1)] } }));
    expect(within(card('Week list')).queryByRole('columnheader', { name: /source|messages/i })).toBeNull();
    expect(listRows()[1]!.textContent).not.toContain('estimated');
  });

  it('shows the peak of a week that hit the limit in red, with no icon and no bar: the chart above draws the peaks', () => {
    renderTab(tab(records, snapshots));
    const peaks = listRows().map(row => row.querySelector('.week-peak')!);
    expect(peaks[1]!.querySelector('.week-peak-text.hit')).toBeTruthy();
    expect(peaks[0]!.querySelector('.week-peak-text.hit')).toBeNull();
    expect(peaks.some(peak => peak.querySelector('svg'))).toBe(false);
    expect(card('Week list').querySelector('.week-track')).toBeNull();
  });

  it('flags the week a plan change started in, in the list', () => {
    const planHistory = [
      { from: '2026-09-01T00:00:00Z', plan: 'pro', source: 'detected' },
      { from: '2026-10-02T00:00:00Z', plan: 'max5', source: 'manual' },
    ] as const;
    renderTab(tab(records, snapshots, [], planHistory));
    const rows = listRows();
    const pill = [...rows[0]!.querySelectorAll('.week-pill')].find(p => p.textContent === 'plan change')!;
    const text = tipOf(pill);
    expect(text).toBe('Plan change\nPro until Fri 2 Oct 00:00: ~0%\nMax from Fri 2 Oct 00:00: 40%');
    expect(rows[1]!.textContent).not.toContain('plan change');
  });

  it('shows a week from an earlier plan on that plan: its bar, its peak, and its estimate', () => {
    const planHistory = [
      { from: '2026-09-01T00:00:00Z', plan: 'pro', source: 'detected' },
      { from: '2026-10-02T00:00:00Z', plan: 'max5', source: 'manual' },
    ] as const;
    const data = tab(records, snapshots, [], planHistory);
    // The week before the upgrade read 100% of Pro: 20% of Max, and 42% of Max without the limit.
    const pro = data.view.history.weekHistory.weeks[1]!;
    renderTab(withHistory(data, { planFit: { ...data.view.history.planFit, weeks: [{ cost: 40, demand: 42, estimated: true, floor: 20, hiddenHours: 86.4, hours: 168, plans: ['pro'], shifts: {}, start: pro.start }] } }));
    const row = listRows()[1]!;
    expect(row.querySelector('.week-peak-text.hit')).toBeTruthy();
    // Its plan is not named on the row, only in the tooltips.
    expect(row.querySelector('.week-peak-text')!.textContent).toBe('100%');
    expect(row.querySelector('.week-uncapped')!.textContent).toBe('210%');
    expect(tipOf(columns()[1]!)).toBe('Thu 24 Sept → Thu 1 Oct\n≈ 210% without the limit');
    // The week in progress restarted with the upgrade: its parts add up on Max.
    expect(listRows()[0]!.querySelector('.week-peak-text')!.textContent).not.toContain('Pro');
  });

  describe('a week whose usage restarted', () => {
    const planHistory = [
      { from: '2026-09-01T00:00:00Z', plan: 'pro', source: 'detected' },
      { from: '2026-10-02T00:00:00Z', plan: 'max5', source: 'manual' },
    ] as const;
    /** The week in progress: 100% of Pro, then the upgrade restarts it and Max reads 40%; 20% + 40% of Max in all. */
    const upgraded = () => tab(records, [reading('2026-10-01T20:00:00Z', 100, '2026-10-08T07:00:00.000Z'), reading('2026-10-03T11:00:00Z', 40, '2026-10-08T07:00:00.000Z')], [], planHistory);

    const partsOf = (column: Element) => [...column.querySelectorAll('.wk-part')];

    it('draws one bar per part on the plan it ran on, the hit one red, each with its own label', () => {
      renderTab(upgraded());
      const bars = [...columns()[2]!.querySelectorAll('.wk-part .wk-bar')];
      expect(bars).toHaveLength(2);
      expect(bars[0]!.classList.contains('hit')).toBe(true);
      expect(bars[1]!.classList.contains('hit')).toBe(false);
      expect((bars[0] as HTMLElement).style.height).toBe(`${100 / CHART_TOP * 100}%`);
      expect((bars[1] as HTMLElement).style.height).toBe(`${40 / CHART_TOP * 100}%`);
      // Each label sits in its part's bar box, so it is centered on that bar.
      const labels = partsOf(columns()[2]!).map(part => part.querySelector('.wk-part-bar > .wk-value')!);
      expect(labels.map(label => label.textContent)).toEqual(['100%', '40%']);
      expect(labels.map(label => label.classList.contains('hit'))).toEqual([true, false]);
      expect(card('Peak per week').querySelector('.wk-legend')!.textContent).toContain('hit the limit (98% or more)');
      // The plan change on a line under the date, and nothing under a week that did not restart.
      expect(columns()[2]!.querySelector('.wk-restart')!.textContent).toBe('Pro → Max');
      expect(columns()[1]!.querySelector('.wk-restart')).toBeNull();
    });

    it('names a free reset under the date and shows both parts on the same plan', () => {
      renderTab(tab(records, [
        reading('2026-10-02T10:00:00Z', 100, '2026-10-08T07:00:00.000Z'),
        reading('2026-10-03T11:00:00Z', 20, '2026-10-08T07:00:00.000Z'),
      ]));
      expect(columns()[2]!.querySelector('.wk-restart')!.textContent).toBe('free reset');
      expect(listRows()[0]!.querySelector('.week-peak')!.textContent).toBe('100% → 20%');
      expect(partsOf(columns()[2]!).map(part => tipOf(part))).toEqual([
        'Thu 1 Oct 07:00 → Sat 3 Oct 11:00',
        'Sat 3 Oct 11:00 → Thu 8 Oct 07:00',
      ]);
    });

    it('draws an estimated part hatched, with "~", and keeps the legend\'s estimated entry for it', () => {
      const data = upgraded();
      const week = data.view.history.weekHistory.weeks[0]!;
      week.parts = week.parts!.map((part, i) => (i === 1 ? { ...part, percentEstimated: true } : part));
      renderTab(data);
      expect(columns()[2]!.querySelectorAll('.wk-part .wk-bar')[1]!.classList.contains('estimated')).toBe(true);
      expect(partsOf(columns()[2]!)[1]!.querySelector('.wk-value')!.textContent).toBe('~40%');
      expect(card('Peak per week').querySelector('.wk-legend')!.textContent).toContain('estimated');
    });

    it('gives each part its own tooltip with its span, and the column none', () => {
      renderTab(upgraded());
      expect(partsOf(columns()[2]!).map(part => tipOf(part))).toEqual([
        'Thu 1 Oct 07:00 → Fri 2 Oct 00:00',
        'Fri 2 Oct 00:00 → Thu 8 Oct 07:00',
      ]);
      expect(columns()[2]!.getAttribute('tabindex')).toBeNull();
    });

    it('gives the estimate without the limit of a part of the week in progress that ended at the restart', () => {
      const data = upgraded();
      // 26% of Max is 130% of Pro, above the Pro part's 100%.
      renderTab(withHistory(data, { planFit: { ...data.view.history.planFit, thisWeekParts: [{ demand: 26 }] } }));
      expect(tipOf(partsOf(columns()[2]!)[0]!)).toBe('Thu 1 Oct 07:00 → Fri 2 Oct 00:00\n≈ 130% without the limit');
      expect(tipOf(partsOf(columns()[2]!)[1]!)).not.toContain('without the limit');
    });

    it('lists the estimate without the limit per part like the peak, with no tooltip', () => {
      const data = upgraded();
      renderTab(withHistory(data, { planFit: { ...data.view.history.planFit, thisWeekParts: [{ demand: 26 }] } }));
      const cell = listRows()[0]!.querySelector('.week-uncapped')!;
      expect(cell.textContent).toBe('130% → –');
      expect(cell.getAttribute('tabindex')).toBeNull();
    });

    it('leaves the list\'s estimate empty when no part has one, not the whole week\'s', () => {
      const data = upgraded();
      renderTab(withHistory(data, { planFit: { ...data.view.history.planFit, thisWeekParts: undefined } }));
      expect(listRows()[0]!.querySelector('.week-uncapped')?.textContent ?? '').toBe('');
    });

    it('shows each part\'s peak in the list, red for the one that hit, and names the plan hit in its tooltip', () => {
      renderTab(upgraded());
      const week = listRows()[0]!;
      const peaks = [...week.querySelectorAll('.week-peak-text')];
      expect(peaks.map(peak => peak.textContent)).toEqual(['100%', '40%']);
      expect(peaks.map(peak => peak.classList.contains('hit'))).toEqual([true, false]);
      expect(week.querySelector('.week-peak')!.textContent).toBe('100% → 40%');
      expect(tipOf(week.querySelector('.week-peak-cell')!)).toBe('Hit the Pro limit before the switch to Max.');
    });
  });

  it('says a week hit the limit before a free reset on the same plan', () => {
    renderTab(tab(records, [
      reading('2026-10-02T10:00:00Z', 100, '2026-10-08T07:00:00.000Z'),
      reading('2026-10-03T11:00:00Z', 20, '2026-10-08T07:00:00.000Z'),
    ]));
    expect(tipOf(listRows()[0]!.querySelector('.week-peak-cell')!)).toBe('Hit the Pro limit before the free reset.');
  });

  it('says a week hit the limit of the plan it ended on, when the hit came after a switch', () => {
    const planHistory = [
      { from: '2026-09-01T00:00:00Z', plan: 'pro', source: 'detected' },
      { from: '2026-10-02T00:00:00Z', plan: 'max5', source: 'manual' },
    ] as const;
    renderTab(tab(records, [
      reading('2026-10-01T20:00:00Z', 40, '2026-10-08T07:00:00.000Z'),
      reading('2026-10-02T10:00:00Z', 20, '2026-10-08T07:00:00.000Z'),
      reading('2026-10-03T11:00:00Z', 100, '2026-10-08T07:00:00.000Z'),
    ], [], planHistory));
    expect(tipOf(listRows()[0]!.querySelector('.week-peak-cell')!)).toBe('Hit the Max limit.');
  });

  it('tells what the in-progress pill is, whatever its width', () => {
    renderTab(tab(records, snapshots));
    const pill = [...listRows()[0]!.querySelectorAll('.week-pill')].find(p => p.textContent === 'in progress')!;
    expect(tipOf(pill)).toBe('In progress');
  });

  it('adds no plan line to a week that did not restart', () => {
    renderTab(tab(records, snapshots));
    expect(tipOf(columns()[1]!)).not.toContain('Hit the');
    expect(listRows()[1]!.querySelector('.week-peak-cell')!.getAttribute('tabindex')).toBeNull();
  });

  it('flags a week whose usage reset without a plan change, with its own badge', () => {
    const data = tab(records, [
      reading('2026-10-02T10:00:00Z', 60, '2026-10-08T07:00:00.000Z'),
      reading('2026-10-03T11:00:00Z', 20, '2026-10-08T07:00:00.000Z'),
    ]);
    renderTab(data);
    const pill = [...listRows()[0]!.querySelectorAll('.week-pill')].find(p => p.textContent === 'free reset')!;
    const text = tipOf(pill);
    expect(text).toMatch(/^Free reset\nPro until Sat 3 Oct 11:00: 60%/);
  });

  it('marks a week ended by an early reading as estimated, without a hit', () => {
    // The last reading is 2 days before the reset, under the threshold: extended, so only an estimate.
    renderTab(tab([rec('2026-09-10T09:00:00Z')], [reading('2026-09-15T07:00:00Z', 90, '2026-09-17T07:00:00.000Z')]));
    const [, row] = listRows();
    expect(row!.querySelector('.week-peak-text.hit')).toBeNull();
    expect(row!.querySelector('.week-peak-text')!.textContent).toMatch(/^~/);
    expect(value('Hit the limit')).toBe('0');
    expect(tile('Hit the limit').className).not.toContain('tile-cap');
    const bars = columns().map(col => col.querySelector('.wk-bar'));
    expect(bars.some(bar => bar?.classList.contains('estimated'))).toBe(true);
    expect(bars.some(bar => bar?.classList.contains('hit'))).toBe(false);
  });

  it('counts a week whose early last reading was already at 100% as a hit', () => {
    renderTab(tab([rec('2026-09-10T09:00:00Z')], [reading('2026-09-15T07:00:00Z', 100, '2026-09-17T07:00:00.000Z')]));
    const [, row] = listRows();
    expect(row!.querySelector('.week-peak-text.hit')).toBeTruthy();
    expect(row!.textContent).toContain('100%');
    expect(row!.textContent).not.toContain('~');
    expect(value('Hit the limit')).toBe('1');
  });

  it('draws an estimated week at the limit as a hit, its peak marked as an estimate', () => {
    const data = tab(records, snapshots);
    // The week ended by the 100% reading, as if estimated from the transcripts alone.
    const { weeks } = data.view.history.weekHistory;
    weeks[1] = { ...weeks[1]!, hit: true, percentEstimated: true, source: 'estimated' };
    renderTab(data);
    const row = listRows()[1]!;
    expect(row.querySelector('.week-peak-text.hit')).toBeTruthy();
    expect(row.querySelector('.week-peak-text')!.textContent).toBe('~100%');
    expect(columns()[1]!.querySelector('.wk-bar')!.classList.contains('hit')).toBe(true);
    expect(columns()[1]!.querySelector('.wk-value.hit')!.textContent).toBe('~100%');
    expect(value('Hit the limit')).toBe('1');
    expect(tipOf(within(tile('Hit the limit') as HTMLElement).getByRole('button', { name: 'About hit the limit' }))).toContain('measured or estimated (~) peak reached 98%');
  });

  describe('unused value', () => {
    const unusedCells = () => listRows().map(row => row.querySelector('.week-unused')!);

    it('values each week in its column: empty for a hit or without a %, the room left of the week in progress greyed', () => {
      renderTab(tab(records, snapshots));
      const header = within(card('Week list')).getByRole('columnheader', { name: /Unused value/ });
      expect(tipOf(within(header).getByRole('button', { name: 'About unused value' }))).toBe('What the weekly limit left unused was worth, without the bonus of a free reset.\nThe week in progress: what is left to use.');
      // Pro: $20 a month, so $4.62 a week; 60% of it is left in the week in progress.
      expect(unusedCells().map(cell => cell.textContent)).toEqual(['$2.77', '', '']);
      expect(unusedCells()[0]!.className).toContain('left');
      expect(unusedCells()[1]!.className).not.toContain('left');
    });

    it('totals the finished weeks in a tile, leaving out the week in progress', () => {
      renderTab(tab(records, snapshots));
      expect(value('Unused value')).toBe('$0');
      // The one finished week, a Pro week the limit stopped: none of its $4.62 left.
      expect(tile('Unused value').querySelector('.tile-foot')!.textContent).toBe('0% of $5');
      expect(tipOf(within(tile('Unused value') as HTMLElement).getByRole('button', { name: 'About unused value' }))).toBe('What the weekly limit left unused at each reset was worth, and its share of the plan\'s price over those weeks.');
    });

    it('shows a dash in the tile when only the week in progress has a value', () => {
      renderTab(tab(records, [snapshots[1]!]));
      expect(unusedCells().map(cell => cell.textContent)).toEqual(['$2.77', '', '']);
      expect(value('Unused value')).toBe('–');
      expect(tile('Unused value').querySelector('.tile-foot')).toBeNull();
    });

    it('hides the column when every value rounds to $0.00, keeping the tile', () => {
      const data = tab(records, snapshots);
      const { weekHistory } = data.view.history;
      const [progress, hit, ...rest] = weekHistory.weeks;
      renderTab(withHistory(data, { weekHistory: { ...weekHistory, weeks: [{ ...progress!, unusedValue: 0.004 }, { ...hit!, unusedValue: 0 }, ...rest] } }));
      expect(within(card('Week list')).queryByRole('columnheader', { name: /Unused value/ })).toBeNull();
      expect(document.querySelector('.week-unused')).toBeNull();
      expect(value('Unused value')).toBe('$0');
    });

    it('shows neither the column nor the tile when no week has a value', () => {
      renderTab(tab(records));
      expect(within(card('Week list')).queryByRole('columnheader', { name: /Unused value/ })).toBeNull();
      expect(document.querySelector('.week-unused')).toBeNull();
      expect(tile('Unused value')).toBeUndefined();
    });

    it('marks an estimated value with "~", in its cell and in the total', () => {
      renderTab(tab([rec('2026-09-10T09:00:00Z')], [reading('2026-09-15T07:00:00Z', 90, '2026-09-17T07:00:00.000Z')]));
      // ~90% of a Pro week left: $0.46.
      expect(listRows()[1]!.querySelector('.week-unused')!.textContent).toBe('~$0.46');
      expect(value('Unused value')).toBe('~$0');
      expect(tile('Unused value').querySelector('.tile-foot')!.textContent).toBe('~10% of $5');
    });

    it('leaves a hit week empty, even when its peak is estimated', () => {
      const data = tab(records, snapshots);
      const { weeks } = data.view.history.weekHistory;
      weeks[1] = { ...weeks[1]!, hit: true, percentEstimated: true, source: 'estimated' };
      renderTab(data);
      expect(unusedCells()[1]!.textContent).toBe('');
      expect(value('Unused value')).toBe('$0');
    });
  });

  it('writes the cost of each day, empty after now', () => {
    renderTab(tab(records, snapshots));
    const cells = [...listRows()[0]!.querySelectorAll('.week-cell')];
    expect(cells.map(cell => cell.textContent)).toEqual(['$0', '$20', '$20', '', '', '', '']);
    expect(listRows()[0]!.querySelectorAll('.week-cell.later')).toHaveLength(4);
    expect(tipOf(cells[1]!)).toBe('Fri: $20.00');
  });

  it('gives each week name a tooltip with its range only: the row shows the rest', () => {
    renderTab(tab(records, snapshots));
    const name = listRows()[0]!.querySelector('.cost-name > span')!;
    expect(tipOf(name)).toBe('Thu 1 Oct → Thu 8 Oct');
  });

  it('explains the sessions column and the chart in tooltips', () => {
    renderTab(tab(records, snapshots));
    expect(tipOf(screen.getByRole('button', { name: 'About sessions' }))).toContain('5-hour windows started in the week');
    expect(tipOf(screen.getByRole('button', { name: 'About peak per week' }))).toContain('one bar per part');
  });

  it('says the day cells are 24-hour blocks from the weekly reset', () => {
    renderTab(tab(records, snapshots));
    expect(tipOf(screen.getByRole('button', { name: 'About cost per day' }))).toBe('Each cell is the cost of 24 hours from the weekly reset (Thu 07:00), not of a calendar day.');
  });

  describe('peak per week chart', () => {
    it('draws one bar per week, oldest first, with its peak and date', () => {
      renderTab(tab(records, snapshots));
      const cols = columns();
      expect(cols).toHaveLength(3);
      // The oldest week has no percent: no bar.
      expect(cols[0]!.querySelector('.wk-bar')).toBeNull();
      expect(cols[1]!.querySelector('.wk-bar.hit')).toBeTruthy();
      expect(cols[1]!.querySelector('.wk-value')!.textContent).toBe('100%');
      expect(cols[2]!.querySelector('.wk-value')!.textContent).toBe('40%');
      expect(cols.map(col => col.querySelector('.wk-date')!.textContent)).toEqual(['17 Sept', '24 Sept', '1 Oct']);
      expect(cols[2]!.querySelector('.wk-date.now')).toBeTruthy();
    });

    it('draws the limit and the median week as lines, and nothing else', () => {
      renderTab(withUncapped(tab(records, snapshots)));
      const chart = card('Peak per week');
      expect(chart.querySelector('.wk-limit')!.textContent).toBe('limit 100%');
      expect(chart.querySelector('.wk-median')!.textContent).toBe('median 100%');
      expect(chart.querySelector('.wk-legend')!.textContent).toContain('median week');
      expect(chart.querySelector('.wk-typical, .wk-over, .wk-projected')).toBeNull();
      expect(columns()[1]!.querySelector('.wk-value')!.textContent).toBe('100%');
    });

    it('leaves out the median line and its legend entry without a finished week to take it from', () => {
      renderTab(tab([rec('2026-10-02T09:00:00Z')]));
      expect(card('Peak per week').querySelector('.wk-median')).toBeNull();
      expect(card('Peak per week').querySelector('.wk-legend')!.textContent).not.toContain('median');
    });

    it('keeps the column tooltip to the dates, the estimate without the limit, and one note', () => {
      const data = withUncapped(tab(records, snapshots));
      // A week estimated from the transcripts alone.
      data.view.history.weekHistory.weeks[1]!.source = 'estimated';
      renderTab(data);
      // Dates, the estimate, one note: nothing of the peak (the bar says it), cost, sessions or blocks.
      expect(tipOf(columns()[1]!)).toBe(['Thu 24 Sept → Thu 1 Oct', '≈ 212% without the limit', 'Estimated from transcripts.'].join('\n'));
      // A week with nothing more to say has its dates alone, in bold.
      fireEvent.focus(columns()[2]!);
      expect(screen.getByRole('tooltip').querySelector('strong')!.textContent).toBe('Thu 1 Oct → Thu 8 Oct');
      expect(screen.getByRole('tooltip').textContent).toBe('Thu 1 Oct → Thu 8 Oct');
      fireEvent.blur(columns()[2]!);
    });

    it('leaves out the legend entries nothing in the chart uses', () => {
      const data = tab(records, snapshots);
      renderTab(withHistory(data, { planFit: { ...data.view.history.planFit, weeks: [] } }));
      const legend = card('Peak per week').querySelector('.wk-legend')!.textContent;
      expect(legend).toContain('peak of the week');
      expect(legend).not.toContain('estimated');
      expect(legend).not.toMatch(/projected|typical|without the limit/);
    });
  });

  describe('estimate without the limit', () => {
    it('hides the column and the figure when the estimate equals the readings', () => {
      const data = tab(records, snapshots);
      const { planFit } = data.view.history;
      renderTab(withHistory(data, { planFit: { ...planFit, weeks: planFit.weeks.map(w => ({ ...w, demand: w.floor })) } }));
      expect(document.querySelector('.week-uncapped')).toBeNull();
      expect(within(card('Week list')).queryByRole('columnheader', { name: /Without the limit/ })).toBeNull();
      expect(tile('Median peak').querySelector('.tile-foot')).toBeNull();
    });

    it('writes the estimate in the list, under the median peak and beside the bar', () => {
      renderTab(withUncapped(tab(records, snapshots)));
      expect(within(card('Week list')).getByRole('columnheader', { name: /Without the limit/ })).toBeTruthy();
      expect(listRows()[1]!.querySelector('.week-uncapped')!.textContent).toBe('212%');
      expect(listRows()[0]!.querySelector('.week-uncapped')!.textContent).toBe('');
      expect(tile('Median peak').querySelector('.tile-foot')!.textContent).toBe('≈ 212% without the limit');
    });

    it('keeps the reading as the bar and the hit in red, and gives the estimate no tooltip', () => {
      renderTab(withUncapped(tab(records, snapshots)));
      const row = listRows()[1]!;
      expect(row.querySelector('.week-peak-text.hit')).toBeTruthy();
      expect(row.querySelector('.week-peak svg')).toBeNull();
      expect(row.querySelector('.week-peak-text')!.textContent).toBe('100%');
      expect(row.querySelector('.week-uncapped')!.getAttribute('tabindex')).toBeNull();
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
      renderTab(tab(records, snapshots, events));
      expect(tile('Hit the limit').querySelector('.tile-foot')!.textContent).toBe('2 blocked by a rate limit');
      expect(value('Hit the limit')).toBe('1');
    });

    it('flags each week in the list with its blocked sessions, which hit the limit too, weekly hits left out', () => {
      renderTab(tab(records, snapshots, events));
      const pill = (i: number) => listRows()[i]!.querySelector('.week-sessions .week-pill');
      // An icon and a count each; the words are the accessible name and the tooltip's.
      expect([...pill(0)!.querySelectorAll('.week-pill-part')].map(part => part.textContent)).toEqual(['1', '1']);
      expect(pill(0)!.getAttribute('aria-label')).toBe('1 hit the limit, 1 of them blocked');
      expect(pill(0)!.querySelector('.icon-blocked')).toBeTruthy();
      expect(tipOf(pill(0)!)).toBe('1 session at 95% or more\n1 of them blocked by a rate limit');
      expect(pill(1)).toBeNull();
      expect(pill(2)).toBeNull();
    });

    it('counts the sessions that hit the limit, blocked ones included, with the words in the name and the tooltip', () => {
      const data = tab(records, snapshots, events);
      const week = data.view.history.weekHistory.weeks[0]!;
      week.cappedSessions = 2;
      renderTab(data);
      const pill = listRows()[0]!.querySelector('.week-sessions .week-pill')!;
      expect([...pill.querySelectorAll('.week-pill-part')].map(part => part.textContent)).toEqual(['2', '1']);
      expect(pill.getAttribute('aria-label')).toBe('2 hit the limit, 1 of them blocked');
      expect(pill.querySelector('svg:not(.icon-blocked)')).toBeTruthy();
      expect(tipOf(pill)).toBe('2 sessions at 95% or more\n1 of them blocked by a rate limit');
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

  it('totals the unused value of every finished week of the range, not only the page shown', () => {
    // A 50% reading 11 hours before each Thursday 07:00 reset; the last one in the window in progress.
    const resets = Array.from({ length: 18 }, (_, i) => Date.parse('2026-06-11T07:00:00Z') + i * 7 * 86_400_000);
    const snapshots = resets.map(reset => reading(new Date(Math.min(reset - 11 * 3_600_000, NOW - 3_600_000)).toISOString(), 50, new Date(reset).toISOString()));
    const { summary: data, view } = viewOver({ ...input, snapshots }, { from: '2026-06-01', kind: 'custom', to: '2026-10-02' });
    render(<TipProvider><Weeks summary={data} view={view} /></TipProvider>);
    expect(listRows()).toHaveLength(12);
    // 17 finished Pro weeks, half of $4.62 each.
    expect(value('Unused value')).toBe('$39');
    expect(tile('Unused value').querySelector('.tile-foot')!.textContent).toBe('50% of $78');
  });

  it('says so when the range holds no window', () => {
    renderOver({ from: '2025-01-01', kind: 'custom', to: '2025-01-31' });
    expect(screen.getByText('No weekly window in this range.')).toBeTruthy();
  });
});
