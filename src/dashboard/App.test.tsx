import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { PlanFitInput } from '@/core/planFit';
import type { SummaryInput } from '@/core/summary';
import type { UsageView } from '@/core/usageQueries';
import type { Summary } from '@/dashboard/api';

import { buildAchievements } from '@/core/achievements';
import { DAY_MS } from '@/core/calibration';
import { buildConversation } from '@/core/conversation';
import { buildRanged } from '@/core/ranged';
import { createRecordIndex } from '@/core/recordIndex';
import { buildSearch } from '@/core/search';
import { buildSummary } from '@/core/summary';
import { App } from '@/dashboard/App';
import { formatTokenCount } from '@/dashboard/format';

import brand from '../../brand.json';

const NOW = Date.now();
const RESET = new Date(NOW + 3 * DAY_MS).toISOString();

function input(): SummaryInput {
  const records = Array.from({ length: 10 }, (_, i) => ({
    cacheRead: 0,
    cacheWrite1h: 0,
    cacheWrite5m: 0,
    input: 0,
    key: `k${i}`,
    model: i % 2 ? 'claude-opus-5-5' : 'claude-haiku-4-5-20251001',
    output: 100_000,
    project: 'p',
    sessionId: `s${i % 2}`,
    ts: new Date(NOW - (i + 1) * DAY_MS).toISOString(),
  }));
  return {
    endpointEnabled: true,
    now: NOW,
    planHistory: [{ from: new Date(NOW - 30 * DAY_MS).toISOString(), plan: 'pro', source: 'detected' }],
    records,
    snapshots: [{ source: 'endpoint', ts: new Date(NOW - 3_600_000).toISOString(), weekly: 95, weeklyResetsAt: RESET }],
    timeZone: 'UTC',
  };
}

function summary(): Summary {
  return {
    ...buildSummary(input()),
    status: { endpointResult: 'ok', lastRunAt: new Date(NOW).toISOString(), messages: 10 },
  };
}

/** Twelve completed weeks and a few sessions, enough for the Plans tab to compare plans. */
function plansSummary(): Summary {
  const demands = [41, 55, 63, 47, 118, 72, 58, 66, 49, 84, 62, 77];
  const planFit: PlanFitInput = {
    plan: 'pro',
    sessions: [12, 35, 48, 22, 64, 71].map((demand, i) => ({ demand, estimated: false, floor: demand, hiddenHours: 0, hours: 5, pace: 'typical' as const, plan: 'pro' as const, shifts: { 'opus>sonnet': 0.3 }, start: new Date(Date.UTC(2026, 6, 10, 7 + i)).toISOString() })),
    thisWeekSessions: [],
    weeklyBudget: 480,
    weeks: demands.map((demand, i) => ({ cost: demand * 4.8, demand, estimated: false, floor: demand, hiddenHours: 0, hours: 168, plans: ['pro' as const], shifts: { 'opus>sonnet': 0.3 }, start: new Date(Date.UTC(2026, 6, 10 + 7 * i, 7)).toISOString() })),
  };
  return { ...summary(), planFit };
}

/** The plan rows' text (table rows, or stacked rows on a phone), which the what-if re-prices. */
const planRows = () => Array.from(document.querySelectorAll('.fit-table tbody tr, .fit-row'), row => row.textContent);
const whatIf = () => screen.findByRole('group', { name: 'Share of work moved' });

