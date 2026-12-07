import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FitSession } from '@/core/planFit';
import type { FiveHourWindow } from '@/core/sessions';
import type { ApiEvent, PlanPeriod, Snapshot, UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';
import type { LoadedView } from '@/dashboard/history';

import { HOUR_MS } from '@/core/calibration';
import { viewOver } from '@/dashboard/rangeTesting';
import { Sessions } from '@/dashboard/Sessions';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.parse('2026-10-03T12:00:00Z');

/** The tooltip text `el` shows when focused. */
function tipOf(el: Element): string {
  fireEvent.focus(el);
  const text = screen.getByRole('tooltip').textContent ?? '';
  fireEvent.blur(el);
  return text;
}

/** $20 of Opus 5.5 output by default. */
function rec(ago: number, extra: Partial<UsageRecord> = {}): UsageRecord {
  const ts = new Date(NOW - ago).toISOString();
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 1_000_000, project: 'p', sessionId: 's1', ts, ...extra };
}

function reading(ago: number, fiveHour: number, resetsIn: number): Snapshot {
  return { fiveHour, fiveHourResetsAt: new Date(NOW + resetsIn).toISOString(), source: 'endpoint', ts: new Date(NOW - ago).toISOString(), weekly: 30, weeklyResetsAt: new Date(NOW + 3 * 86_400_000).toISOString() };
}

/** What the tab reads: the summary and the view of the last 4 weeks. */
interface Tab {
  summary: Summary;
  view: LoadedView;
}

function tab(records: UsageRecord[], snapshots: Snapshot[] = [], limitThreshold?: number, events: ApiEvent[] = [], now = NOW, planHistory: PlanPeriod[] = []): Tab {
  return viewOver({ endpointEnabled: true, events, limitThreshold, now, planHistory, records, snapshots, timeZone: 'UTC' }, { back: 0, kind: 'preset', preset: '4weeks' });
}

const renderTab = ({ summary, view }: Tab) => render(<TipProvider><Sessions summary={summary} view={view} /></TipProvider>);
/** The summary tile named `label`. */
const tile = (label: string) => [...within(screen.getByRole('group', { name: 'Sessions summary' })).getAllByText(label, { selector: '.tile-label' })][0]!.closest('.tile')!;
const tileValue = (label: string) => tile(label).querySelector('.tile-value')!.textContent;
const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

