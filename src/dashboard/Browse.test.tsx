import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ListedConversation } from '@/core/conversations';
import type { PlanFitInput } from '@/core/planFit';
import type { ListedProject, SearchAnswer } from '@/core/search';
import type { UsageRecord } from '@/core/types';
import type { WeekRow } from '@/core/weekHistory';
import type { Summary } from '@/dashboard/api';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { buildSummary } from '@/core/summary';
import { Browse } from '@/dashboard/Browse';
import { browseValues } from '@/dashboard/browseData';
import { viewOver } from '@/dashboard/rangeTesting';
import { toolTiles } from '@/dashboard/toolsData';

const NOW = Date.now();

/** Ten days of steady use, so the weekly projection is a trend. */
const records: UsageRecord[] = Array.from({ length: 10 }, (_, i) => ({
  cacheRead: 0,
  cacheWrite1h: 0,
  cacheWrite5m: 0,
  input: 0,
  key: `k${i}`,
  model: 'claude-opus-5-5',
  output: 100_000,
  project: 'p',
  ts: new Date(NOW - (i + 1) * 3_600_000).toISOString(),
}));

/** A reading `ago` ms old, with a 5-hour window unless `fiveHour` is left out. */
function summary({ ago = 3_600_000, fiveHour = 10, past, weekly = 95 }: { ago?: number; fiveHour?: number | null; past?: number; weekly?: number } = {}): Summary {
  return {
    ...buildSummary({
      endpointEnabled: true,
      now: NOW,
      planHistory: [{ from: new Date(NOW - 30 * DAY_MS).toISOString(), plan: 'pro', source: 'detected' }],
      records,
      timeZone: 'UTC',
      snapshots: [...past === undefined ? [] : [{ source: 'endpoint' as const, ts: new Date(NOW - 4 * DAY_MS - HOUR_MS).toISOString(), weekly: past, weeklyResetsAt: new Date(NOW - 4 * DAY_MS).toISOString() }], {
        ...(fiveHour === null ? {} : { fiveHour, fiveHourResetsAt: new Date(NOW + 2 * HOUR_MS).toISOString() }),
        source: 'endpoint',
        ts: new Date(NOW - ago).toISOString(),
        weekly,
        weeklyResetsAt: new Date(NOW + 3 * DAY_MS).toISOString(),
      }],
    }),
    status: {},
  };
}

/** Twelve completed weeks and a few sessions, enough for the Plans tab to compare plans. */
function withPlanFit(data: Summary, demands = [41, 55, 63, 47, 118, 72, 58, 66, 49, 84, 62, 77]): Summary {
  const planFit: PlanFitInput = {
    plan: 'pro',
    sessions: [12, 35, 48, 22, 64, 71].map((demand, i) => ({ demand, estimated: false, floor: demand, hiddenHours: 0, hours: 5, pace: 'typical' as const, plan: 'pro' as const, shifts: {}, start: new Date(Date.UTC(2026, 6, 10, 7 + i)).toISOString() })),
    thisWeekSessions: [],
    weeklyBudget: 480,
    weeks: demands.map((demand, i) => ({ cost: demand * 4.8, demand, estimated: false, floor: demand, hiddenHours: 0, hours: 168, plans: ['pro' as const], shifts: {}, start: new Date(Date.UTC(2026, 6, 10 + 7 * i, 7)).toISOString() })),
  };
  return { ...data, planFit };
}

/** The Weeks list with `hits` of `total` weeks over the limit. */
function withWeeks(data: Summary, hits: number, total: number): Summary {
  const weeks = Array.from({ length: total }, (_, i) => (i < hits ? { hit: true } : {})) as WeekRow[];
  return { ...data, weekHistory: { ...data.weekHistory, weeks } };
}

/** Browse with its search field held as the app holds it. */
function Searching({ data, onQuery }: { data: SearchAnswer; onQuery?: (query: string) => void }) {
  const [query, setQuery] = useState('');
  const change = (next: string) => {
    setQuery(next);
    onQuery?.(next);
  };
  return <Browse onQuery={change} picked={{ usage: { back: 0, kind: 'preset', preset: '12months' } }} query={query} search={{ answer: data }} summary={summary()} />;
}

const rowOf = (name: string) => screen.getByRole('link', { name: new RegExp(`^${name}`) });
const valueOf = (name: string) => rowOf(name).querySelector('.browse-value')?.textContent;