/** Answers `/api/range` like the server and everything else with the summary. */
function serve(extra: (url: string) => Response | undefined = () => undefined) {
  const fetch = vi.fn(async (url: string, _init?: RequestInit) => {
    const custom = extra(url);
    if (custom)
      return custom;
    if (url.startsWith('/api/achievements'))
      return Response.json(buildAchievements(createRecordIndex(input().records), [], 'UTC'));
    if (!url.startsWith('/api/range'))
      return Response.json(summary());
    const params = new URL(url, 'http://localhost').searchParams;
    return Response.json(buildRanged(input(), { from: Number(params.get('from')), to: Number(params.get('to')) }, undefined, { page: params.get('page') ?? undefined, view: (params.get('view') as null | UsageView) ?? undefined }));
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

/** The requests for the summary, apart from the version check that follows each of them. */
const summaryCalls = (fetch: { mock: { calls: unknown[][] } }) => fetch.mock.calls.filter(([url]) => !String(url).startsWith('/api/version'));

describe('app', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    location.hash = '';
  });

  it('opens on the overview tab, with the side menu and no status bar', async () => {
    serve();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Weekly limit' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Past weeks' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Budget pacing this week' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Tokens per day' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Overview');
    const links = within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('link');
    expect(links.map(link => link.textContent)).toEqual(['Overview', 'Weeks', '5-hour sessions', 'Plans', 'Calibration', 'Tokens', 'Activity', 'Projects', 'Models', 'Conversations', 'Tools', 'Insights', 'Year in review', 'Achievements']);
    expect(within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('heading').map(h => h.textContent)).toEqual(['Limits', 'Usage']);
    expect(links.map(link => link.getAttribute('aria-current'))).toEqual(['page', ...Array.from({ length: 13 }).fill(null)]);
    expect(document.querySelector('.brand')!.textContent).toBe(brand.name);
    expect(document.querySelector('.status-bar')).toBeNull();
    // 95 % after 4 days: the trend fallback crosses the cap before reset.
    expect(screen.getByText('Cap likely')).toBeTruthy();
    expect(screen.getByRole('button', { name: /My dashboard/ }).textContent).toContain('Pro plan');
  });

  it('switches tabs with the URL hash', async () => {
    serve();
    render(<App />);
    await screen.findByRole('heading', { name: 'Weekly limit' });
    act(() => {
      location.hash = '#/activity';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByRole('heading', { name: 'When you work' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Activity');
    expect(screen.queryByRole('heading', { name: 'Weekly limit' })).toBeNull();
    act(() => {
      location.hash = '#/weeks';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByRole('heading', { name: 'Peak per week' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Weeks' }).getAttribute('aria-current')).toBe('page');
    act(() => {
      location.hash = '#/calibration';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.getByRole('heading', { name: 'Limit drift' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Settings' })).toBeNull();
  });

  it('opens Overview for the former tab hashes', async () => {
    location.hash = '#/breakdown';
    serve();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Weekly limit' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page');
  });

  it('opens Tokens for the old Costs link, on the range it carries', async () => {
    location.hash = '#/costs?range=12months';
    serve();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Tokens per week' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tokens');
    expect(screen.getByRole('link', { name: 'Tokens' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('button', { name: 'Last 12 months' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('carries the filters and the unit in the menu\'s links to Tokens, Activity, Projects, Conversations and Tools, and not in Weeks\'', async () => {
    location.hash = '#/tokens?range=3months&model=claude-opus-5-5&unit=usd';
    serve();
    render(<App />);
    const menu = () => within(screen.getByRole('navigation', { name: 'Sections' }));
    const href = (name: string) => menu().getByRole('link', { name }).getAttribute('href');
    expect(await screen.findByRole('button', { name: 'Last 3 months' })).toBeTruthy();
    act(() => {
      location.hash = '#/overview';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(href('Tokens')).toBe('#/tokens?range=3months&model=claude-opus-5-5&unit=usd');
    expect(href('Activity')).toBe('#/activity?range=3months&model=claude-opus-5-5&unit=usd');
    expect(href('Conversations')).toBe('#/conversations?range=3months&model=claude-opus-5-5&unit=usd');
    expect(href('Projects')).toBe('#/projects?range=3months&model=claude-opus-5-5&unit=usd');
    expect(href('Tools')).toBe('#/tools?range=3months&model=claude-opus-5-5&unit=usd');
    expect(href('Weeks')).toBe('#/weeks');
  });

  it('has the filter row on the usage views and not on Weeks, writing what is picked into the hash and the request', async () => {
    location.hash = '#/tokens';
    const fetch = serve();
    render(<App />);
    fireEvent.click(await screen.findByRole('combobox', { name: 'Model All' }));
    fireEvent.click(await screen.findByRole('option', { name: /Haiku/ }));
    const asked = () => fetch.mock.calls.filter(([url]) => url.startsWith('/api/range')).map(([url]) => new URL(url, 'http://localhost').searchParams.get('model'));
    await waitFor(() => expect(asked().at(-1)).toBe('claude-haiku-4-5-20251001'));
    expect(location.hash).toBe('#/tokens?model=claude-haiku-4-5-20251001');
    for (const [hash, buttons] of [['#/activity', 3], ['#/conversations', 3], ['#/projects', 3], ['#/tools', 3], ['#/weeks', 0]] as const) {
      act(() => {
        location.hash = hash;
        dispatchEvent(new HashChangeEvent('hashchange'));
      });
      expect(screen.queryAllByRole('combobox', { name: /^(Project|Model|Branch) / }), hash).toHaveLength(buttons);
    }
  });

  /** Answers `/api/conversation` like the server too. */
  const serveConversations = () => serve((url) => {
    if (!url.startsWith('/api/conversation'))
      return undefined;
    const key = new URL(url, 'http://localhost').searchParams.get('key')!;
    const page = buildConversation(createRecordIndex(input().records), key, []);
    return page ? Response.json(page) : Response.json({ error: 'No such conversation' }, { status: 404 });
  });

  const rangeRequests = (fetch: { mock: { calls: unknown[][] } }) => fetch.mock.calls.filter(([url]) => String(url).startsWith('/api/range')).length;

  it('opens a conversation\'s page from its row, the menu still on Conversations, and goes back to the list', async () => {
    location.hash = '#/conversations?unit=usd';
    const fetch = serveConversations();
    render(<App />);
    const row = (await screen.findAllByRole('row'))[1]!;
    const link = within(row).getByRole('link');
    expect(link.getAttribute('href')).toMatch(/^#\/conversations\/s\d\?unit=usd$/);
    fireEvent.click(link);
    expect(await screen.findByRole('region', { name: 'Conversation totals' })).toBeTruthy();
    const menu = within(screen.getByRole('navigation', { name: 'Sections' }));
    expect(menu.getByRole('link', { name: 'Conversations' }).getAttribute('aria-current')).toBe('true');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Last 4 weeks' })).toBeNull();
    const asked = rangeRequests(fetch);
    const path = location.hash.split('?')[0];
    fireEvent.click(screen.getByRole('button', { name: 'Tokens' }));
    await waitFor(() => expect(location.hash).toBe(path));
    expect(screen.getByRole('region', { name: 'Conversation totals' })).toBeTruthy();
    expect(rangeRequests(fetch)).toBe(asked);
    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Conversations' }));
    expect(await screen.findByRole('heading', { name: 'Conversations by size' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Conversations' }).getAttribute('aria-current')).toBe('page');
  });

  it('opens a page straight from its address, asking for no range, and says when nothing is stored under it', async () => {
    location.hash = '#/conversations/s1';
    const fetch = serveConversations();
    render(<App />);
    expect(await screen.findByRole('region', { name: 'Conversation totals' })).toBeTruthy();
    expect(rangeRequests(fetch)).toBe(0);
    act(() => {
      location.hash = '#/conversations/nope';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByText('No such conversation.')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Conversation totals' })).toBeNull();
  });

  it('shows no title, path or branch on a conversation\'s page with Hide names on', async () => {
    onTestFinished(() => localStorage.clear());
    localStorage.setItem('cca-anonymize', 'on');
    location.hash = '#/conversations/s1';
    const records = input().records.map(record => ({ ...record, cwd: 'S:\\Dev\\hidden-app', gitBranch: 'hidden-branch' }));
    serve(url => (url.startsWith('/api/conversation') ? Response.json(buildConversation(createRecordIndex(records), 's1', [], 'Hidden title')) : undefined));
    render(<App />);
    expect(await screen.findByRole('region', { name: 'Conversation totals' })).toBeTruthy();
    fireEvent.focus(screen.getByText(/^Project \d+ · /));
    expect(screen.getByRole('tooltip').textContent).toMatch(/^Project \d+$/);
    expect(document.body.textContent).not.toMatch(/hidden|S:/i);
  });

  it('opens a project\'s page from its row, with the range and filters but no Project one, and goes back to the list', async () => {
    location.hash = '#/projects?range=12months';
    const fetch = serve();
    render(<App />);
    const link = within((await screen.findAllByRole('row'))[1]!).getByRole('link');
    fireEvent.click(link);
    expect(await screen.findByRole('region', { name: 'Project totals' })).toBeTruthy();
    const asked = new URL(String(fetch.mock.calls.findLast(([url]) => url.startsWith('/api/range'))![0]), 'http://localhost').searchParams;
    expect([asked.get('view'), asked.get('page')]).toEqual(['project', location.hash.split(/[/?]/)[2]]);
    const menu = within(screen.getByRole('navigation', { name: 'Sections' }));
    expect(menu.getByRole('link', { name: 'Projects' }).getAttribute('aria-current')).toBe('true');
    expect(screen.getByRole('button', { name: 'Last 12 months' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('combobox').map(box => box.getAttribute('aria-label'))).toEqual(['Model All', 'Branch All']);
    fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'Projects' }));
    expect(await screen.findByRole('columnheader', { name: 'Last active' })).toBeTruthy();
    expect(location.hash).toBe('#/projects?range=12months');
  });

  it('shows Models without a Model filter or unit, a model and unit picked elsewhere left as they were', async () => {
    location.hash = '#/tokens?model=claude-opus-5-5&unit=usd';
    const fetch = serve();
    render(<App />);
    await screen.findByRole('region', { name: 'Period totals' });
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name: 'Models' }));
    expect(await screen.findByRole('heading', { name: 'Versions' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Models');
    expect(screen.getAllByRole('combobox').map(box => box.getAttribute('aria-label'))).toEqual(['Project All', 'Branch All']);
    expect(screen.queryByRole('group', { name: 'Unit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
    const [asked] = rangeAsks(fetch, 'models');
    expect(asked!.has('model')).toBe(false);
    expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name: 'Tokens' }).getAttribute('href')).toBe('#/tokens?model=claude-opus-5-5&unit=usd');
  });

  it('shows no Model filter, count of it or unit on Models on a phone either', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    location.hash = '#/models?model=claude-opus-5-5&unit=usd';
    serve();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'What each model does' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Unit' })).toBeNull();
    const filters = screen.getByRole('button', { name: /^Filters/ });
    expect(`${filters.getAttribute('aria-label')}${filters.textContent}`).not.toMatch(/\d/);
    fireEvent.click(filters);
    const sheet = within(await screen.findByRole('dialog'));
    expect(sheet.getByRole('button', { name: /^Project/ })).toBeTruthy();
    expect(sheet.queryByRole('button', { name: /^Model/ })).toBeNull();
  });

  it('heads a project\'s page in the phone\'s header, with the range and the filters under it', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    location.hash = '#/projects';
    // In a directory, so that the project has a path to give.
    const records = input().records.map(record => ({ ...record, cwd: 'S:\\Dev\\app' }));
    serve((url) => {
      if (!url.startsWith('/api/range'))
        return undefined;
      const params = new URL(url, 'http://localhost').searchParams;
      const range = { from: Number(params.get('from')), to: Number(params.get('to')) };
      return Response.json(buildRanged({ ...input(), records }, range, undefined, { page: params.get('page') ?? undefined, view: (params.get('view') as null | UsageView) ?? undefined }));
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Projects', level: 1 });
    const link = (await screen.findAllByRole('link')).find(item => item.getAttribute('href')!.startsWith('#/projects/'))!;
    act(() => {
      location.hash = link.getAttribute('href')!;
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByRole('region', { name: 'Project totals' })).toBeTruthy();
    const name = screen.getByRole('heading', { level: 1 });
    expect(name.textContent).toBe('app');
    fireEvent.focus(name);
    expect(screen.getByRole('tooltip').textContent).toBe('s:\\Dev\\app');
    fireEvent.blur(name);
    expect(screen.getByRole('link', { name: 'Projects' }).getAttribute('href')).toBe('#/projects');
    expect(screen.getByRole('button', { name: /^Filters/ })).toBeTruthy();
    act(() => {
      location.hash = '#/projects/nothing';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByText('No such project.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Project');
    expect(screen.queryByRole('button', { name: /^Filters/ })).toBeNull();
  });

  it('asks what Browse searches once its field is used, sends nothing typed and keeps the text on the way back', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    onTestFinished(() => localStorage.clear());
    localStorage.setItem('cca-anonymize', 'on');
    location.hash = '#/browse';
    const fetch = serve(url => (url.startsWith('/api/search') ? Response.json(buildSearch(createRecordIndex(input().records), { s0: { title: 'Hidden title' } })) : undefined));
    render(<App />);
    const field = await screen.findByRole('searchbox');
    const asked = () => fetch.mock.calls.filter(([url]) => url.startsWith('/api/search')).map(([url]) => [...new URL(url, 'http://localhost').searchParams.keys()]);
    expect(asked()).toEqual([]);
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'conversation' } });
    // Matched on the name shown: with Hide names on, the label and not the title.
    expect(await screen.findByRole('heading', { name: 'Conversations' })).toBeTruthy();
    expect(asked().every(keys => keys.join() === 'tz')).toBe(true);
    expect(document.body.textContent).not.toMatch(/hidden/i);
    const result = screen.getAllByRole('link').find(link => link.getAttribute('href')!.startsWith('#/conversations/'))!;
    const go = (hash: string) => act(() => {
      location.hash = hash;
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    go(result.getAttribute('href')!);
    go('#/browse');
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('conversation');
    expect(screen.getByRole('heading', { name: 'Conversations' })).toBeTruthy();
  });

  it('shows the status bar on every tab but Overview', async () => {
    serve();
    render(<App />);
    await screen.findByRole('heading', { name: 'Weekly limit' });
    expect(document.querySelector('.status-bar')).toBeNull();
    for (const id of ['weeks', 'sessions', 'plans', 'calibration', 'tokens', 'activity', 'projects', 'conversations', 'tools', 'insights']) {
      act(() => {
        location.hash = `#/${id}`;
        dispatchEvent(new HashChangeEvent('hashchange'));
      });
      expect(document.querySelector('.status-bar'), id).toBeTruthy();
    }
    act(() => {
      location.hash = '#/overview';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(document.querySelector('.status-bar')).toBeNull();
  });

  it('lists each view\'s cards, every card of the former Activity, Costs and Tokens tabs among them', async () => {
    serve();
    render(<App />);
    await screen.findByRole('heading', { name: 'Weekly limit' });
    // Projects lists every project; Tokens' By project ranks the largest.
    const cards = {
      activity: ['Past 12 months', 'When you work'],
      conversations: ['Conversations by size', '2 conversations'],
      insights: ['What to change', 'Cache hit', 'Why the cache was written', 'What it would have cost', 'First call of a conversation', 'Who spends it', 'What stays in the context', 'Far above your usual'],
      projects: ['1 project'],
      sessions: ['By day', 'Session list'],
      tokens: ['Tokens per day', 'By model', 'Value for the price', 'By project', 'By branch'],
      // These calls were read without the quality fields: the shell commands say so rather than leave.
      tools: ['Tools', 'Shell commands', 'Why calls fail', 'Skills and commands', 'Calls per prompt', 'Where output goes'],
    };
    for (const [id, headings] of Object.entries(cards)) {
      act(() => {
        location.hash = `#/${id}`;
        dispatchEvent(new HashChangeEvent('hashchange'));
      });
      await waitFor(() => expect(within(screen.getByRole('main')).getAllByRole('heading', { level: 2 }).map(h => h.textContent), id).toEqual(headings));
    }
    // Tokens opens on its tiles.
    act(() => {
      location.hash = '#/tokens';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByLabelText('Period totals')).toBeTruthy();
  });

  it('opens 5-hour sessions without a range picker, asking for the 7 days ending today only', async () => {
    location.hash = '#/sessions';
    const fetch = serve();
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'By day' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('5-hour sessions');
    expect(screen.getByRole('link', { name: '5-hour sessions' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('button', { name: 'Last 4 weeks' })).toBeNull();
    expect(document.querySelector('.status-bar')).toBeTruthy();
    const calls = fetch.mock.calls.filter(([url]) => url.startsWith('/api/range'));
    expect(calls.length).toBeGreaterThan(0);
    for (const [url] of calls) {
      const params = new URL(url, 'http://localhost').searchParams;
      expect(Number(params.get('to')) - Number(params.get('from'))).toBe(7 * DAY_MS);
    }
  });

  it('opens the usage tabs on Last 4 weeks and Weeks on Last 3 months, and shows the status bar', async () => {
    location.hash = '#/tokens';
    const fetch = serve();
    render(<App />);
    expect((await screen.findByRole('button', { name: 'Last 4 weeks' })).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Default' })).toBeNull();
    expect(document.querySelector('.status-bar')).toBeTruthy();
    expect(await screen.findByRole('heading', { name: 'Tokens per day' })).toBeTruthy();
    act(() => {
      location.hash = '#/weeks';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.getByRole('button', { name: 'Last 3 months' }).getAttribute('aria-pressed')).toBe('true');
    expect(fetch.mock.calls.filter(([url]) => url.startsWith('/api/range')).length).toBeGreaterThanOrEqual(2);
  });

  it('shows "Loading…" in the content until the first range arrives', async () => {
    location.hash = '#/insights';
    let finish!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string) => url.startsWith('/api/range')
      ? new Promise<Response>((resolve) => { finish = resolve; })
      : Promise.resolve(Response.json(summary()))));
    render(<App />);
    expect((await screen.findByRole('button', { name: 'Last 4 weeks' })).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    expect(screen.queryByRole('heading', { name: 'What to change' })).toBeNull();
    await act(async () => finish(Response.json(buildRanged(input(), { from: NOW - 7 * DAY_MS, to: NOW }, undefined, { view: 'insights' }))));
    expect(await screen.findByRole('heading', { name: 'What to change' })).toBeTruthy();
  });

  it('opens a tab on the range in the hash, carries it to the other usage tabs and never to Weeks', async () => {
    location.hash = '#/costs?range=3months';
    const fetch = serve();
    render(<App />);
    await screen.findByRole('button', { name: 'Last 3 months' });
    expect(screen.getByRole('button', { name: 'Last 3 months' }).getAttribute('aria-pressed')).toBe('true');
    // The second tile is Output: the ten calls of 100,000 tokens.
    await waitFor(() => expect(document.querySelectorAll('.tile-value')[1]?.textContent).toBe(formatTokenCount(1_000_000)));
    expect(fetch.mock.calls.filter(([url]) => url.startsWith('/api/range'))).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Tokens' }).getAttribute('href')).toBe('#/tokens?range=3months');
    expect(screen.getByRole('link', { name: 'Weeks' }).getAttribute('href')).toBe('#/weeks');
    expect(screen.getByRole('link', { name: 'Plans' }).getAttribute('href')).toBe('#/plans');

    // Weeks opens on its own preset, not the usage range.
    act(() => {
      location.hash = '#/weeks';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.getByRole('button', { name: 'Last 3 months' }).getAttribute('aria-pressed')).toBe('true');
    expect(await screen.findByRole('heading', { name: 'Peak per week' })).toBeTruthy();
    act(() => {
      location.hash = '#/weeks?range=12months';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });

    // Each range stays in its own group's links while a tab without one is open.
    act(() => {
      location.hash = '#/plans';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.getByRole('link', { name: 'Projects' }).getAttribute('href')).toBe('#/projects?range=3months');
    expect(screen.getByRole('link', { name: 'Weeks' }).getAttribute('href')).toBe('#/weeks?range=12months');
  });

  it('puts the Plans what-if in the title row, where it re-prices the plan rows, and starts again from Opus on Sonnet, None moved, on each visit', async () => {
    location.hash = '#/plans';
    serve(url => (url.startsWith('/api/range') ? undefined : Response.json(plansSummary())));
    render(<App />);
    const toggle = await whatIf();
    expect(toggle.closest('.title-row')).toBeTruthy();
    expect(toggle.closest('.card')).toBeNull();
    const before = planRows();
    expect(before).toHaveLength(3);
    fireEvent.click(within(toggle).getByRole('button', { name: 'All' }));
    expect(within(toggle).getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
    expect(planRows()).not.toEqual(before);
    expect(document.querySelector('.whatif-usage')!.textContent).toMatch(/^Usage −\d+%$/);
    fireEvent.change(screen.getByRole('combobox', { name: 'Model that does it' }), { target: { value: 'haiku' } });

    act(() => {
      location.hash = '#/weeks';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(screen.queryByRole('group', { name: 'Share of work moved' })).toBeNull();
    act(() => {
      location.hash = '#/plans';
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    const again = await whatIf();
    expect(within(again).getByRole('button', { name: 'None' }).getAttribute('aria-pressed')).toBe('true');
    expect((screen.getByRole('combobox', { name: 'Model that does it' }) as HTMLSelectElement).value).toBe('sonnet');
    expect(planRows()).toEqual(before);
  });

  it('refreshes from the title row', async () => {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(summary()));
    vi.stubGlobal('fetch', fetch);
    render(<App />);
    await screen.findByRole('heading', { name: 'Weekly limit' });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.startsWith('/api/collect'))).toBe(true));
  });

  it('ignores a slow response that a newer request has superseded', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let finishRefresh!: (response: Response) => void;
    let plan = 'pro';
    const fetch = vi.fn((url: string) => url.startsWith('/api/collect')
      ? new Promise<Response>((resolve) => { finishRefresh = resolve; })
      : Promise.resolve(Response.json({ ...summary(), plan })));
    vi.stubGlobal('fetch', fetch);
    render(<App />);
    await screen.findByRole('heading', { name: 'Weekly limit' });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    // The auto-reload fires while the refresh is still running and finishes first.
    plan = 'max5';
    await act(async () => vi.advanceTimersByTime(5 * 60_000));
    await waitFor(() => expect(screen.getByRole('button', { name: /My dashboard/ }).textContent).toContain('Max plan'));
    await act(async () => finishRefresh(Response.json({ ...summary(), plan: 'pro' })));
    expect(screen.getByRole('button', { name: /My dashboard/ }).textContent).toContain('Max plan');
    vi.useRealTimers();
  });

  it('reloads every 30 seconds while the token is expired, every 5 minutes otherwise', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let result = 'expired';
    const fetch = vi.fn(async (_url: string) => Response.json({ ...summary(), status: { ...summary().status, endpointResult: result } }));
    vi.stubGlobal('fetch', fetch);
    render(<App />);
    await screen.findByRole('heading', { name: 'Weekly limit' });
    await waitFor(() => expect(summaryCalls(fetch)).toHaveLength(2));
    await act(async () => vi.advanceTimersByTime(30_000));
    await waitFor(() => expect(summaryCalls(fetch)).toHaveLength(3));

    result = 'ok';
    await act(async () => vi.advanceTimersByTime(30_000));
    await waitFor(() => expect(summaryCalls(fetch)).toHaveLength(4));
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(summaryCalls(fetch)).toHaveLength(4);
    vi.useRealTimers();
  });

  it('paints the stored summary first, then replaces it with the imported one', async () => {
    let finishFull!: (response: Response) => void;
    const fetch = vi.fn((url: string) => {
      if (url.startsWith('/api/version'))
        return Promise.resolve(Response.json({ error: 'Not found' }, { status: 404 }));
      return url.includes('collect=0')
        ? Promise.resolve(Response.json({ ...summary(), plan: 'pro' }))
        : new Promise<Response>((resolve) => { finishFull = resolve; });
    });
    vi.stubGlobal('fetch', fetch);
    render(<App />);
    await screen.findByRole('heading', { name: 'Weekly limit' });
    expect(screen.getByRole('button', { name: /My dashboard/ }).textContent).toContain('Pro plan');
    // While the full request runs, the page stays and shows the busy state.
    await waitFor(() => expect(summaryCalls(fetch)).toHaveLength(2));
    expect(screen.queryByText('Loading…')).toBeNull();
    const refresh = screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement;
    expect(refresh.disabled).toBe(true);
    expect(refresh.getAttribute('aria-busy')).toBe('true');
    expect(new URL(String(summaryCalls(fetch)[0]![0]), 'http://x').searchParams.get('collect')).toBe('0');
    expect(new URL(String(summaryCalls(fetch)[1]![0]), 'http://x').searchParams.has('collect')).toBe(false);
    await act(async () => finishFull(Response.json({ ...summary(), plan: 'max5' })));
    expect(screen.getByRole('button', { name: /My dashboard/ }).textContent).toContain('Max plan');
    expect((screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('shows no error when the stored summary fails but the full one succeeds', async () => {
    const fetch = vi.fn(async (url: string) => url.includes('collect=0')
      ? Response.json({ error: 'stored failed' }, { status: 500 })
      : Response.json(summary()));
    vi.stubGlobal('fetch', fetch);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Weekly limit' })).toBeTruthy();
    expect(summaryCalls(fetch)).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the error when both requests fail', async () => {
    const fetch = vi.fn(async () => Response.json({ error: 'both failed' }, { status: 500 }));
    vi.stubGlobal('fetch', fetch);
    render(<App />);
    await waitFor(() => expect(summaryCalls(fetch)).toHaveLength(2));
    expect((await screen.findByRole('alert')).textContent).toContain('both failed');
  });

  it('shows the server error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'boom' }, { status: 500 })));
    render(<App />);
    expect((await screen.findByRole('alert')).textContent).toContain('boom');
  });

  describe('on a phone', () => {
    /** A window under 768 px whose width the test can change. */
    function narrowWindow(initial: boolean) {
      const listeners = new Set<() => void>();
      let matches = initial;
      vi.stubGlobal('matchMedia', () => ({
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
        get matches() {
          return matches;
        },
      }));
      return (next: boolean) => {
        matches = next;
        act(() => listeners.forEach(listener => listener()));
      };
    }

    it('shows the phone shell instead of the side menu and the status bar', async () => {
      narrowWindow(true);
      location.hash = '#/tokens';
      serve();
      render(<App />);
      expect((await screen.findByRole('button', { name: 'Previous period' }))).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Tokens');
      expect(document.querySelector('.side-menu')).toBeNull();
      expect(document.querySelector('.status-bar')).toBeNull();
      expect(document.querySelector('.title-row')).toBeNull();
      const links = within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('link');
      expect(links.map(link => link.textContent)).toEqual(['Summary', 'Conversations', 'Browse']);
      expect(links.map(link => link.hasAttribute('data-on'))).toEqual([false, false, true]);
      expect(document.querySelector('.phone-back')!.getAttribute('href')).toBe('#/browse');
      expect(screen.getByRole('button', { name: 'Last 4 weeks' })).toBeTruthy();
      expect(await screen.findByRole('heading', { name: 'Tokens per day' })).toBeTruthy();
    });

    it('opens Summary for #/summary: the Limits card linking Overview, then This week, with the title and its bar item marked', async () => {
      narrowWindow(true);
      location.hash = '#/summary';
      serve();
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Limits' })).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Summary');
      expect(within(document.querySelector<HTMLElement>('.summary-limits')!).getByRole('link', { name: 'Overview' }).getAttribute('href')).toBe('#/overview');
      expect(screen.getByRole('heading', { name: 'This week' })).toBeTruthy();
      expect(screen.queryByRole('heading', { name: 'Weekly limit' })).toBeNull();
      expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name: 'Summary' }).getAttribute('aria-current')).toBe('page');
      expect(document.querySelector('.phone-meta')).toBeTruthy();
    });

    it('opens Summary when the hash names no view, or an unknown one', async () => {
      narrowWindow(true);
      location.hash = '';
      serve();
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Limits' })).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Summary');
      act(() => {
        location.hash = '#/nope';
        dispatchEvent(new HashChangeEvent('hashchange'));
      });
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Summary');
    });

    it('opens Overview on a phone by its own link, with the way back to Browse', async () => {
      narrowWindow(true);
      location.hash = '#/overview';
      serve();
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Weekly limit' })).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Overview');
      expect(document.querySelector('.phone-back')).toBeTruthy();
    });

    it('heads a conversation\'s page with the way back to the list, its bar item marked and no range button', async () => {
      narrowWindow(true);
      location.hash = '#/conversations/s1';
      serve(url => (url.startsWith('/api/conversation') ? Response.json(buildConversation(createRecordIndex(input().records), 's1', [], 'Fix it')) : undefined));
      render(<App />);
      expect(await screen.findByRole('region', { name: 'Conversation totals' })).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Fix it');
      expect(document.querySelector('.phone-back')!.getAttribute('href')).toBe('#/conversations');
      expect(document.querySelector('.phone-meta')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Last 4 weeks' })).toBeNull();
      const bar = within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name: 'Conversations' });
      expect([bar.getAttribute('aria-current'), bar.hasAttribute('data-on')]).toEqual(['true', true]);
    });

    it('opens Browse for #/browse: the two groups of views with their values, with the title and its bar item marked', async () => {
      narrowWindow(true);
      location.hash = '#/browse';
      serve();
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Limits' })).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Browse');
      expect(screen.getByRole('heading', { name: 'Usage' })).toBeTruthy();
      expect(within(screen.getByRole('navigation', { name: 'Limits' })).getByRole('link', { name: /^Overview/ }).textContent).toMatch(/95% · cap likely/);
      expect(within(screen.getByRole('navigation', { name: 'Usage' })).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['#/tokens', '#/activity', '#/projects', '#/models', '#/tools', '#/insights', '#/year', '#/achievements']);
      expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name: 'Browse' }).getAttribute('aria-current')).toBe('page');
    });

    it('keeps the usage range in the bar\'s Conversations link on Browse and Summary, and none in the others', async () => {
      narrowWindow(true);
      location.hash = '#/tokens?range=3months';
      serve();
      render(<App />);
      await screen.findByRole('button', { name: 'Last 3 months' });
      const bar = () => within(screen.getByRole('navigation', { name: 'Sections' }));
      for (const hash of ['#/browse', '#/summary']) {
        act(() => {
          location.hash = hash;
          dispatchEvent(new HashChangeEvent('hashchange'));
        });
        expect(bar().getByRole('link', { name: 'Conversations' }).getAttribute('href')).toBe('#/conversations?range=3months');
        expect(bar().getByRole('link', { name: 'Summary' }).getAttribute('href')).toBe('#/summary');
        expect(bar().getByRole('link', { name: 'Browse' }).getAttribute('href')).toBe('#/browse');
      }
    });

    it('carries the filters and the unit in Browse\'s links to Tokens and Activity', async () => {
      narrowWindow(true);
      location.hash = '#/activity?project=p1&unit=usd';
      serve();
      render(<App />);
      await screen.findByRole('button', { name: 'Last 4 weeks' });
      act(() => {
        location.hash = '#/browse';
        dispatchEvent(new HashChangeEvent('hashchange'));
      });
      expect(within(screen.getByRole('navigation', { name: 'Usage' })).getAllByRole('link').map(link => link.getAttribute('href')))
        .toEqual(['#/tokens?project=p1&unit=usd', '#/activity?project=p1&unit=usd', '#/projects?project=p1&unit=usd', '#/models?project=p1&unit=usd', '#/tools?project=p1&unit=usd', '#/insights?project=p1&unit=usd', '#/year', '#/achievements']);
    });

    it('shows Overview on a desktop for #/browse', async () => {
      narrowWindow(false);
      location.hash = '#/browse';
      serve();
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Weekly limit' })).toBeTruthy();
      expect(document.querySelector('.browse-list')).toBeNull();
    });

    it('shows Overview on a desktop for #/summary', async () => {
      narrowWindow(false);
      location.hash = '#/summary';
      serve();
      render(<App />);
      expect(await screen.findByRole('heading', { name: 'Weekly limit' })).toBeTruthy();
      expect(document.querySelector('.summary-limits')).toBeNull();
    });

    it('puts the Plans what-if above the best plan, not in a title row, and it re-prices the plan rows', async () => {
      narrowWindow(true);
      location.hash = '#/plans';
      serve(url => (url.startsWith('/api/range') ? undefined : Response.json(plansSummary())));
      render(<App />);
      const toggle = await whatIf();
      expect(document.querySelector('.title-row')).toBeNull();
      expect(toggle.closest('.card')).toBeNull();
      const best = document.querySelector('.fit-best')!;
      expect(toggle.compareDocumentPosition(best) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const before = planRows();
      fireEvent.click(within(toggle).getByRole('button', { name: 'All' }));
      expect(planRows()).not.toEqual(before);
    });

    it('refreshes from the header and shows an error under it', async () => {
      narrowWindow(true);
      const fetch = serve();
      render(<App />);
      await screen.findByRole('heading', { name: 'Limits' });
      await waitFor(() => expect((screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement).disabled).toBe(false));
      fetch.mockImplementation(async () => Response.json({ error: 'refresh failed' }, { status: 500 }));
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
      expect((await screen.findByRole('alert')).textContent).toContain('refresh failed');
    });

    it('swaps the shell when the window crosses 768 px', async () => {
      const resize = narrowWindow(false);
      serve();
      render(<App />);
      await screen.findByRole('heading', { name: 'Weekly limit' });
      expect(document.querySelector('.side-menu')).toBeTruthy();
      resize(true);
      expect(document.querySelector('.side-menu')).toBeNull();
      expect(document.querySelector('.phone-bar')).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Summary');
      resize(false);
      expect(document.querySelector('.phone-bar')).toBeNull();
      expect(document.querySelector('.side-menu')).toBeTruthy();
    });
  });

  describe('update notice', () => {
    const NPM = { install: 'npm', latest: '0.7.0', version: '0.6.2' };

    /** Serves the version answer, and a summary with the version check on or off. */
    function serveVersion(answer: object | undefined, updateCheck = true) {
      return serve((url) => {
        if (url.startsWith('/api/version'))
          return answer ? Response.json(answer) : Response.json({ error: 'Not found' }, { status: 404 });
        return url.startsWith('/api/range') ? undefined : Response.json({ ...summary(), updateCheck });
      });
    }

    const openMenu = async () => {
      const button = screen.getByRole('button', { name: /My dashboard/ });
      button.focus();
      fireEvent.click(button);
      return within(await screen.findByRole('menu'));
    };

    afterEach(() => localStorage.clear());

    it('shows a bar above the page when npm has a newer version, and its Update opens the dialog with Update now', async () => {
      serveVersion(NPM);
      render(<App />);
      const bar = await screen.findByRole('region', { name: 'Update available' });
      expect(bar.textContent).toContain('Version 0.7.0 is out');
      expect(bar.parentElement!.className).toBe('app-column');
      expect(bar.parentElement!.firstElementChild).toBe(bar);
      fireEvent.click(within(bar).getByRole('button', { name: 'Update' }));
      const dialog = within(await screen.findByRole('dialog', { name: 'Update to 0.7.0' }));
      expect(dialog.getByText(/You have 0\.6\.2\./)).toBeTruthy();
      expect(dialog.getByRole('button', { name: 'Update now' })).toBeTruthy();
    });

    it('gives a Docker install the Docker steps', async () => {
      serveVersion({ ...NPM, install: 'docker' });
      render(<App />);
      fireEvent.click(within(await screen.findByRole('region', { name: 'Update available' })).getByRole('button', { name: 'Update' }));
      expect((await screen.findByRole('code')).textContent).toBe('docker compose pull\ndocker compose up -d');
    });

    it('stays closed for that version in this browser, keeps the menu item, and comes back for the next version', async () => {
      serveVersion(NPM);
      const { unmount } = render(<App />);
      fireEvent.click(within(await screen.findByRole('region', { name: 'Update available' })).getByRole('button', { name: 'Close' }));
      expect(screen.queryByRole('region', { name: 'Update available' })).toBeNull();
      expect(localStorage.getItem('cca-update-hidden')).toBe('0.7.0');
      expect((await openMenu()).getByRole('menuitem', { name: 'Update to 0.7.0' })).toBeTruthy();
      unmount();
      cleanup();

      serveVersion(NPM);
      render(<App />);
      await screen.findByRole('heading', { name: 'Weekly limit' });
      await openMenu().then(menu => menu.findByText('Version 0.6.2'));
      expect(screen.queryByRole('region', { name: 'Update available' })).toBeNull();
      cleanup();

      serveVersion({ ...NPM, latest: '0.7.1' });
      render(<App />);
      expect((await screen.findByRole('region', { name: 'Update available' })).textContent).toContain('Version 0.7.1 is out');
    });

    it('opens the same dialog from the menu item', async () => {
      serveVersion(NPM);
      render(<App />);
      await screen.findByRole('region', { name: 'Update available' });
      fireEvent.click((await openMenu()).getByRole('menuitem', { name: 'Update to 0.7.0' }));
      expect(await screen.findByRole('dialog', { name: 'Update to 0.7.0' })).toBeTruthy();
    });

    it('shows the version at the foot of the menu on every install, and no update on a clone', async () => {
      serveVersion({ install: 'clone', version: '0.6.2' });
      render(<App />);
      await screen.findByRole('heading', { name: 'Weekly limit' });
      const menu = await openMenu();
      expect(await menu.findByText('Version 0.6.2')).toBeTruthy();
      expect(menu.queryByRole('menuitem', { name: /^Update to/ })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Update available' })).toBeNull();
    });

    it('hides the bar and the menu item, and keeps the version, while the check is off', async () => {
      serveVersion(NPM, false);
      render(<App />);
      await screen.findByRole('heading', { name: 'Weekly limit' });
      const menu = await openMenu();
      expect(await menu.findByText('Version 0.6.2')).toBeTruthy();
      expect(menu.queryByRole('menuitem', { name: /^Update to/ })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Update available' })).toBeNull();
    });

    it('shows no version and no notice when the server has no version route', async () => {
      const fetch = serveVersion(undefined);
      render(<App />);
      await screen.findByRole('heading', { name: 'Weekly limit' });
      await waitFor(() => expect(fetch.mock.calls.some(([url]) => String(url).startsWith('/api/version'))).toBe(true));
      const menu = await openMenu();
      expect(menu.queryByText(/^Version /)).toBeNull();
      expect(screen.queryByRole('region', { name: 'Update available' })).toBeNull();
    });

    it('shows the card on a phone, and its Not now keeps the menu item in the sheet', async () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
      serveVersion(NPM);
      render(<App />);
      const card = await screen.findByRole('region', { name: 'Update available' });
      expect(card.className).toBe('update-card');
      fireEvent.click(within(card).getByRole('button', { name: 'Not now' }));
      expect(screen.queryByRole('region', { name: 'Update available' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'My dashboard' }));
      expect(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Update to 0.7.0' })).toBeTruthy();
    });
  });
});

/** The font files the share image inlines, and `/api/range` under its model filter, beside what `serve` answers. */
function fontFiles(url: string): Response | undefined {
  if (url.includes('figtree'))
    return { ok: true, blob: async () => new Blob(['font']) } as Response;
  if (!url.startsWith('/api/range'))
    return undefined;
  const params = new URL(url, 'http://localhost').searchParams;
  const models = params.getAll('model');
  return Response.json(buildRanged(input(), { from: Number(params.get('from')), to: Number(params.get('to')) }, models.length > 0 ? { models } : undefined, { view: (params.get('view') as null | UsageView) ?? undefined }));
}

/** The `/api/range` requests of one view, as their parameters. */
function rangeAsks(fetch: ReturnType<typeof serve>, view: string) {
  return fetch.mock.calls
    .filter(([url]) => url.startsWith('/api/range'))
    .map(([url]) => new URL(url, 'http://localhost').searchParams)
    .filter(params => params.get('view') === view);
}

describe('share', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
    // jsdom draws nothing: enough of a canvas for the dialog to make its PNG.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage: () => {}, measureText: (text: string) => ({ width: text.length * 10 }) }) as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob(['png'], { type: 'image/png' })));
    HTMLImageElement.prototype.decode = () => Promise.resolve();
    URL.createObjectURL = () => 'blob:image';
    URL.revokeObjectURL = () => {};
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    location.hash = '';
  });

  const go = (hash: string) => act(() => {
    location.hash = hash;
    dispatchEvent(new HashChangeEvent('hashchange'));
  });

  it('opens from Tokens\' title row with the image of its range, filters and unit', async () => {
    location.hash = '#/tokens?range=12months&model=claude-opus-5-5&unit=usd';
    const fetch = serve(fontFiles);
    render(<App />);
    await screen.findByRole('region', { name: 'Period totals' });
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByRole('dialog', { name: 'Share' })).toBeTruthy();
    await waitFor(() => expect(rangeAsks(fetch, 'share')).toHaveLength(1));
    const [shared] = rangeAsks(fetch, 'share');
    const [tokens] = rangeAsks(fetch, 'tokens');
    expect([shared!.get('from'), shared!.get('to'), shared!.getAll('model')]).toEqual([tokens!.get('from'), tokens!.get('to'), ['claude-opus-5-5']]);
    expect(await within(screen.getByRole('dialog')).findByRole('img', { name: /Last 12 months: \$/ })).toBeTruthy();
  });

  it('shows the year in review, with a Share button for the image of that year', async () => {
    location.hash = '#/year';
    const fetch = serve(fontFiles);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Every day' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Year in review');
    expect(within(screen.getByRole('main')).getAllByRole('heading', { level: 2 }).map(heading => heading.textContent)).toEqual(['Kind of user', 'Every day', 'Models', 'Projects', 'Hours']);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    const year = new Date(NOW - DAY_MS).getUTCFullYear();
    expect(await within(await screen.findByRole('dialog', { name: 'Share' })).findByRole('img', { name: new RegExp(`^${year}: `) })).toBeTruthy();
    // The page's answer and the dialog's own, which masks by its own switch.
    expect(rangeAsks(fetch, 'year')).toHaveLength(2);
    // Closing it does not turn it into the period's.
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rangeAsks(fetch, 'share')).toHaveLength(0);
  });

  it('shows the kind of user with what proves it, then the other traits', async () => {
    location.hash = '#/year';
    const kinds = [{ id: 'night-owl', value: 33 }, { id: 'juggler', value: 19 }, { id: 'conductor', value: 53 }];
    serve((url) => {
      if (!url.startsWith('/api/range'))
        return undefined;
      const params = new URL(url, 'http://localhost').searchParams;
      const answer = buildRanged(input(), { from: Number(params.get('from')), to: Number(params.get('to')) }, undefined, { view: 'year' });
      return Response.json({ ...answer, year: { ...answer.year, kinds } });
    });
    render(<App />);
    const section = await screen.findByRole('region', { name: 'Kind of user' });
    for (const text of ['Night owl', 'The best ideas come after midnight.', 'of your tokens between 00:00 and 05:00', '06:00'])
      expect(section.textContent).toContain(text);
    const traits = within(section).getAllByRole('listitem').map(item => item.textContent);
    expect(traits).toEqual(['Juggler19 conversations on a usual day', 'Conductor53% of your tokens went to subagents']);
    expect(section.querySelectorAll('.year-kind-drawing')).toHaveLength(3);
  });

  it('shows the achievements, asked only on their page', async () => {
    location.hash = '#/tokens';
    const fetch = serve(fontFiles);
    const asked = () => fetch.mock.calls.filter(([url]) => url.startsWith('/api/achievements'));
    render(<App />);
    await screen.findByRole('region', { name: 'Period totals' });
    expect(asked()).toHaveLength(0);
    await go('#/achievements');
    expect(await screen.findByRole('heading', { name: 'Tokens in a day' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Achievements');
    expect(asked().length).toBeGreaterThan(0);
  });

  it('shares the achievements from their page, without a request of its own nor a Hide names switch', async () => {
    location.hash = '#/achievements';
    const fetch = serve(fontFiles);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Share' }));
    const share = within(await screen.findByRole('dialog', { name: 'Share' }));
    expect(await share.findByRole('img', { name: /^Achievements: Tokens .+ (Bronze|No tier yet)/ })).toBeTruthy();
    expect(share.queryByRole('switch')).toBeNull();
    expect(share.queryByRole('group', { name: 'Image' })).toBeNull();
    expect(rangeAsks(fetch, 'share')).toHaveLength(0);
    expect(rangeAsks(fetch, 'year')).toHaveLength(0);
  });

  it.each([['a wide window', false], ['a phone', true]])('offers no Share on achievements earned since the summary was read, on %s', async (_, phone) => {
    vi.stubGlobal('matchMedia', () => ({ matches: phone, addEventListener: () => {}, removeEventListener: () => {} }));
    location.hash = '#/achievements';
    // The summary of a new install, read before its first call.
    const early = summary();
    serve(url => (/^\/api\/(?:range|achievements)/.test(url) ? undefined : Response.json({ ...early, usage: { ...early.usage, days: [] } })));
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Tokens in a day' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  });

  it('says so for a year without a call, and offers the others', async () => {
    location.hash = '#/year?year=2019';
    const fetch = serve(fontFiles);
    render(<App />);
    expect(await screen.findByText('No usage in 2019.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    expect(rangeAsks(fetch, 'year')).toHaveLength(0);
    fireEvent.click(within(screen.getByRole('group', { name: 'Year' })).getByRole('button', { name: String(new Date(NOW - DAY_MS).getUTCFullYear()) }));
    await act(async () => {
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(await screen.findByRole('heading', { name: 'Every day' })).toBeTruthy();
  });

  it('shows the year on a phone under its title, with the way back to Browse', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    location.hash = '#/year';
    serve(fontFiles);
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Every day' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy();
    expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('link', { name: 'Browse' }).getAttribute('aria-current')).toBe('true');
  });

  it('has no Share button on another tab', async () => {
    location.hash = '#/activity';
    serve();
    render(<App />);
    await screen.findByRole('heading', { name: 'When you work' });
    expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
  });

  it('opens from the phone\'s menu on any view, over the Last 4 weeks while nothing is picked', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    location.hash = '#/summary';
    const fetch = serve(fontFiles);
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'My dashboard' }));
    fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Share' }));
    expect(await within(await screen.findByRole('dialog', { name: 'Share' })).findByRole('img', { name: /^Last 4 weeks/ })).toBeTruthy();
    expect(rangeAsks(fetch, 'share')).toHaveLength(1);
  });

  it('clears filters matching nothing from the phone\'s Summary, by opening Tokens without them', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
    location.hash = '#/tokens?range=12months&model=nothing';
    const fetch = serve(fontFiles);
    render(<App />);
    await screen.findByText('No usage matches these filters.');
    go('#/summary');
    fireEvent.click(await screen.findByRole('button', { name: 'My dashboard' }));
    fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: 'Share' }));
    const share = within(await screen.findByRole('dialog', { name: 'Share' }));
    fireEvent.click(await share.findByRole('button', { name: 'Clear filters' }));
    await act(async () => {
      dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(location.hash).toBe('#/tokens?range=12months');
    expect(await share.findByRole('img', { name: /^Last 12 months/ })).toBeTruthy();
    expect(rangeAsks(fetch, 'share').at(-1)!.has('model')).toBe(false);
  });
});