describe('sessions tab', () => {
  afterEach(cleanup);

  it('shows empty states without any window', () => {
    renderTab(tab([]));
    expect(within(card('5-hour sessions')).getByText('No 5-hour session in this range.')).toBeTruthy();
    expect(within(card('Session list')).getByText('No 5-hour session in this range.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Sessions summary' })).toBeNull();
  });

  it('names the threshold and flags the windows that hit it', () => {
    // A finished window 30 h ago read at 97%, and the one in progress (resets in 2 h) at 40%.
    renderTab(tab([rec(30 * HOUR_MS), rec(2 * HOUR_MS, { cwd: 'S:\\Dev\\tool', sessionId: 's2' })], [reading(28 * HOUR_MS, 97, -27 * HOUR_MS), reading(HOUR_MS, 40, 2 * HOUR_MS)]));
    expect(tileValue('Hit the limit')).toBe('1');
    expect(tile('Hit the limit').className).toContain('tile-cap');
    expect(tipOf(within(tile('Hit the limit') as HTMLElement).getByRole('button', { name: 'About hit the limit' }))).toContain('reached 95%');
    const rows = within(card('Session list')).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('in progress');
    expect(card('5-hour sessions').querySelectorAll('.session-label .wk-now')).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('tool');
    expect(rows[1]!.textContent).toContain('97%');
    expect(rows[1]!.querySelector('.session-peak-bar.capped')).toBeTruthy();
    expect(rows[1]!.querySelector('.session-peak-icon svg')).toBeTruthy();
    expect(rows[0]!.querySelector('.session-peak-icon svg')).toBeNull();
    expect(rows[0]!.querySelector('.session-peak-bar.capped')).toBeNull();
  });

  it('draws an estimated session at the limit as a hit, its peak marked as an estimate', () => {
    const data = tab([rec(30 * HOUR_MS)], [reading(28 * HOUR_MS, 97, -27 * HOUR_MS)]);
    // The session read at 97%, as if estimated from the transcripts alone.
    const { windows } = data.view.history.sessions;
    windows[0] = { ...windows[0]!, capped: true, peakEstimated: true, source: 'estimated' };
    renderTab(data);
    const row = within(card('Session list')).getAllByRole('row')[1]!;
    expect(row.querySelector('.session-peak-bar.capped')).toBeTruthy();
    expect(row.querySelector('.session-peak-bar.estimated')).toBeNull();
    expect(row.querySelector('.session-peak-icon svg')).toBeTruthy();
    expect(row.querySelector('.session-peak-text')!.textContent).toBe('~97%');
    expect(card('5-hour sessions').querySelector('.session-block.estimated.capped')).toBeTruthy();
    expect(tileValue('Hit the limit')).toBe('1');
    expect(tipOf(within(tile('Hit the limit') as HTMLElement).getByRole('button', { name: 'About hit the limit' }))).toContain('measured or estimated (~) peak reached 95%');
  });

  describe('today and now', () => {
    afterEach(() => vi.useRealTimers());

    it('names today and marks the current time on its row', () => {
      vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
      renderTab(tab([rec(30 * HOUR_MS)]));
      const timeline = card('5-hour sessions');
      const today = timeline.querySelector('.session-day.today')!;
      expect(today.textContent).toBe('Sat 3 Octtoday');
      expect(timeline.querySelectorAll('.session-day-relative')).toHaveLength(1);
      const marks = timeline.querySelectorAll<HTMLElement>('.session-now-mark');
      expect(marks).toHaveLength(1);
      expect(marks[0]!.style.left).toBe('50%');
      expect(marks[0]!.closest('.session-row')).toBe(today.closest('.session-row'));
      expect(tipOf(marks[0]!)).toBe('Now 12:00');
    });

    it('adds tomorrow above today while the window in progress runs past midnight', () => {
      // 22:00, in a window opened at 21:30 that ends at 02:30.
      const late = NOW + 10 * HOUR_MS;
      vi.useFakeTimers({ now: late, toFake: ['Date'] });
      renderTab(tab([rec(-9.5 * HOUR_MS)], [], undefined, [], late));
      const days = [...card('5-hour sessions').querySelectorAll('.session-day')].map(day => day.textContent);
      expect(days.slice(0, 2)).toEqual(['Sun 4 Octtomorrow', 'Sat 3 Octtoday']);
      expect(days).toHaveLength(8);
    });
  });

  it('follows a custom threshold', () => {
    renderTab(tab([rec(HOUR_MS)], [reading(HOUR_MS, 40, 2 * HOUR_MS)], 50));
    expect(tipOf(within(tile('Hit the limit') as HTMLElement).getByRole('button', { name: 'About hit the limit' }))).toContain('reached 50%');
    expect(screen.getByText('peak ≥ 50%')).toBeTruthy();
  });

  it('marks estimated windows and gives each block a tooltip', () => {
    renderTab(tab([rec(30 * HOUR_MS)]));
    const [row] = within(card('Session list')).getAllByRole('row').slice(1);
    expect(row!.textContent).toContain('estimated');
    expect(row!.textContent).toContain('–');
    const block = card('5-hour sessions').querySelector('.session-block.estimated')!;
    // The block shows the peak and the source: the tooltip leaves them out.
    expect(tipOf(block)).toBe('Fri 2 Oct · 06:00–11:00 · $20.00\n1 messages');
  });

  it('dims the other windows while one is focused', () => {
    renderTab(tab([rec(30 * HOUR_MS), rec(2 * HOUR_MS, { sessionId: 's2' })]));
    const blocks = [...card('5-hour sessions').querySelectorAll('.session-block')];
    expect(blocks).toHaveLength(2);
    fireEvent.focus(blocks[0]!);
    expect(blocks.map(block => block.classList.contains('dimmed'))).toEqual([false, true]);
    fireEvent.blur(blocks[0]!);
    expect(blocks.some(block => block.classList.contains('dimmed'))).toBe(false);
  });

  it('shows more than two projects as "+n", all in the tooltip', () => {
    renderTab(tab(['a', 'b', 'c'].map((name, i) => rec(30 * HOUR_MS - i * 60_000, { cwd: `S:\\Dev\\${name}`, sessionId: name }))));
    const cell = within(card('Session list')).getByText(/\+1$/);
    expect(tipOf(cell)).toContain('s:\\Dev\\c');
  });

  describe('rate-limit hits seen in the transcripts', () => {
    // The window in progress (resets in 2 h) was blocked 1 h ago, at 11:00.
    const hit: ApiEvent = { key: 'hit-1', kind: 'limit', limitType: 'five_hour', resetsAt: new Date(NOW + 2 * HOUR_MS).toISOString(), ts: new Date(NOW - HOUR_MS).toISOString() };
    const blockedTab = () => renderTab(tab([rec(2 * HOUR_MS)], [reading(HOUR_MS, 40, 2 * HOUR_MS)], undefined, [hit]));

    it('counts a blocked window as one that hit the limit, at 100%', () => {
      blockedTab();
      expect(screen.getByText('1 blocked by a rate limit')).toBeTruthy();
      expect(tileValue('Hit the limit')).toBe('1');
      expect(card('5-hour sessions').querySelector('.session-block.capped .session-label')!.textContent).toContain('100%');
      const [row] = within(card('Session list')).getAllByRole('row').slice(1);
      expect(row!.querySelector('.session-peak-text')!.textContent).toBe('100%');
      expect(row!.querySelector('.session-peak-bar.capped')).toBeTruthy();
    });

    it('marks the block and the list row with the blocked icon only and the time, and names the hit in the tooltip', () => {
      blockedTab();
      const timeline = card('5-hour sessions');
      expect(timeline.querySelectorAll('.session-label .icon-blocked')).toHaveLength(1);
      expect(timeline.querySelectorAll('.session-label svg')).toHaveLength(1);
      expect(tipOf(timeline.querySelector('.session-block')!)).toContain('Rate limit hit at 11:00');
      const [row] = within(card('Session list')).getAllByRole('row').slice(1);
      // One icon slot, holding the blocked icon alone.
      expect(row!.querySelectorAll('.session-peak-icon')).toHaveLength(1);
      expect(row!.querySelectorAll('.session-peak-cell svg')).toHaveLength(1);
      const mark = row!.querySelector('.session-peak-cell .session-peak-blocked')!;
      expect(mark.querySelector('.icon-blocked')).toBeTruthy();
      expect(tipOf(mark)).toBe('Rate limit hit at 11:00');
      // The text of the row no longer carries the hit.
      expect(row!.querySelector('th')!.textContent).not.toContain('rate limit');
    });

    it('shows no mark without a hit', () => {
      renderTab(tab([rec(2 * HOUR_MS)], [reading(HOUR_MS, 40, 2 * HOUR_MS)]));
      expect(document.querySelectorAll('.session-block .icon-blocked, .session-peak-blocked')).toHaveLength(0);
    });
  });
});

