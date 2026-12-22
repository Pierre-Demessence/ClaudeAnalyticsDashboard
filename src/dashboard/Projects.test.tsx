import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { HistoryView } from '@/dashboard/history';
import type { PickedFilters } from '@/dashboard/tabs';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { previousRange } from '@/core/range';
import { buildRanged } from '@/core/ranged';
import { anonymizeRanged } from '@/dashboard/anonymize';
import { formatTokenCount, formatWeekdayDate } from '@/dashboard/format';
import { Projects } from '@/dashboard/Projects';
import { NEW_PROJECT_LIST } from '@/dashboard/projectsData';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';

/** A Monday noon: the hours before it are on its day in every zone a test runs in. */
const NOW = Date.parse('2026-10-19T12:00:00Z');
const WEEK: RangeChoice = { back: 0, kind: 'preset', preset: 'week' };
const ALL: RangeChoice = { back: 0, kind: 'preset', preset: 'all' };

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

function inputOf(records: UsageRecord[]): SummaryInput {
  const resetsAt = new Date(NOW + 3 * DAY_MS).toISOString();
  return {
    endpointEnabled: true,
    now: NOW,
    planHistory: [],
    records,
    snapshots: [{ source: 'endpoint', ts: new Date(NOW - 10 * 60_000).toISOString(), weekly: 42, weeklyResetsAt: resetsAt }],
    timeZone: 'UTC',
  };
}

/** The view of the Projects tab over `records`, its data as the server answers them under `filters`. */
function viewOf(records: UsageRecord[], filters: PickedFilters = {}, choice: RangeChoice = WEEK): HistoryView {
  const input = inputOf(records);
  const { view } = viewOver(input, choice, undefined, 'projects');
  const history = buildRanged(input, view.range!, { models: filters.models }, { previous: previousRange(choice, view.ctx), view: 'projects' });
  return { ...view, filters, history };
}

/** The tab with its sort and page held outside it, as the app holds them. */
function Tab({ phone = false, shown = true, view }: { phone?: boolean; shown?: boolean; view: HistoryView }) {
  const [list, setList] = useState(NEW_PROJECT_LIST);
  return shown ? <Projects list={list} onList={setList} phone={phone} view={view} /> : null;
}

const renderTab = (view: HistoryView, phone = false) => render(<Tab phone={phone} view={view} />, { wrapper: TipProvider });

const listCard = () => screen.getByRole('heading', { level: 2 }).closest('section')!;
const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const names = () => bodyRows().map(row => row.querySelector('th')!.textContent);
const column = (name: string) => screen.getByRole('columnheader', { name });
const sortBy = (name: string) => fireEvent.click(within(column(name)).getByRole('button'));

/** `count` projects, `app0` the largest. */
const many = (count: number) => Array.from({ length: count }, (_, i) => rec(HOUR_MS + i * 60_000, { cwd: `S:\\Dev\\app${i}`, output: 1_000_000 - i * 10_000, sessionId: `c${i}` }));

/** The text of the CSV the download button saves, and the file's name. */
async function downloaded(): Promise<{ name: string; text: string }> {
  const blobs: Blob[] = [];
  const files: string[] = [];
  const revoke = vi.fn();
  // jsdom has no object URLs.
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = (blob: Blob) => `blob:${blobs.push(blob)}`;
    static revokeObjectURL = revoke;
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    files.push(this.download);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
  await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:1'));
  click.mockRestore();
  vi.unstubAllGlobals();
  return { name: files[0]!, text: await blobs[0]!.text() };
}

