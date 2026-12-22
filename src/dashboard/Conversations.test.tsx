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
import { Conversations } from '@/dashboard/Conversations';
import { NEW_LIST } from '@/dashboard/conversationsData';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.now();
const WEEK: RangeChoice = { back: 0, kind: 'preset', preset: 'week' };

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
    titles: { s1: { title: 'Build the tab' }, s3: { title: 'Réglages du thème' } },
  };
}

/** The view of the Conversations tab over `records`, its data as the server answers them under `filters`. */
function viewOf(records: UsageRecord[], filters: PickedFilters = {}, choice: RangeChoice = WEEK): HistoryView {
  const input = inputOf(records);
  const { view } = viewOver(input, choice, undefined, 'conversations');
  const history = buildRanged(input, view.range!, { models: filters.models }, { previous: previousRange(choice, view.ctx), view: 'conversations' });
  return { ...view, filters, history };
}

/** The tab with its search, sort and page held outside it, as the app holds them. */
function Tab({ phone = false, shown = true, view }: { phone?: boolean; shown?: boolean; view: HistoryView }) {
  const [list, setList] = useState(NEW_LIST);
  return shown ? <Conversations list={list} onList={setList} phone={phone} view={view} /> : null;
}

const renderTab = (view: HistoryView, phone = false) => render(<Tab phone={phone} view={view} />, { wrapper: TipProvider });

const listCard = () => screen.getByRole('table').closest('section')!;
const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const names = () => bodyRows().map(row => row.querySelector('th span')!.textContent);
const cells = (row: HTMLElement) => [...row.querySelectorAll('td:not(.conversation-open)')].map(cell => cell.textContent);
const headings = () => screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent);
const column = (name: string) => screen.getByRole('columnheader', { name });
const search = (text: string) => fireEvent.change(screen.getByRole('searchbox', { name: 'Search conversations' }), { target: { value: text } });
const stats = () => screen.getByRole('heading', { name: 'Conversations by size' }).closest('section')!.querySelector('.spread-stats')!.textContent;

/** `count` conversations, `c0` the largest. */
const many = (count: number) => Array.from({ length: count }, (_, i) => rec(HOUR_MS + i * 60_000, { cwd: `S:\\Dev\\app${i}`, output: 1_000_000 - i * 10_000, sessionId: `c${i}` }));