describe('sessions tab over a range', () => {
  afterEach(cleanup);

  // One session a day at 10:00 from 1 Sep to 2 Oct, UTC.
  const days = Array.from({ length: 32 }, (_, i) => new Date(Date.parse('2026-09-01T10:00:00Z') + i * 86_400_000).toISOString());
  const input = { endpointEnabled: true, now: NOW, planHistory: [], records: days.map(ts => rec(NOW - Date.parse(ts), { sessionId: ts })), snapshots: [], timeZone: 'UTC' };
  const september = { from: '2026-09-01', kind: 'custom', to: '2026-09-30' } as const;
  const renderOver = () => {
    const { summary: data, view } = viewOver(input, september);
    return render(<TipProvider><Sessions summary={data} view={view} /></TipProvider>);
  };

  it('counts the sessions of the 7 days shown, and the list holds the same ones', () => {
    renderOver();
    expect(tileValue('Sessions')).toBe('7');
    expect(tile('Sessions').querySelector('.tile-foot')!.textContent).toBe('in these 7 days');
    const rows = within(card('Session list')).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(7);
    expect(rows[0]!.textContent).toContain('Wed 30 Sept');
    expect(rows[6]!.textContent).toContain('Thu 24 Sept');
    expect(card('Session list').querySelector('.card-subtitle')!.textContent).toBe('7 sessions');
  });

  it('follows the chart to the days it moves to', () => {
    renderOver();
    fireEvent.click(within(card('5-hour sessions')).getByRole('button', { name: 'Previous page' }));
    const rows = within(card('Session list')).getAllByRole('row').slice(1);
    expect(rows.map(row => row.querySelector('th')!.textContent!.slice(0, 11))).toEqual(['Wed 23 Sept', 'Tue 22 Sept', 'Mon 21 Sept', 'Sun 20 Sept', 'Sat 19 Sept', 'Fri 18 Sept', 'Thu 17 Sept']);
    expect(tileValue('Sessions')).toBe('7');
  });

  it('pages the block chart by 7 days, going back in time with the left button', () => {
    renderOver();
    const chart = card('5-hour sessions');
    const rows = () => [...chart.querySelectorAll('.session-day')].map(day => day.textContent);
    expect(rows()).toHaveLength(7);
    expect(rows()[0]).toBe('Wed 30 Sept');
    const pager = within(chart).getByRole('navigation', { name: 'Chart days' });
    expect(pager.textContent).toBe('Thu 24 Sept – Wed 30 Sept');
    expect((within(pager).getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(pager).getByRole('button', { name: 'Previous page' }));
    expect(rows()[0]).toBe('Wed 23 Sept');
    expect(within(chart).getByRole('navigation', { name: 'Chart days' }).textContent).toBe('Thu 17 Sept – Wed 23 Sept');
  });

  it('shows no pager for a range that fits in one page', () => {
    const { summary: data, view } = viewOver(input, { from: '2026-09-01', kind: 'custom', to: '2026-09-05' });
    render(<TipProvider><Sessions summary={data} view={view} /></TipProvider>);
    expect(screen.queryByRole('navigation', { name: 'Session list pages' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Chart days' })).toBeNull();
  });

  it('says so when the range holds no session', () => {
    const { summary: data, view } = viewOver(input, { from: '2025-01-01', kind: 'custom', to: '2025-01-31' });
    render(<TipProvider><Sessions summary={data} view={view} /></TipProvider>);
    expect(within(card('Session list')).getByText('No 5-hour session in this range.')).toBeTruthy();
  });
});

describe('sessions tab estimate without the limit', () => {
  afterEach(cleanup);

  // A finished window 30 h ago read 100% (capped), and a calm one 10 h ago read 40%.
  const records = [rec(30 * HOUR_MS), rec(10 * HOUR_MS, { sessionId: 's2' })];
  const snapshots = [reading(29 * HOUR_MS, 100, -26 * HOUR_MS), reading(9 * HOUR_MS, 40, -6 * HOUR_MS)];
  const fitOf = (start: string, extra: Partial<FitSession> = {}): FitSession => ({ demand: 160, estimated: true, floor: 100, hiddenHours: 2.5, hours: 5, pace: 'typical', plan: 'pro', shifts: {}, start, ...extra });
  const withFits = ({ summary, view }: Tab, fits: (windows: FiveHourWindow[]) => FitSession[]): Tab => ({ summary: { ...summary, planFit: { ...summary.planFit, sessions: fits(view.history.sessions.windows) } }, view });
  const cappedOf = (windows: FiveHourWindow[]) => windows.find(w => w.peak === 100)!;
  const rows = () => within(card('Session list')).getAllByRole('row').slice(1);
  /** The "Without the limit" cell of each row, newest first. */
  const cells = () => rows().map(row => row.querySelectorAll('td')[4]!);

  it('writes the estimate of a capped session after its peak, with a tooltip', () => {
    renderTab(withFits(tab(records, snapshots), windows => [fitOf(cappedOf(windows).start)]));
    const headers = within(card('Session list')).getAllByRole('columnheader').map(th => th.textContent);
    // Both windows come from a reading: the source says nothing apart.
    expect(headers.slice(4)).toEqual(['Peak', 'Without the limit']);
    expect(screen.getByRole('button', { name: 'About without the limit' })).toBeTruthy();
    expect(cells().map(cell => cell.textContent)).toEqual(['', '≈ 160%']);
    expect(tipOf(cells()[1]!)).toBe('At least 100%.\n2 h 30 min hidden after 07:00, filled at your typical pace.');
  });

  it('names the own pace of the session in the tooltip when it filled the time, and describes it in the header', () => {
    renderTab(withFits(tab(records, snapshots), windows => [fitOf(cappedOf(windows).start, { pace: 'own' })]));
    expect(tipOf(cells()[1]!)).toBe('At least 100%.\n2 h 30 min hidden after 07:00, filled at this session\'s pace.');
    expect(tipOf(screen.getByRole('button', { name: 'About without the limit' }))).toBe('How much of the limit you\'d have used if it hadn\'t stopped you.');
  });

  it('shows a session on the plan it ran on and names it in the tooltip', () => {
    const planHistory = [{ from: '2026-01-01T00:00:00.000Z', plan: 'max5' as const, source: 'manual' as const }];
    const data = tab(records, snapshots, undefined, [], NOW, planHistory);
    expect(data.summary.planFit.plan).toBe('max5');
    // The Plans tab holds the Pro session on Max: 32% of Max is 160% of Pro.
    renderTab(withFits(data, windows => [fitOf(cappedOf(windows).start, { demand: 32, floor: 20 })]));
    expect(cells()[1]!.textContent).toBe('≈ 160%');
    expect(tipOf(cells()[1]!)).toBe('At least 100% of Pro.\n2 h 30 min hidden after 07:00, filled at your typical pace.');
  });

  it('leaves the cell empty when the estimate equals the peak', () => {
    renderTab(withFits(tab(records, snapshots), windows => [fitOf(cappedOf(windows).start, { demand: 100, hiddenHours: 0 })]));
    // Empty on every row: the column goes.
    expect(screen.queryByRole('button', { name: 'About without the limit' })).toBeNull();
  });

  it('leaves the timeline and the stats as they are', () => {
    const data = tab(records, snapshots);
    renderTab(data);
    const before = card('5-hour sessions').innerHTML;
    cleanup();
    renderTab(withFits(data, windows => [fitOf(cappedOf(windows).start)]));
    expect(card('5-hour sessions').innerHTML).toEqual(before);
    expect(card('5-hour sessions').textContent).not.toContain('160');
  });

  it('shows the estimate over a range only for the sessions the Plans tab compares', () => {
    const input = { endpointEnabled: true, events: [], now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' };
    const { summary: data, view } = viewOver(input, { from: '2026-10-01', kind: 'custom', to: '2026-10-03' });
    const capped = cappedOf(view.history.sessions.windows);
    const other = view.history.sessions.windows.find(w => w !== capped)!;
    // Both sessions read above their peak, but only the capped one is in the fit.
    const shown: Summary = { ...data, planFit: { ...data.planFit, sessions: [fitOf(capped.start)] } };
    render(<TipProvider><Sessions summary={shown} view={view} /></TipProvider>);
    expect(other.peak).toBe(40);
    expect(cells().map(cell => cell.textContent)).toEqual(['', '≈ 160%']);
  });
});

describe('sessions tab list pages', () => {
  afterEach(cleanup);

  // Two sessions a day, at 02:00 and 10:00, from 1 Sep to 30 Sep, UTC: 14 in the 7 days shown.
  const stamps = Array.from({ length: 30 }, (_, i) => [2, 10].map(hour => new Date(Date.parse('2026-09-01T00:00:00Z') + i * 86_400_000 + hour * HOUR_MS).toISOString())).flat();
  const input = { endpointEnabled: true, now: NOW, planHistory: [], records: stamps.map(ts => rec(NOW - Date.parse(ts), { sessionId: ts })), snapshots: [], timeZone: 'UTC' };
  const renderOver = () => {
    const { summary: data, view } = viewOver(input, { from: '2026-09-01', kind: 'custom', to: '2026-09-30' });
    return render(<TipProvider><Sessions summary={data} view={view} /></TipProvider>);
  };
  const rows = () => within(card('Session list')).getAllByRole('row').slice(1);

  it('pages the list by 10, newest first', () => {
    renderOver();
    expect(rows()).toHaveLength(10);
    expect(rows()[0]!.textContent).toContain('Wed 30 Sept · 10:00');
    const list = card('Session list');
    expect(within(list).getByRole('navigation', { name: 'Session list pages' })).toBeTruthy();
    expect(list.querySelector('.card-foot')!.textContent).toBe('Page 1 of 2');
    expect((within(list).getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(list).getByRole('button', { name: 'Next page' }));
    expect(rows()).toHaveLength(4);
    expect(list.querySelector('.card-foot')!.textContent).toBe('Page 2 of 2');
    expect((within(list).getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('goes back to the first page when the chart moves to other days', () => {
    renderOver();
    fireEvent.click(within(card('Session list')).getByRole('button', { name: 'Next page' }));
    expect(card('Session list').querySelector('.card-foot')!.textContent).toBe('Page 2 of 2');
    fireEvent.click(within(card('5-hour sessions')).getByRole('button', { name: 'Previous page' }));
    expect(card('Session list').querySelector('.card-foot')!.textContent).toBe('Page 1 of 2');
    expect(rows()[0]!.textContent).toContain('Wed 23 Sept · 10:00');
  });

  it('counts the sessions of the days shown in the tiles', () => {
    renderOver();
    expect(tileValue('Sessions')).toBe('14');
    expect(card('Session list').querySelector('.card-subtitle')!.textContent).toBe('14 sessions');
  });
});

describe('sessions tab columns', () => {
  afterEach(cleanup);

  it('shows the source only when the windows differ in it', () => {
    // A window with a reading (24 h ago) and one without (2 h ago).
    renderTab(tab([rec(24 * HOUR_MS), rec(2 * HOUR_MS, { sessionId: 's2' })], [reading(23 * HOUR_MS, 40, -20 * HOUR_MS)]));
    const headers = within(card('Session list')).getAllByRole('columnheader').map(th => th.textContent);
    expect(headers.at(-1)).toBe('Source');
    expect(within(card('Session list')).getAllByRole('row').slice(1).map(row => row.lastElementChild!.textContent)).toEqual(['estimated', 'reading']);
  });

  it('says so when the days shown hold no session but others of the range do', () => {
    // One session on 1 Sep: the first 7 days shown, the last of the range, are empty.
    const input = { endpointEnabled: true, now: NOW, planHistory: [], records: [rec(NOW - Date.parse('2026-09-01T10:00:00Z'))], snapshots: [], timeZone: 'UTC' };
    const { summary: data, view } = viewOver(input, { from: '2026-09-01', kind: 'custom', to: '2026-09-30' });
    render(<TipProvider><Sessions summary={data} view={view} /></TipProvider>);
    expect(within(card('Session list')).getByText('No 5-hour session in these 7 days.')).toBeTruthy();
    expect(tileValue('Sessions')).toBe('0');
    expect(tileValue('Median peak')).toBe('–');
    expect(tile('Hit the limit').className).toBe('tile');
  });

  it('leaves out the empty "Without the limit" column of a list with a single row', () => {
    renderTab(tab([rec(2 * HOUR_MS)]));
    expect(within(card('Session list')).getAllByRole('row')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'About without the limit' })).toBeNull();
  });
});