describe('projects tab', () => {
  afterEach(cleanup);

  // `app`: two conversations on two days, $60 and 3M tokens. `other`: one, 4M tokens, three quarters read from the cache.
  const records = [
    rec(HOUR_MS, { output: 2_000_000 }),
    rec(DAY_MS, { sessionId: 's4' }),
    rec(2 * DAY_MS, { cacheRead: 3_000_000, cwd: 'S:\\Dev\\other', input: 1_000_000, model: 'claude-haiku-4-5', output: 0, sessionId: 's2' }),
    rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
  ];

  describe('the list', () => {
    it('counts the projects of the period, with their figures and last active day, and no other card', () => {
      renderTab(viewOf(records));
      expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['2 projects']);
      expect(within(screen.getByRole('table')).getAllByRole('columnheader').map(th => th.textContent)).toEqual(['Project', 'Conversations', 'Active days', 'Tokens', 'Cost', 'Cache hit', 'Last active']);
      expect(bodyRows().map(row => [...row.querySelectorAll('th, td:not(.row-open)')].map(cell => cell.textContent))).toEqual([
        ['other', '1', '1', formatTokenCount(4_000_000), '$1.30', '75%', formatWeekdayDate(NOW - 2 * DAY_MS)],
        ['app', '2', '2', formatTokenCount(3_000_000), '$60.00', '—', 'Today'],
      ]);
      expect(tipOf(within(bodyRows()[1]!).getByRole('link'))).toBe('s:\\Dev\\app');
    });

    it('opens a project\'s page from its row, by its key and under the same filters', () => {
      renderTab(viewOf(records, { models: ['claude-haiku-4-5'] }));
      expect(within(bodyRows()[0]!).getByRole('link').getAttribute('href')).toMatch(/^#\/projects\/[0-9a-z]+\?model=claude-haiku-4-5$/);
    });

    it('follows the range picked', () => {
      renderTab(viewOf(records, {}, ALL));
      expect(names()).toContain('old');
    });

    it('shows an empty state for a period without usage', () => {
      renderTab(viewOf([rec(10 * DAY_MS)]));
      expect(screen.getByText('No usage in this period.')).toBeTruthy();
      expect(screen.queryByRole('table')).toBeNull();
    });

    it('keeps only what the filters match', () => {
      renderTab(viewOf(records, { models: ['claude-haiku-4-5'] }));
      expect(names()).toEqual(['other']);
      expect(listCard().textContent).toContain('1 project');
    });

    it('offers to clear filters that match nothing, keeping the unit', () => {
      const onFilter = vi.fn();
      renderTab({ ...viewOf(records, { models: ['claude-sonnet-5-5'], unit: 'usd' }), onFilter });
      expect(screen.getByText('No usage matches these filters.')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(onFilter).toHaveBeenCalledWith({ unit: 'usd' });
    });

    it('hides names, their paths included', () => {
      const view = viewOf(records);
      renderTab({ ...view, history: anonymizeRanged(view.history!) });
      for (const name of names())
        expect(name).toMatch(/^Project \d+$/);
      // A label has no path behind it to show.
      expect(bodyRows()[0]!.querySelector('.cost-name')!.hasAttribute('tabindex')).toBe(false);
      expect(document.body.textContent).not.toMatch(/S:/i);
      // The address names the project by its key alone.
      for (const link of screen.getAllByRole('link'))
        expect(link.getAttribute('href')).toMatch(/^#\/projects\/[0-9a-z]+$/);
    });

    it('says the name of a project without a directory once the table cuts it off', () => {
      renderTab(viewOf([rec(HOUR_MS, { cwd: undefined, project: 'S--Dev-app' })]));
      const name = document.querySelector('.cost-name')!;
      fireEvent.pointerEnter(name, { pointerType: 'mouse' });
      expect(screen.queryByRole('tooltip')).toBeNull();
      Object.defineProperties(name, { clientWidth: { value: 80 }, scrollWidth: { value: 120 } });
      fireEvent.pointerEnter(name, { pointerType: 'mouse' });
      expect(screen.getByRole('tooltip').textContent).toBe('S--Dev-app');
    });
  });

  describe('sorting and pages', () => {
    it('starts with the largest in the unit', () => {
      renderTab(viewOf(records, { unit: 'usd' }));
      expect(column('Cost').getAttribute('aria-sort')).toBe('descending');
      expect(names()).toEqual(['app', 'other']);
    });

    it('sorts on any column, both ways, a name from A first', () => {
      renderTab(viewOf(records));
      expect(column('Tokens').getAttribute('aria-sort')).toBe('descending');
      sortBy('Project');
      expect(column('Project').getAttribute('aria-sort')).toBe('ascending');
      expect(names()).toEqual(['app', 'other']);
      sortBy('Project');
      expect(names()).toEqual(['other', 'app']);
      sortBy('Active days');
      expect(names()).toEqual(['app', 'other']);
      sortBy('Cache hit');
      expect(names()).toEqual(['other', 'app']);
      sortBy('Cache hit');
      expect(names()).toEqual(['app', 'other']);
      sortBy('Last active');
      expect(names()).toEqual(['app', 'other']);
    });

    it('lists 20 to a page', () => {
      renderTab(viewOf(many(22)));
      expect(bodyRows()).toHaveLength(20);
      expect(listCard().textContent).toContain('1–20 of 22');
      fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
      expect(bodyRows()).toHaveLength(2);
      expect(listCard().textContent).toContain('21–22 of 22');
    });

    it('has no pager for one page', () => {
      renderTab(viewOf(records));
      expect(screen.queryByRole('navigation')).toBeNull();
    });

    it('keeps the sort and the page while another tab is open, and starts at the first page on another range', () => {
      const view = viewOf(many(45));
      const { rerender } = renderTab(view);
      sortBy('Project');
      fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
      rerender(<Tab shown={false} view={view} />);
      expect(screen.queryByRole('table')).toBeNull();
      rerender(<Tab view={view} />);
      expect(column('Project').getAttribute('aria-sort')).toBe('ascending');
      expect(listCard().textContent).toContain('21–40 of 45');
      rerender(<Tab view={viewOf(many(45), {}, ALL)} />);
      expect(column('Project').getAttribute('aria-sort')).toBe('ascending');
      expect(listCard().textContent).toContain('1–20 of 45');
    });
  });

  it('downloads every row in the order shown, not the page alone', async () => {
    renderTab(viewOf(records));
    const { name, text } = await downloaded();
    expect(name).toMatch(/^claude-projects-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(text.split('\r\n')).toEqual([
      'project,path,conversations,active_days,tokens,api_cost_usd,cache_hit_percent,last_active',
      'other,s:\\Dev\\other,1,1,4000000,1.3000,75.0,2026-10-17',
      'app,s:\\Dev\\app,2,2,3000000,60.0000,,2026-10-19',
      '',
    ]);
    cleanup();

    renderTab(viewOf(many(22)));
    expect((await downloaded()).text.split('\r\n')).toHaveLength(24);
  });

  describe('on a phone', () => {
    const rows = () => [...document.querySelectorAll('.list-rows li')].map(row => [...row.querySelectorAll('.list-title, .list-sub, .list-value')].map(part => part.textContent));

    it('shows a row per project: its name, conversations, last active day and the unit\'s figure', () => {
      renderTab(viewOf(records), true);
      expect(screen.queryByRole('table')).toBeNull();
      expect(rows()).toEqual([
        ['other', `1 conversation · ${formatWeekdayDate(NOW - 2 * DAY_MS)}`, formatTokenCount(4_000_000)],
        ['app', '2 conversations · today', formatTokenCount(3_000_000)],
      ]);
      expect(screen.getByRole('button', { name: 'Download CSV' })).toBeTruthy();
    });

    it('opens a project\'s page on a tap of its row', () => {
      renderTab(viewOf(records), true);
      for (const link of screen.getAllByRole('link'))
        expect(link.getAttribute('href')).toMatch(/^#\/projects\/[0-9a-z]+$/);
      expect(screen.getAllByRole('link')).toHaveLength(2);
    });

    it('shows the cost in API $', () => {
      renderTab(viewOf(records, { unit: 'usd' }), true);
      expect(rows().map(row => row[2])).toEqual(['$60.00', '$1.30']);
    });
  });
});
