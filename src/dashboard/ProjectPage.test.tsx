import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { HistoryView } from '@/dashboard/history';
import type { PickedFilters } from '@/dashboard/tabs';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { previousRange } from '@/core/range';
import { buildRanged } from '@/core/ranged';
import { projectKey } from '@/core/usageQuery';
import { anonymizeRanged } from '@/dashboard/anonymize';
import { formatTokenCount, formatWeekdayDate } from '@/dashboard/format';
import { ProjectPage } from '@/dashboard/ProjectPage';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';

/** A Monday noon: the hours before it are on its day in every zone a test runs in. */
const NOW = Date.parse('2026-10-19T12:00:00Z');
const WEEK: RangeChoice = { back: 0, kind: 'preset', preset: 'week' };
const APP = projectKey('s:\\Dev\\app');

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
    titles: { s1: { title: 'Build the page' } },
  };
}

/** The view of a project's page over `records`, its data as the server answers it under `filters`. */
function viewOf(records: UsageRecord[], filters: PickedFilters = {}, page = APP): HistoryView {
  const input = inputOf(records);
  const { view } = viewOver(input, WEEK);
  const history = buildRanged(input, view.range, { branches: filters.branches, models: filters.models }, { page, previous: previousRange(WEEK, view.ctx), view: 'project' });
  return { ...view, filters, history, picked: { usage: WEEK }, projectPage: true };
}

const renderPage = (view: HistoryView, phone = false, pageKey = APP) => render(<ProjectPage pageKey={pageKey} phone={phone} view={view} />, { wrapper: TipProvider });

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
function tiles() {
  return [...screen.getByLabelText('Project totals').querySelectorAll('.tile')]
    .map(tile => ['.tile-label', '.tile-value', '.trend-change'].map(part => tile.querySelector(part)!.textContent));
}
const branches = () => within(card('By branch')).getAllByRole('listitem').map(line => [line.querySelector('.rank-name')!.textContent, line.querySelector('.rank-value')!.textContent]);
const largest = () => within(card('Largest conversations')).getAllByRole('row').slice(1).map(row => row.querySelector('th')!);

// Seven conversations of `app`, the largest first: `s1` titled, on `main`; the others on no branch but `s2`.
const records = [
  rec(HOUR_MS, { gitBranch: 'main', output: 7_000_000 }),
  rec(DAY_MS, { gitBranch: 'fix', output: 6_000_000, sessionId: 's2' }),
  ...[3, 4, 5, 6, 7].map(n => rec(2 * DAY_MS + n * 60_000, { output: (8 - n) * 1_000_000, sessionId: `s${n}` })),
  rec(HOUR_MS, { cwd: 'S:\\Dev\\other', output: 50_000_000, sessionId: 'o1' }),
];

