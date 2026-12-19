import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FitSession } from '@/core/planFit';
import type { RangedSummary } from '@/core/ranged';
import type { FiveHourWindow } from '@/core/sessions';
import type { SummaryInput } from '@/core/summary';
import type { ApiEvent, PlanPeriod, Snapshot, UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { HOUR_MS } from '@/core/calibration';
import { buildRanged } from '@/core/ranged';
import { buildSummary } from '@/core/summary';
import { loadRange } from '@/dashboard/api';
import { Sessions } from '@/dashboard/Sessions';
import { TipProvider } from '@/dashboard/Tip';

vi.mock('@/dashboard/api', async importOriginal => ({ ...await importOriginal<typeof import('@/dashboard/api')>(), loadRange: vi.fn() }));

const loadRangeMock = vi.mocked(loadRange);
const NOW = Date.parse('2026-10-03T12:00:00Z');

beforeEach(() => {
  loadRangeMock.mockReset();
});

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

/** What the view reads: the summary, and the input the server builds a range's answer from. */
interface Tab {
  input: SummaryInput;
  summary: Summary;
}

function over(input: SummaryInput): Tab {
  return { input, summary: { ...buildSummary(input), status: {} } };
}

function tab(records: UsageRecord[], snapshots: Snapshot[] = [], limitThreshold?: number, events: ApiEvent[] = [], now = NOW, planHistory: PlanPeriod[] = []): Tab {
  return over({ endpointEnabled: true, events, limitThreshold, now, planHistory, records, snapshots, timeZone: 'UTC' });
}

/** The server's answer to `/api/range`, `edit`ed when a test needs other data. */
const answer = (input: SummaryInput, edit: (ranged: RangedSummary) => RangedSummary = ranged => ranged) => loadRangeMock.mockImplementation(async range => edit(buildRanged(input, range)));

/** The view, once the days it opens on have arrived. */
async function renderTab({ input, summary }: Tab, edit?: (ranged: RangedSummary) => RangedSummary) {
  answer(input, edit);
  const view = render(<TipProvider><Sessions anonymous={false} summary={summary} /></TipProvider>);
  await screen.findByRole('heading', { name: 'By day' });
  return view;
}

/** The windows of the 7 days ending 3 Oct, where the view opens. */
const latestWindows = ({ input }: Tab) => buildRanged(input, { from: Date.parse('2026-09-27T00:00:00Z'), to: Date.parse('2026-10-04T00:00:00Z') }).sessions.windows;
/** The summary tile named `label`. */
const tile = (label: string) => [...within(screen.getByRole('group', { name: 'Sessions summary' })).getAllByText(label, { selector: '.tile-label' })][0]!.closest('.tile')!;
const tileValue = (label: string) => tile(label).querySelector('.tile-value')!.textContent;
const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

describe('sessions tab', () => {
  afterEach(cleanup);

  it('shows empty states without any window', async () => {
    await renderTab(tab([]));
    expect(within(card('By day')).getByText('No 5-hour session in these 7 days.')).toBeTruthy();
    expect(within(card('Session list')).getByText('No 5-hour session in these 7 days.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Sessions summary' })).toBeNull();
  });

  it('names the threshold and flags the windows that hit it', async () => {
    // A finished window 30 h ago read at 97%, and the one in progress (resets in 2 h) at 40%.
    await renderTab(tab([rec(30 * HOUR_MS), rec(2 * HOUR_MS, { cwd: 'S:\\Dev\\tool', sessionId: 's2' })], [reading(28 * HOUR_MS, 97, -27 * HOUR_MS), reading(HOUR_MS, 40, 2 * HOUR_MS)]));
    expect(tileValue('Hit the limit')).toBe('1');
    expect(tile('Hit the limit').className).toContain('tile-cap');
    expect(tipOf(within(tile('Hit the limit') as HTMLElement).getByRole('button', { name: 'About hit the limit' }))).toContain('reached 95%');
    const rows = within(card('Session list')).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('in progress');
    expect(card('By day').querySelectorAll('.session-label .wk-now')).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('tool');
    expect(rows[1]!.textContent).toContain('97%');
    expect(rows[1]!.querySelector('.session-peak-bar.capped')).toBeTruthy();
    expect(rows[1]!.querySelector('.session-peak-icon svg')).toBeTruthy();
    expect(rows[0]!.querySelector('.session-peak-icon svg')).toBeNull();
    expect(rows[0]!.querySelector('.session-peak-bar.capped')).toBeNull();
  });

  it('draws an estimated session at the limit as a hit, its peak marked as an estimate', async () => {
    // The session read at 97%, as if estimated from the transcripts alone.
    await renderTab(tab([rec(30 * HOUR_MS)], [reading(28 * HOUR_MS, 97, -27 * HOUR_MS)]), (ranged) => {
      const { windows } = ranged.sessions;
      windows[0] = { ...windows[0]!, capped: true, peakEstimated: true, source: 'estimated' };
      return ranged;
    });
    const row = within(card('Session list')).getAllByRole('row')[1]!;
    expect(row.querySelector('.session-peak-bar.capped')).toBeTruthy();
    expect(row.querySelector('.session-peak-bar.estimated')).toBeNull();
    expect(row.querySelector('.session-peak-icon svg')).toBeTruthy();
    expect(row.querySelector('.session-peak-text')!.textContent).toBe('~97%');
    expect(card('By day').querySelector('.session-block.estimated.capped')).toBeTruthy();
    expect(tileValue('Hit the limit')).toBe('1');
    expect(tipOf(within(tile('Hit the limit') as HTMLElement).getByRole('button', { name: 'About hit the limit' }))).toContain('measured or estimated (~) peak reached 95%');
  });

  describe('today and now', () => {
    afterEach(() => vi.useRealTimers());

    it('names today and marks the current time on its row', async () => {
      vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
      await renderTab(tab([rec(30 * HOUR_MS)]));
      const timeline = card('By day');
      const today = timeline.querySelector('.session-day.today')!;
      expect(today.textContent).toBe('Sat 3 Octtoday');
      expect(timeline.querySelectorAll('.session-day-relative')).toHaveLength(1);
      const marks = timeline.querySelectorAll<HTMLElement>('.session-now-mark');
      expect(marks).toHaveLength(1);
      expect(marks[0]!.style.left).toBe('50%');
      expect(marks[0]!.closest('.session-row')).toBe(today.closest('.session-row'));
      expect(tipOf(marks[0]!)).toBe('Now 12:00');
    });

    it('adds tomorrow above today while the window in progress runs past midnight', async () => {
      // 22:00, in a window opened at 21:30 that ends at 02:30.
      const late = NOW + 10 * HOUR_MS;
      vi.useFakeTimers({ now: late, toFake: ['Date'] });
      await renderTab(tab([rec(-9.5 * HOUR_MS)], [], undefined, [], late));
      const days = [...card('By day').querySelectorAll('.session-day')].map(day => day.textContent);
      expect(days.slice(0, 2)).toEqual(['Sun 4 Octtomorrow', 'Sat 3 Octtoday']);
      expect(days).toHaveLength(8);
    });
  });

  it('follows a custom threshold', async () => {
    await renderTab(tab([rec(HOUR_MS)], [reading(HOUR_MS, 40, 2 * HOUR_MS)], 50));
    expect(tipOf(within(tile('Hit the limit') as HTMLElement).getByRole('button', { name: 'About hit the limit' }))).toContain('reached 50%');
    expect(screen.getByText('peak ≥ 50%')).toBeTruthy();
  });

  it('marks estimated windows and gives each block a tooltip', async () => {
    await renderTab(tab([rec(30 * HOUR_MS)]));
    const [row] = within(card('Session list')).getAllByRole('row').slice(1);
    expect(row!.textContent).toContain('estimated');
    expect(row!.textContent).toContain('–');
    const block = card('By day').querySelector('.session-block.estimated')!;
    // The block shows the peak and the source: the tooltip leaves them out.
    expect(tipOf(block)).toBe('Fri 2 Oct · 06:00–11:00 · $20.00\n1 messages');
  });

  it('dims the other windows while one is focused', async () => {
    await renderTab(tab([rec(30 * HOUR_MS), rec(2 * HOUR_MS, { sessionId: 's2' })]));
    const blocks = [...card('By day').querySelectorAll('.session-block')];
    expect(blocks).toHaveLength(2);
    fireEvent.focus(blocks[0]!);
    expect(blocks.map(block => block.classList.contains('dimmed'))).toEqual([false, true]);
    fireEvent.blur(blocks[0]!);
    expect(blocks.some(block => block.classList.contains('dimmed'))).toBe(false);
  });

  it('shows more than two projects as "+n", all in the tooltip', async () => {
    await renderTab(tab(['a', 'b', 'c'].map((name, i) => rec(30 * HOUR_MS - i * 60_000, { cwd: `S:\\Dev\\${name}`, sessionId: name }))));
    const cell = within(card('Session list')).getByText(/\+1$/);
    expect(tipOf(cell)).toContain('s:\\Dev\\c');
  });

  describe('rate-limit hits seen in the transcripts', () => {
    // The window in progress (resets in 2 h) was blocked 1 h ago, at 11:00.
    const hit: ApiEvent = { key: 'hit-1', kind: 'limit', limitType: 'five_hour', resetsAt: new Date(NOW + 2 * HOUR_MS).toISOString(), ts: new Date(NOW - HOUR_MS).toISOString() };
    const blockedTab = () => renderTab(tab([rec(2 * HOUR_MS)], [reading(HOUR_MS, 40, 2 * HOUR_MS)], undefined, [hit]));

    it('counts a blocked window as one that hit the limit, at 100%', async () => {
      await blockedTab();
      expect(screen.getByText('1 blocked by a rate limit')).toBeTruthy();
      expect(tileValue('Hit the limit')).toBe('1');
      expect(card('By day').querySelector('.session-block.capped .session-label')!.textContent).toContain('100%');
      const [row] = within(card('Session list')).getAllByRole('row').slice(1);
      expect(row!.querySelector('.session-peak-text')!.textContent).toBe('100%');
      expect(row!.querySelector('.session-peak-bar.capped')).toBeTruthy();
    });

    it('marks the block and the list row with the blocked icon only and the time, and names the hit in the tooltip', async () => {
      await blockedTab();
      const timeline = card('By day');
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

    it('shows no mark without a hit', async () => {
      await renderTab(tab([rec(2 * HOUR_MS)], [reading(HOUR_MS, 40, 2 * HOUR_MS)]));
      expect(document.querySelectorAll('.session-block .icon-blocked, .session-peak-blocked')).toHaveLength(0);
    });
  });
});

describe('sessions view paging', () => {
  afterEach(cleanup);

  // One session a day at 10:00 from 1 Sep to 3 Oct, UTC: 3 Oct is a Saturday.
  const stamps = Array.from({ length: 33 }, (_, i) => new Date(Date.parse('2026-09-01T10:00:00Z') + i * 86_400_000).toISOString());
  const data = over({ endpointEnabled: true, now: NOW, planHistory: [], records: stamps.map(ts => rec(NOW - Date.parse(ts), { sessionId: ts })), snapshots: [], timeZone: 'UTC' });
  const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
  /** The days the `n`th request asked for, 1-based. */
  const asked = (n: number) => loadRangeMock.mock.calls[n - 1]![0];
  const chart = () => card('By day');
  const button = (name: 'Next page' | 'Previous page') => within(within(chart()).getByRole('navigation', { name: 'Days' })).getByRole('button', { name }) as HTMLButtonElement;
  const pagerText = () => within(chart()).getByRole('navigation', { name: 'Days' }).textContent;
  const rows = () => within(card('Session list')).getAllByRole('row').slice(1).map(row => row.querySelector('th')!.textContent!.split(' · ')[0]);

  it('opens on the 7 days ending today and asks for those only', async () => {
    await renderTab(data);
    expect(loadRangeMock).toHaveBeenCalledTimes(1);
    expect(asked(1)).toEqual({ from: day('2026-09-27'), to: day('2026-10-04') });
    expect(pagerText()).toBe('Sun 27 Sept – Sat 3 Oct');
    expect(tileValue('Sessions')).toBe('7');
    expect(tile('Sessions').querySelector('.tile-foot')!.textContent).toBe('in these 7 days');
    expect(rows()).toEqual(['Sat 3 Oct', 'Fri 2 Oct', 'Thu 1 Oct', 'Wed 30 Sept', 'Tue 29 Sept', 'Mon 28 Sept', 'Sun 27 Sept']);
    expect(card('Session list').querySelector('.card-subtitle')!.textContent).toBe('7 sessions');
    expect([...chart().querySelectorAll('.session-day')]).toHaveLength(7);
    expect(button('Next page').disabled).toBe(true);
    expect(button('Previous page').disabled).toBe(false);
  });

  it('steps 7 days back with the left arrow, the chart, the tiles and the list following', async () => {
    await renderTab(data);
    fireEvent.click(button('Previous page'));
    await waitFor(() => expect(rows()[0]).toBe('Sat 26 Sept'));
    expect(asked(2)).toEqual({ from: day('2026-09-20'), to: day('2026-09-27') });
    expect(pagerText()).toBe('Sun 20 Sept – Sat 26 Sept');
    expect(rows()).toHaveLength(7);
    expect(tileValue('Sessions')).toBe('7');
    expect(chart().querySelector('.session-day')!.textContent).toBe('Sat 26 Sept');
    expect(button('Next page').disabled).toBe(false);
  });

  it('steps forward again to the latest days, and no further', async () => {
    await renderTab(data);
    fireEvent.click(button('Previous page'));
    await waitFor(() => expect(rows()[0]).toBe('Sat 26 Sept'));
    fireEvent.click(button('Next page'));
    await waitFor(() => expect(rows()[0]).toBe('Sat 3 Oct'));
    expect(asked(3)).toEqual(asked(1));
    expect(button('Next page').disabled).toBe(true);
  });

  it('stops going back on the page holding the first stored message', async () => {
    await renderTab(data);
    // The first message is on 1 Sep, in the days 30 Aug – 5 Sep: the fourth page back.
    for (const expected of ['Sat 26 Sept', 'Sat 19 Sept', 'Sat 12 Sept']) {
      fireEvent.click(button('Previous page'));
      await waitFor(() => expect(rows()[0]).toBe(expected));
      expect(button('Previous page').disabled).toBe(false);
    }
    fireEvent.click(button('Previous page'));
    await waitFor(() => expect(rows()[0]).toBe('Sat 5 Sept'));
    expect(pagerText()).toBe('Sun 30 Aug – Sat 5 Sept');
    expect(button('Previous page').disabled).toBe(true);
    expect(loadRangeMock).toHaveBeenCalledTimes(5);
    expect(rows()).toEqual(['Sat 5 Sept', 'Fri 4 Sept', 'Thu 3 Sept', 'Wed 2 Sept', 'Tue 1 Sept']);
  });

  it('aborts the request of a page left by quick stepping', async () => {
    const signals: (AbortSignal | undefined)[] = [];
    loadRangeMock.mockImplementation((range, signal) => {
      signals.push(signal);
      // Only the opening days answer; the others stay pending.
      return signals.length === 1 ? Promise.resolve(buildRanged(data.input, range)) : new Promise(() => {});
    });
    render(<TipProvider><Sessions anonymous={false} summary={data.summary} /></TipProvider>);
    await screen.findByRole('heading', { name: 'By day' });
    fireEvent.click(button('Previous page'));
    fireEvent.click(button('Previous page'));
    expect(signals).toHaveLength(3);
    expect(signals[1]!.aborted).toBe(true);
    expect(signals[2]!.aborted).toBe(false);
    expect(asked(3)).toEqual({ from: day('2026-09-13'), to: day('2026-09-20') });
    // The days of the page before stay on screen, dimmed, until the new ones arrive.
    expect(document.querySelector('.range-content.loading')).toBeTruthy();
  });

  it('shows the error of a failed request as a history tab does, keeping the arrows', async () => {
    await renderTab(data);
    loadRangeMock.mockRejectedValue(new Error('Range failed'));
    fireEvent.click(button('Previous page'));
    expect((await screen.findByRole('alert')).textContent).toContain('Range failed');
    expect(button('Next page').disabled).toBe(false);
  });

  it('reloads the latest days with each summary reload, and older ones never', async () => {
    const view = await renderTab(data);
    const later = { ...data.summary, generatedAt: new Date(NOW + 60_000).toISOString() };
    const reload = (summary: typeof later) => view.rerender(<TipProvider><Sessions anonymous={false} summary={summary} /></TipProvider>);
    reload(later);
    await waitFor(() => expect(loadRangeMock).toHaveBeenCalledTimes(2));
    expect(asked(2)).toEqual(asked(1));
    fireEvent.click(button('Previous page'));
    await waitFor(() => expect(loadRangeMock).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(rows()[0]).toBe('Sat 26 Sept'));
    reload({ ...later, generatedAt: new Date(NOW + 120_000).toISOString() });
    expect(loadRangeMock).toHaveBeenCalledTimes(3);
  });

  it('shows no real project name with Hide names on', async () => {
    answer(data.input);
    render(<TipProvider><Sessions anonymous summary={data.summary} /></TipProvider>);
    await screen.findByRole('heading', { name: 'By day' });
    const [cell] = card('Session list').querySelectorAll('.session-projects');
    expect(cell!.textContent).toBe('Project 1');
    expect(tipOf(cell!)).toBe('Project 1');
    expect(card('Session list').textContent).not.toContain('Dev');
  });

  it('keeps the arrows on days without a session, and says so', async () => {
    // The only session is 30 days old: the days shown are empty, and so are the pages before.
    await renderTab(tab([rec(30 * 24 * HOUR_MS)]));
    expect(within(chart()).getByText('No 5-hour session in these 7 days.')).toBeTruthy();
    expect(within(card('Session list')).getByText('No 5-hour session in these 7 days.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Sessions summary' })).toBeNull();
    expect(button('Previous page').disabled).toBe(false);
    expect(button('Next page').disabled).toBe(true);
  });
});

describe('sessions tab estimate without the limit', () => {
  afterEach(cleanup);

  // A finished window 30 h ago read 100% (capped), and a calm one 10 h ago read 40%.
  const records = [rec(30 * HOUR_MS), rec(10 * HOUR_MS, { sessionId: 's2' })];
  const snapshots = [reading(29 * HOUR_MS, 100, -26 * HOUR_MS), reading(9 * HOUR_MS, 40, -6 * HOUR_MS)];
  const fitOf = (start: string, extra: Partial<FitSession> = {}): FitSession => ({ demand: 160, estimated: true, floor: 100, hiddenHours: 2.5, hours: 5, pace: 'typical', plan: 'pro', shifts: {}, start, ...extra });
  const withFits = (data: Tab, fits: (windows: FiveHourWindow[]) => FitSession[]): Tab => ({ ...data, summary: { ...data.summary, planFit: { ...data.summary.planFit, sessions: fits(latestWindows(data)) } } });
  const cappedOf = (windows: FiveHourWindow[]) => windows.find(w => w.peak === 100)!;
  const rows = () => within(card('Session list')).getAllByRole('row').slice(1);
  /** The "Without the limit" cell of each row, newest first. */
  const cells = () => rows().map(row => row.querySelectorAll('td')[4]!);

  it('writes the estimate of a capped session after its peak, with a tooltip', async () => {
    await renderTab(withFits(tab(records, snapshots), windows => [fitOf(cappedOf(windows).start)]));
    const headers = within(card('Session list')).getAllByRole('columnheader').map(th => th.textContent);
    // Both windows come from a reading: the source says nothing apart.
    expect(headers.slice(4)).toEqual(['Peak', 'Without the limit']);
    expect(screen.getByRole('button', { name: 'About without the limit' })).toBeTruthy();
    expect(cells().map(cell => cell.textContent)).toEqual(['', '≈ 160%']);
    expect(tipOf(cells()[1]!)).toBe('At least 100%.\n2 h 30 min hidden after 07:00, filled at your typical pace.');
  });

  it('names the own pace of the session in the tooltip when it filled the time, and describes it in the header', async () => {
    await renderTab(withFits(tab(records, snapshots), windows => [fitOf(cappedOf(windows).start, { pace: 'own' })]));
    expect(tipOf(cells()[1]!)).toBe('At least 100%.\n2 h 30 min hidden after 07:00, filled at this session\'s pace.');
    expect(tipOf(screen.getByRole('button', { name: 'About without the limit' }))).toBe('How much of the limit you\'d have used if it hadn\'t stopped you.');
  });

  it('shows a session on the plan it ran on and names it in the tooltip', async () => {
    const planHistory = [{ from: '2026-01-01T00:00:00.000Z', plan: 'max5' as const, source: 'manual' as const }];
    const data = tab(records, snapshots, undefined, [], NOW, planHistory);
    expect(data.summary.planFit.plan).toBe('max5');
    // The Plans tab holds the Pro session on Max: 32% of Max is 160% of Pro.
    await renderTab(withFits(data, windows => [fitOf(cappedOf(windows).start, { demand: 32, floor: 20 })]));
    expect(cells()[1]!.textContent).toBe('≈ 160%');
    expect(tipOf(cells()[1]!)).toBe('At least 100% of Pro.\n2 h 30 min hidden after 07:00, filled at your typical pace.');
  });

  it('leaves the cell empty when the estimate equals the peak', async () => {
    await renderTab(withFits(tab(records, snapshots), windows => [fitOf(cappedOf(windows).start, { demand: 100, hiddenHours: 0 })]));
    // Empty on every row: the column goes.
    expect(screen.queryByRole('button', { name: 'About without the limit' })).toBeNull();
  });

  it('leaves the timeline and the stats as they are', async () => {
    const data = tab(records, snapshots);
    await renderTab(data);
    const before = card('By day').innerHTML;
    cleanup();
    await renderTab(withFits(data, windows => [fitOf(cappedOf(windows).start)]));
    expect(card('By day').innerHTML).toEqual(before);
    expect(card('By day').textContent).not.toContain('160');
  });

  it('shows the estimate only for the sessions the Plans tab compares', async () => {
    const data = tab(records, snapshots);
    const windows = latestWindows(data);
    const capped = cappedOf(windows);
    const other = windows.find(w => w !== capped)!;
    // Both sessions read above their peak, but only the capped one is in the fit.
    await renderTab(withFits(data, () => [fitOf(capped.start)]));
    expect(other.peak).toBe(40);
    expect(cells().map(cell => cell.textContent)).toEqual(['', '≈ 160%']);
  });
});

describe('sessions tab list pages', () => {
  afterEach(cleanup);

  // Two sessions a day, at 02:00 and 10:00, from 1 Sep to 3 Oct, UTC: 14 in the 7 days shown.
  const stamps = Array.from({ length: 33 }, (_, i) => [2, 10].map(hour => new Date(Date.parse('2026-09-01T00:00:00Z') + i * 86_400_000 + hour * HOUR_MS).toISOString())).flat();
  const data = over({ endpointEnabled: true, now: NOW, planHistory: [], records: stamps.map(ts => rec(NOW - Date.parse(ts), { sessionId: ts })), snapshots: [], timeZone: 'UTC' });
  const rows = () => within(card('Session list')).getAllByRole('row').slice(1);

  it('pages the list by 10, newest first', async () => {
    await renderTab(data);
    expect(rows()).toHaveLength(10);
    expect(rows()[0]!.textContent).toContain('Sat 3 Oct · 10:00');
    const list = card('Session list');
    expect(within(list).getByRole('navigation', { name: 'Session list pages' })).toBeTruthy();
    expect(list.querySelector('.card-foot')!.textContent).toBe('Page 1 of 2');
    expect((within(list).getByRole('button', { name: 'Previous page' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(list).getByRole('button', { name: 'Next page' }));
    expect(rows()).toHaveLength(4);
    expect(list.querySelector('.card-foot')!.textContent).toBe('Page 2 of 2');
    expect((within(list).getByRole('button', { name: 'Next page' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('goes back to the first page when the chart moves to other days', async () => {
    await renderTab(data);
    fireEvent.click(within(card('Session list')).getByRole('button', { name: 'Next page' }));
    expect(card('Session list').querySelector('.card-foot')!.textContent).toBe('Page 2 of 2');
    fireEvent.click(within(card('By day')).getByRole('button', { name: 'Previous page' }));
    await waitFor(() => expect(rows()[0]!.textContent).toContain('Sat 26 Sept · 10:00'));
    expect(card('Session list').querySelector('.card-foot')!.textContent).toBe('Page 1 of 2');
  });

  it('counts the sessions of the days shown in the tiles', async () => {
    await renderTab(data);
    expect(tileValue('Sessions')).toBe('14');
    expect(card('Session list').querySelector('.card-subtitle')!.textContent).toBe('14 sessions');
  });
});

describe('sessions tab columns', () => {
  afterEach(cleanup);

  it('shows the source only when the windows differ in it', async () => {
    // A window with a reading (24 h ago) and one without (2 h ago).
    await renderTab(tab([rec(24 * HOUR_MS), rec(2 * HOUR_MS, { sessionId: 's2' })], [reading(23 * HOUR_MS, 40, -20 * HOUR_MS)]));
    const headers = within(card('Session list')).getAllByRole('columnheader').map(th => th.textContent);
    expect(headers.at(-1)).toBe('Source');
    expect(within(card('Session list')).getAllByRole('row').slice(1).map(row => row.lastElementChild!.textContent)).toEqual(['estimated', 'reading']);
  });

  it('leaves out the empty "Without the limit" column of a list with a single row', async () => {
    await renderTab(tab([rec(2 * HOUR_MS)]));
    expect(within(card('Session list')).getAllByRole('row')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'About without the limit' })).toBeNull();
  });
});