describe('conversations tab', () => {
  afterEach(cleanup);

  const records = [
    rec(HOUR_MS, { gitBranch: 'main' }),
    rec(2 * HOUR_MS, { agentType: 'Explore', gitBranch: 'main', model: 'claude-haiku-4-5', sidechain: true }),
    rec(3 * HOUR_MS, { cacheRead: 3_000_000, cwd: 'S:\\Dev\\other', input: 1_000_000, output: 0, sessionId: 's2' }),
    rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
  ];

  describe('the list', () => {
    it('counts every conversation of the period, named by title, else by where it ran', () => {
      renderTab(viewOf(records));
      expect(headings()).toEqual(['Conversations by size', '2 conversations']);
      expect(bodyRows().map(row => row.querySelector('th')!.textContent)).toEqual(['other', 'Build the tab' + 'app · main']);
    });

    it('gives each its models, calls, tokens, cost, cache hit and subagent share', () => {
      renderTab(viewOf(records));
      const [other, titled] = bodyRows().map(cells);
      // Models, started, active time, calls, tokens, cost, cache hit, subagents.
      expect(titled!.slice(0, 1)).toEqual(['Opus, Haiku']);
      expect(titled!.slice(3)).toEqual(['2', '2.00m', '$25.00', '—', '50%']);
      expect(other!.slice(3)).toEqual(['1', '4.00m', '$4.60', '75%', '—']);
    });

    it('gives the subagent share of the unit', () => {
      renderTab(viewOf(records, { unit: 'usd' }));
      expect(cells(bodyRows()[0]!).at(-1)).toBe('20%');
    });

    it('gives each its active time, leaving out the pauses', () => {
      renderTab(viewOf([rec(3 * HOUR_MS), rec(3 * HOUR_MS - 10 * 60_000), rec(HOUR_MS)]));
      expect(cells(bodyRows()[0]!)[2]).toBe('10 min');
    });

    it('gives the project\'s path in a tooltip on a row\'s name', () => {
      renderTab(viewOf(records));
      fireEvent.focus(screen.getByText('Build the tab'));
      // The drive letter is lower-cased where projects are told apart.
      expect(screen.getByRole('tooltip').textContent).toBe('s:\\Dev\\app');
    });

    it('makes each row one link to its page, the list\'s filters kept', () => {
      renderTab(viewOf(records, { unit: 'usd' }));
      const links = bodyRows().map(row => within(row).getAllByRole('link'));
      expect(links.map(row => row.map(link => link.getAttribute('href')))).toEqual([['#/conversations/s1?unit=usd'], ['#/conversations/s2?unit=usd']]);
      fireEvent.focus(links[0]![0]!);
      expect(screen.getByRole('tooltip').textContent).toBe('s:\\Dev\\app');
    });

    it('links the models too, which stand above the row\'s link for their tooltip', () => {
      renderTab(viewOf(records, { unit: 'usd' }));
      const cell = bodyRows()[0]!.querySelector('.conversation-models')!;
      const link = cell.querySelector('a')!;
      expect(link.getAttribute('href')).toBe('#/conversations/s1?unit=usd');
      // For the pointer alone: the keyboard and screen readers keep one link a row, and still read the models.
      expect(link.getAttribute('aria-hidden')).toBe('true');
      expect(link.tabIndex).toBe(-1);
      expect(cell.textContent).toBe('Opus, Haiku');
    });

    it('shows twenty a page', () => {
      renderTab(viewOf(many(22)));
      expect(headings()).toContain('22 conversations');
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

    it('lists the conversations the filters match', () => {
      renderTab(viewOf(records, { models: ['claude-haiku-4-5'] }));
      expect(headings()).toContain('1 conversation');
      expect(cells(bodyRows()[0]!)[0]).toBe('Haiku');
    });

    it('masks names, paths and branches with names hidden', () => {
      const view = viewOf(records);
      renderTab({ ...view, history: anonymizeRanged(view.history!) });
      expect(listCard().textContent).not.toMatch(/Build the tab|app|other|main/);
    });
  });

  describe('sorting', () => {
    it('starts with the largest first, in the unit', () => {
      renderTab(viewOf(records));
      expect(column('Tokens').getAttribute('aria-sort')).toBe('descending');
      expect(names()).toEqual(['other', 'Build the tab']);
      cleanup();
      renderTab(viewOf(records, { unit: 'usd' }));
      expect(column('Cost').getAttribute('aria-sort')).toBe('descending');
      expect(names()).toEqual(['Build the tab', 'other']);
    });

    it('turns a column round when picked again, a name starting from A', () => {
      renderTab(viewOf(records));
      fireEvent.click(screen.getByRole('button', { name: 'Tokens' }));
      expect(column('Tokens').getAttribute('aria-sort')).toBe('ascending');
      expect(names()).toEqual(['Build the tab', 'other']);
      fireEvent.click(screen.getByRole('button', { name: 'Conversation' }));
      expect(column('Conversation').getAttribute('aria-sort')).toBe('ascending');
      expect(column('Tokens').getAttribute('aria-sort')).toBeNull();
      expect(names()).toEqual(['Build the tab', 'other']);
    });
  });

  describe('search', () => {
    const filtered = viewOf([rec(HOUR_MS, { sessionId: 's3' }), rec(2 * HOUR_MS, { cwd: 'S:\\Dev\\other', sessionId: 's2' })]);

    it('matches any part of the shown name, case and accents ignored', () => {
      renderTab(filtered);
      search('  THEME ');
      expect(names()).toEqual(['Réglages du thème']);
      expect(headings()).toContain('1 of 2 conversations');
      search('the');
      expect(names().sort()).toEqual(['Réglages du thème', 'other'].sort());
    });

    it('says when nothing matches, the spread staying', () => {
      renderTab(filtered);
      const before = stats();
      search('nothing like it');
      expect(screen.getByText('No match')).toBeTruthy();
      expect(screen.queryByRole('table')).toBeNull();
      expect(headings()).toContain('0 of 2 conversations');
      expect(stats()).toBe(before);
    });
  });

  it('comes back with its search, sort and page, another period starting at the first page', () => {
    const view = viewOf(many(45));
    const { rerender } = renderTab(view);
    fireEvent.click(screen.getByRole('button', { name: 'Tokens' }));
    search('app');
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    rerender(<Tab shown={false} view={view} />);
    expect(screen.queryByRole('table')).toBeNull();
    rerender(<Tab view={view} />);
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('app');
    expect(column('Tokens').getAttribute('aria-sort')).toBe('ascending');
    expect(listCard().textContent).toContain('21–40 of 45');
    rerender(<Tab view={viewOf(many(45), {}, { back: 0, kind: 'preset', preset: '4weeks' })} />);
    expect(listCard().textContent).toContain('1–20 of 45');
  });

  describe('spread', () => {
    it('gives no 90th percentile or top share under 10 conversations', () => {
      renderTab(viewOf(many(9)));
      expect(stats()).toBe('Median 960k90% under —Top 10% —');
    });

    it('gives the median, the 90th percentile and the top tenth\'s share, in the unit', () => {
      // 1m to 11m tokens of output: the two largest are 21m of 66m.
      const sizes = Array.from({ length: 11 }, (_, i) => rec(HOUR_MS + i * 60_000, { output: (i + 1) * 1_000_000, sessionId: `c${i}` }));
      renderTab(viewOf(sizes));
      expect(stats()).toBe('Median 6.00m90% under 10.0mTop 10% 32% of tokens');
      cleanup();
      renderTab(viewOf(sizes, { unit: 'usd' }));
      expect(stats()).toBe('Median $12090% under $200Top 10% 32% of cost');
    });

    it('counts each size band\'s share of the conversations and of the unit', () => {
      renderTab(viewOf(records));
      const card = screen.getByRole('heading', { name: 'Conversations by size' }).closest('section')!;
      expect(card.textContent).toContain('1–3m: 50% of conversations, 33% of tokens');
      expect(card.textContent).toContain('3–10m: 50% of conversations, 67% of tokens');
    });
  });

  describe('empty', () => {
    it('shows an empty state for a period without usage', () => {
      renderTab(viewOf([rec(10 * DAY_MS)]));
      expect(screen.getByText('No usage in this period.')).toBeTruthy();
      expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    });

    it('offers to clear filters that match nothing, keeping the unit', () => {
      const onFilter = vi.fn();
      renderTab({ ...viewOf(records, { models: ['claude-sonnet-5-5'], unit: 'usd' }), onFilter });
      expect(screen.getByText('No usage matches these filters.')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(onFilter).toHaveBeenCalledWith({ unit: 'usd' });
    });

    it('keeps blaming the filters while the answer without them is on its way', () => {
      renderTab({ ...viewOf(records, { models: ['claude-sonnet-5-5'] }), filters: {}, loading: true });
      expect(screen.getByText('No usage matches these filters.')).toBeTruthy();
    });
  });

  describe('on a phone', () => {
    const rows = () => [...document.querySelectorAll('.conversation-list li')].map(row => [...row.querySelectorAll('.conversation-title, .conversation-sub, .conversation-value')].map(part => part.textContent));

    it('shows the spread as three figures and a row per conversation', () => {
      renderTab(viewOf(records), true);
      expect([...document.querySelectorAll('.spread-tiles > div')]).toHaveLength(3);
      expect(screen.queryByRole('table')).toBeNull();
      const [other, titled] = rows();
      expect(other![0]).toBe('other');
      expect(other![1]).not.toContain('·');
      expect(other![2]).toBe('4.00m');
      expect(titled![0]).toBe('Build the tab');
      expect(titled![1]).toMatch(/^app · \w{3}/);
      expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['#/conversations/s2', '#/conversations/s1']);
    });

    it('sorts from the sheet, the row showing the sorted figure', () => {
      renderTab(viewOf(records), true);
      fireEvent.click(screen.getByRole('button', { name: 'Sort by: Tokens, largest first' }));
      const sheet = screen.getByRole('dialog', { name: 'Sort by' });
      fireEvent.click(within(sheet).getByRole('button', { name: 'Calls' }));
      expect(rows().map(row => [row[0], row[2]])).toEqual([['Build the tab', '2'], ['other', '1']]);
      fireEvent.click(within(sheet).getByRole('button', { name: /^Calls/ }));
      expect(within(sheet).getByRole('button', { name: /^Calls/ }).textContent).toContain('Smallest first');
      expect(rows().map(row => row[0])).toEqual(['other', 'Build the tab']);
    });
  });
});