describe('a project page', () => {
  afterEach(cleanup);

  it('heads itself with the project, its path and the way back to the list', () => {
    renderPage(viewOf(records));
    const name = screen.getByRole('heading', { level: 1 });
    expect(name.textContent).toBe('app');
    fireEvent.focus(name);
    expect(screen.getByRole('tooltip').textContent).toBe('s:\\Dev\\app');
    expect(screen.getByRole('link', { name: 'Projects' }).getAttribute('href')).toBe('#/projects?range=week');
  });

  it('gives its name no tooltip where the path reads the same', () => {
    const view = viewOf(records);
    renderPage({ ...view, history: anonymizeRanged(view.history!) });
    const name = screen.getByRole('heading', { level: 1 });
    fireEvent.focus(name);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(name.hasAttribute('tabindex')).toBe(false);
  });

  it('gives the project\'s figures of the period: tokens, conversations, days, cache hit and last day', () => {
    renderPage(viewOf(records));
    expect(tiles()).toEqual([
      ['Tokens', formatTokenCount(28_000_000), ''],
      ['Conversations', '7', ''],
      // The week runs from its reset, a Thursday.
      ['Active days', '3', 'of 5'],
      ['Cache hit', '—', ''],
      ['Last active', 'Today', 'main'],
    ]);
    expect(card('Tokens per day')).toBeTruthy();
  });

  it('reads the cache hit beside the usual one', () => {
    renderPage(viewOf([rec(HOUR_MS, { cacheRead: 1, input: 1 }), rec(10 * DAY_MS, { cacheRead: 9, input: 1, sessionId: 'old' })]));
    expect(tiles()[3]).toEqual(['Cache hit', '50%', 'your usual 83%']);
  });

  it('ranks the project\'s branches, the calls on none last', () => {
    renderPage(viewOf(records));
    expect(branches()).toEqual([
      ['main', formatTokenCount(7_000_000)],
      ['fix', formatTokenCount(6_000_000)],
      ['No branch', formatTokenCount(15_000_000)],
    ]);
  });

  it('names the six largest branches, then counts the others', () => {
    renderPage(viewOf([
      ...[8, 7, 6, 5, 4, 3, 2, 1].map(n => rec(HOUR_MS + n, { gitBranch: `b${n}`, output: n * 1_000_000 })),
      rec(HOUR_MS, { output: 20_000_000 }),
    ]));
    expect(branches()).toEqual([
      ...[8, 7, 6, 5, 4, 3].map(n => [`b${n}`, formatTokenCount(n * 1_000_000)]),
      ['2 more branches', formatTokenCount(3_000_000)],
      ['No branch', formatTokenCount(20_000_000)],
    ]);
  });

  it('lists the five largest conversations, a titled one with its branch alone', () => {
    renderPage(viewOf(records));
    expect(largest()).toHaveLength(5);
    expect(largest()[0]!.querySelector('.cost-name')!.textContent).toBe('Build the page');
    expect(largest()[0]!.querySelector('.cost-place')!.textContent).toBe('main');
    expect(largest()[0]!.querySelector('a')!.getAttribute('href')).toBe('#/conversations/s1?range=week');
    // In one order: the heads sort nothing.
    expect(within(card('Largest conversations')).queryByRole('button')).toBeNull();
  });

  it('leads to all of them in Conversations, under the same range and filters and on this project', () => {
    renderPage(viewOf(records, { models: ['claude-opus-5-5'] }));
    expect(screen.getByRole('link', { name: 'All in Conversations' }).getAttribute('href')).toBe(`#/conversations?range=week&project=${APP}&model=claude-opus-5-5`);
  });

  it('says there is no such project, with the way back and nothing to pick', () => {
    renderPage(viewOf(records, {}, 'nothing'), false, 'nothing');
    expect(screen.getByText('No such project.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Project');
    expect(screen.getByRole('link', { name: 'Projects' })).toBeTruthy();
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps its name over a period without a call of it', () => {
    renderPage(viewOf([rec(20 * DAY_MS), rec(HOUR_MS, { cwd: 'S:\\Dev\\other', sessionId: 'o1' })]));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('app');
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByLabelText('Project totals')).toBeNull();
  });

  it('offers to clear filters that match nothing, keeping the unit and the project filter carried', () => {
    const onFilter = vi.fn();
    renderPage({ ...viewOf(records, { models: ['claude-sonnet-5-5'], projects: ['carried'], unit: 'usd' }), onFilter });
    expect(screen.getByText('No usage matches these filters.')).toBeTruthy();
    fireEvent.click(within(screen.getByText('No usage matches these filters.').closest('section')!).getByRole('button', { name: 'Clear filters' }));
    expect(onFilter).toHaveBeenCalledWith({ projects: ['carried'], unit: 'usd' });
  });

  it('shows no real project or branch name with Hide names on', () => {
    const view = viewOf([rec(HOUR_MS, { cwd: 'S:\\Dev\\secret', gitBranch: 'hush', sessionId: 'x' })], {}, projectKey('s:\\Dev\\secret'));
    const { container } = renderPage({ ...view, history: anonymizeRanged(view.history!) }, false, projectKey('s:\\Dev\\secret'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^Project \d+$/);
    expect(container.innerHTML).not.toContain('secret');
    expect(container.innerHTML).not.toContain('hush');
  });

  it('leaves its head to the phone\'s shell, and counts the conversations on the way to all of them', () => {
    renderPage(viewOf(records), true);
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('link', { name: 'All 7' }).getAttribute('href')).toBe(`#/conversations?range=week&project=${APP}`);
    const rows = [...card('Largest conversations').querySelectorAll('.list-rows li')];
    expect(rows).toHaveLength(5);
    expect(rows[0]!.querySelector('.list-title')!.textContent).toBe('Build the page');
    expect(rows[0]!.querySelector('.list-sub')!.textContent).toBe(`main · ${formatWeekdayDate(NOW - HOUR_MS)}`);
    expect(rows[0]!.querySelector('.list-value')!.textContent).toBe(formatTokenCount(7_000_000));
  });
});