function renderBrowse(data: Summary, picked?: Parameters<typeof Browse>[0]['picked']) {
  return render(<Browse onQuery={vi.fn()} picked={picked} query="" search={{}} summary={data} />);
}

describe('browse', () => {
  afterEach(cleanup);

  it('lists the limits views, then the usage views, under their headings, each one link to its view', () => {
    renderBrowse(summary());
    const groups = screen.getAllByRole('navigation');
    expect(screen.getAllByRole('heading').map(h => h.textContent)).toEqual(['Limits', 'Usage']);
    expect(groups.map(group => within(group).getAllByRole('link').map(link => link.getAttribute('href')))).toEqual([
      ['#/overview', '#/weeks', '#/sessions', '#/plans', '#/calibration'],
      ['#/tokens', '#/activity', '#/projects', '#/models', '#/tools', '#/insights', '#/year', '#/achievements'],
    ]);
    expect(within(groups[0]!).getAllByRole('link').map(link => link.querySelector('svg')).every(Boolean)).toBe(true);
  });

  it('carries the usage range picked so far on the usage links and the Weeks one on Weeks only', () => {
    renderBrowse(summary(), { usage: { back: 0, kind: 'preset', preset: '12months' }, weeks: { back: 1, kind: 'preset', preset: 'week' } });
    expect(rowOf('Tokens').getAttribute('href')).toBe('#/tokens?range=12months');
    expect(rowOf('Insights').getAttribute('href')).toBe('#/insights?range=12months');
    expect(rowOf('Weeks').getAttribute('href')).toBe('#/weeks?range=week&back=1');
    expect(rowOf('Plans').getAttribute('href')).toBe('#/plans');
  });

  describe('tools', () => {
    const now = Date.parse('2026-10-08T12:00:00Z');
    /** A call with `results` Bash results back, `failed` of them failed. */
    const call = (day: string, i: number, results: number, failed: number, extra: Partial<UsageRecord> = {}): UsageRecord => ({
      ...records[0]!,
      context: { Bash: { chars: 1, images: 0, results } },
      errors: failed > 0 ? { Bash: { failed } } : {},
      format: 11,
      key: `${day}-${i}`,
      tools: { Bash: results },
      ts: `${day}T10:00:00Z`,
      ...extra,
    });
    const input = (calls: UsageRecord[]) => ({ endpointEnabled: true, now, planHistory: [], records: calls, snapshots: [], timeZone: 'UTC' });
    const dataOf = (calls: UsageRecord[]): Summary => ({ ...buildSummary(input(calls)), status: {} });
    /** The Failed tile of Tools on "Last 4 weeks", without a filter. */
    const toolsFigure = (calls: UsageRecord[]) => {
      const { view } = viewOver(input(calls), { back: 0, kind: 'preset', preset: '4weeks' }, undefined, 'tools');
      const { previous, tools, usage } = view.history;
      return toolTiles({ ctx: view.ctx, previous, range: view.range, usage }, tools!.prompts);
    };

    beforeEach(() => vi.useFakeTimers({ now, toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    it('says the share of the tool calls that failed in the last 4 weeks, as the Tools tile does', () => {
      // 1 Sept is older than the 4 weeks; a result not back yet is in neither sum.
      const calls = [call('2026-09-01', 0, 10, 10), call('2026-09-20', 0, 30, 1), call('2026-10-06', 0, 8, 0), call('2026-10-07', 0, 0, 0, { context: undefined, tools: { Bash: 5 } })];
      const tile = toolsFigure(calls);
      expect(tile.known && tile.failed.value).toBeCloseTo(1 / 38, 12);
      renderBrowse(dataOf(calls));
      expect(valueOf('Tools')).toBe('2.6% failed');
    });

    it('says nothing without a result of a call with the quality fields', () => {
      renderBrowse(dataOf([call('2026-09-01', 0, 10, 1), call('2026-10-06', 0, 0, 0, { context: undefined })]));
      expect(valueOf('Tools')).toBeUndefined();
    });

    it('says nothing once 1 call in 100 lacks them, as the tile reads "—" there', () => {
      const calls = (uncovered: number) => Array.from({ length: 100 }, (_, i) => call('2026-10-06', i, 1, 0, i < uncovered ? { format: undefined } : {}));
      renderBrowse(dataOf(calls(0)));
      expect(valueOf('Tools')).toBe('0% failed');
      cleanup();
      renderBrowse(dataOf(calls(1)));
      expect(valueOf('Tools')).toBeUndefined();
      expect(toolsFigure(calls(1)).known).toBe(false);
    });
  });

  it('counts the tips of the last 4 weeks on Insights, and says nothing without one', () => {
    const data = summary();
    for (const [tips, value] of [[4, '4 tips'], [1, '1 tip'], [0, undefined]] as const) {
      renderBrowse({ ...data, usage: { ...data.usage, tips } });
      expect(valueOf('Insights')).toBe(value);
      cleanup();
    }
  });

  it('counts the projects of the last 4 weeks on Projects, and says nothing without one', () => {
    const data = summary();
    renderBrowse({ ...data, usage: { ...data.usage, projects: 12 } });
    expect(valueOf('Projects')).toBe('12');
    cleanup();
    renderBrowse({ ...data, usage: { ...data.usage, projects: 0 } });
    expect(valueOf('Projects')).toBeUndefined();
  });

  it('says on Models the family with the most tokens of the last 4 weeks and its share', () => {
    const data = summary();
    const row = (key: string, output: number) => ({ key, output });
    renderBrowse({ ...data, usage: { ...data.usage, models: [row('claude-opus-5-5', 20), row('claude-sonnet-5-5', 50), row('claude-sonnet-5-6', 23), row('claude-haiku-5-5', 7)] } });
    expect(valueOf('Models')).toBe('Sonnet 73%');
    cleanup();
    renderBrowse({ ...data, usage: { ...data.usage, models: [] } });
    expect(valueOf('Models')).toBeUndefined();
  });

  describe('search', () => {
    const now = Date.parse('2026-10-08T12:00:00');
    const at = (day: number, time = '09:00') => Date.parse(`2026-10-0${day}T${time}:00`);
    const project = (name: string, i: number): ListedProject => ({ name, conversations: i, key: `key-${name}`, last: at(8 - i), path: `s:\\Dev\\${name}`, tokens: 1_000_000 * (i + 1) });
    const conversation = (sessionId: string, title: string | undefined, last: number): ListedConversation => ({ branch: 'main', last, project: { name: 'app', path: 's:\\Dev\\app' }, sessionId, tokens: 87_000, ...title === undefined ? {} : { title } });
    const answer: SearchAnswer = {
      projects: ['ecs', 'engine', 'recipes', 'website', 'Éditeur'].map(project),
      conversations: [
        conversation('s0', 'Rename the export button', at(8, '11:17')),
        conversation('s1', undefined, at(7)),
        ...Array.from({ length: 11 }, (_, i) => conversation(`r${i}`, `Review ${i}`, at(6))),
      ],
    };

    beforeEach(() => vi.useFakeTimers({ now, toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());

    const field = () => screen.getByRole('searchbox', { name: 'Search projects and conversations' });
    const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
    const listOf = (heading: string) => screen.getByRole('heading', { name: heading }).closest('section')!;
    const rowsOf = (heading: string) => within(listOf(heading)).getAllByRole('link').map(link => [link.querySelector('.list-title')!.textContent, link.querySelector('.list-sub')!.textContent, link.querySelector('.list-value')!.textContent]);

    const searching = (onQuery?: (query: string) => void) => <Searching data={answer} onQuery={onQuery} />;

    it('asks for what it searches as soon as the field is used', () => {
      const onQuery = vi.fn();
      render(searching(onQuery));
      expect(onQuery).not.toHaveBeenCalled();
      fireEvent.focus(field());
      expect(onQuery).toHaveBeenCalledWith('');
    });

    it('lists the views while the field is empty or blank, and no result', () => {
      render(searching());
      for (const text of ['', '   ']) {
        type(text);
        expect(screen.getByRole('link', { name: /^Tokens/ })).toBeTruthy();
        expect(screen.queryByRole('heading', { name: 'Conversations' })).toBeNull();
      }
    });

    it('lists the projects then the conversations in place of the views, 3 and 10 of them, with how many more match', () => {
      render(searching());
      type('e');
      expect(screen.queryByRole('link', { name: /^Tokens/ })).toBeNull();
      expect(screen.getAllByRole('heading').map(h => h.textContent)).toEqual(['Projects', 'Conversations']);
      expect(rowsOf('Projects')).toEqual([
        ['ecs', '0 conversations · today', '1.00m'],
        ['engine', '1 conversation · Wed 7 Oct', '2.00m'],
        ['recipes', '2 conversations · Tue 6 Oct', '3.00m'],
      ]);
      expect(within(listOf('Projects')).getByText('2 more match')).toBeTruthy();
      expect(rowsOf('Conversations')).toHaveLength(10);
      // `s1` has no title and no "e" where it ran: 12 of the 13 match.
      expect(within(listOf('Conversations')).getByText('2 more match')).toBeTruthy();
      expect(rowsOf('Conversations')[0]).toEqual(['Rename the export button', 'app · today, 11:17', '87.0k']);
    });

    it('matches any part of the shown name, case and accents ignored', () => {
      render(searching());
      type('EDIT');
      expect(rowsOf('Projects').map(([name]) => name)).toEqual(['Éditeur']);
      expect(screen.queryByRole('heading', { name: 'Conversations' })).toBeNull();
      // A conversation without a title shows where it ran, and is found by it.
      type('app · ma');
      expect(rowsOf('Conversations')).toEqual([['app · main', 'Wed 7 Oct', '87.0k']]);
      expect(screen.queryByRole('heading', { name: 'Projects' })).toBeNull();
      expect(screen.queryByText(/more match/)).toBeNull();
    });

    it('opens each result\'s page, the range kept', () => {
      render(searching());
      type('ecs');
      expect(within(listOf('Projects')).getByRole('link').getAttribute('href')).toBe('#/projects/key-ecs?range=12months');
      type('export');
      expect(within(listOf('Conversations')).getByRole('link').getAttribute('href')).toBe('#/conversations/s0?range=12months');
    });

    it('says when nothing matches', () => {
      render(searching());
      type('zzz');
      expect(screen.getByText('No match')).toBeTruthy();
      expect(screen.queryAllByRole('link')).toEqual([]);
    });

    it('says it is loading, then why it could not', () => {
      const { rerender } = render(<Browse onQuery={vi.fn()} query="e" search={{}} summary={summary()} />);
      expect(screen.getByRole('status').textContent).toContain('Loading');
      rerender(<Browse onQuery={vi.fn()} query="e" search={{ error: 'Offline' }} summary={summary()} />);
      expect(screen.getByRole('alert').textContent).toContain('Offline');
    });
  });

  describe('tokens and activity', () => {
    afterEach(() => vi.useRealTimers());

    /** A summary read on Thursday 8 Oct at noon, with one call of a million tokens on each of `days`. */
    const usageOn = (...days: string[]): Summary => {
      const now = Date.parse('2026-10-08T12:00:00Z');
      vi.useFakeTimers({ now, toFake: ['Date'] });
      const calls = days.map(day => ({ ...records[0]!, key: day, output: 1_000_000, ts: `${day}T10:00:00Z` }));
      return { ...buildSummary({ endpointEnabled: true, now, planHistory: [], records: calls, snapshots: [], timeZone: 'UTC' }), status: {} };
    };

    it('says the tokens of the last 4 weeks and the current streak', () => {
      // 1 Sept is older than the 4 weeks, which start on Monday 14 Sept.
      renderBrowse(usageOn('2026-09-01', '2026-09-20', '2026-10-06', '2026-10-07'));
      expect(valueOf('Tokens')).toBe('3.00m in 4 weeks');
      expect(valueOf('Activity')).toBe('2-day streak');
    });

    it('says neither without a call in the 4 weeks nor a streak running', () => {
      renderBrowse(usageOn('2026-09-01'));
      expect(valueOf('Tokens')).toBeUndefined();
      expect(valueOf('Activity')).toBeUndefined();
    });
  });

  describe('overview', () => {
    it('says the weekly % and the status word, in the status color', () => {
      renderBrowse(summary());
      expect(valueOf('Overview')).toMatch(/^95% · cap likely$/);
      expect(rowOf('Overview').querySelector('.browse-value')!.getAttribute('data-kind')).toBe('cap');
    });

    it('colors an on-track week as such', () => {
      renderBrowse(summary({ weekly: 33 }));
      expect(valueOf('Overview')).toBe('33% · on track');
      expect(rowOf('Overview').querySelector('.browse-value')!.getAttribute('data-kind')).toBe('good');
    });

    it('writes ≈ for an estimate, as the status bar does', () => {
      renderBrowse(summary({ ago: 8 * HOUR_MS }));
      expect(valueOf('Overview')).toMatch(/^≈ 9\d% · cap likely$/);
    });

    it('says the % alone without a projection, and nothing without a reading', () => {
      const data = summary();
      renderBrowse({ ...data, current: { ...data.current!, forecast: undefined } });
      expect(valueOf('Overview')).toBe('95%');
      expect(rowOf('Overview').querySelector('.browse-value')!.getAttribute('data-kind')).toBeNull();
      cleanup();
      renderBrowse({ ...data, current: undefined });
      expect(valueOf('Overview')).toBeUndefined();
    });
  });

  describe('weeks', () => {
    it('counts the weeks over the limit among the listed ones', () => {
      renderBrowse(withWeeks(summary(), 2, 12));
      expect(valueOf('Weeks')).toBe('2 of 12 capped');
    });

    it('says none capped, and nothing without a week', () => {
      renderBrowse(withWeeks(summary(), 0, 3));
      expect(valueOf('Weeks')).toBe('0 of 3 capped');
      cleanup();
      renderBrowse(withWeeks(summary(), 0, 0));
      expect(valueOf('Weeks')).toBeUndefined();
    });

    it('counts the weeks at or over the weekly limit threshold, as the Weeks tab does', () => {
      const capped = summary({ past: 99 });
      renderBrowse(capped);
      expect(capped.weekHistory.stats.hit).toBe(1);
      expect(valueOf('Weeks')).toBe(`1 of ${capped.weekHistory.weeks.length} capped`);
      cleanup();
      const calm = summary({ past: 40 });
      renderBrowse(calm);
      expect(valueOf('Weeks')).toBe(`0 of ${calm.weekHistory.weeks.length} capped`);
    });
  });

  describe('5-hour sessions', () => {
    it('says the % now while a window runs', () => {
      renderBrowse(summary());
      expect(valueOf('5-hour sessions')).toBe('10% now');
    });

    it('says nothing without a window', () => {
      renderBrowse(summary({ fiveHour: null }));
      expect(valueOf('5-hour sessions')).toBeUndefined();
    });

    it('prints an estimated % with ≈', () => {
      const data = summary();
      renderBrowse({ ...data, fiveHourSession: { ...data.fiveHourSession!, estimatedNow: 14 } });
      expect(valueOf('5-hour sessions')).toBe('≈ 14% now');
    });
  });

  describe('plans', () => {
    it('names the best plan and its verdict, as the Plans tab does', () => {
      renderBrowse(withPlanFit(summary(), Array.from<number>({ length: 12 }).fill(40)));
      expect(valueOf('Plans')).toBe('Pro fits');
      cleanup();
      renderBrowse(withPlanFit(summary(), Array.from<number>({ length: 12 }).fill(300)));
      expect(valueOf('Plans')).toBe('Max fits');
    });

    it('says nothing below the weeks a comparison needs', () => {
      renderBrowse(summary());
      expect(valueOf('Plans')).toBeUndefined();
    });
  });

  describe('calibration', () => {
    it('says the typical error of the fit', () => {
      const data = summary();
      renderBrowse({ ...data, calibration: { from: new Date(NOW - 10 * DAY_MS).toISOString(), k: 0.5, n: 6, rmse: 3 } });
      expect(valueOf('Calibration')).toBe('Fit ±3%');
      cleanup();
      renderBrowse({ ...data, calibration: { from: new Date(NOW - 10 * DAY_MS).toISOString(), k: 0.5, n: 6, rmse: 3.14 } });
      expect(valueOf('Calibration')).toBe('Fit ±3.1%');
    });

    it('says nothing without a calibration', () => {
      renderBrowse({ ...summary(), calibration: undefined });
      expect(valueOf('Calibration')).toBeUndefined();
    });
  });

  it('says on Achievements the highest tier reached, once their answer is there', () => {
    renderBrowse(summary());
    expect(valueOf('Achievements')).toBeUndefined();
    cleanup();
    render(<Browse achievements={{ tracks: [{ id: 'tokens', since: '2026-12-01', tier: 2, value: 2e9 }, { id: 'streak', tier: 0, value: 1 }] }} onQuery={vi.fn()} query="" search={{}} summary={summary()} />);
    expect(valueOf('Achievements')).toBe('1 silver');
  });

  it('has the values as data, for the views that have one', () => {
    const data = withWeeks(withPlanFit(summary()), 1, 4);
    expect(Object.keys(browseValues(data, NOW)).sort()).toEqual(['activity', 'models', 'overview', 'plans', 'projects', 'sessions', 'tokens', 'weeks', 'year']);
  });
});
