import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PlanCost } from '@/core/planCost';
import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { Bucket } from '@/dashboard/usageData';

import { dayKey } from '@/core/aggregate';
import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { previousRange, resolveRange } from '@/core/range';
import { buildRanged } from '@/core/ranged';
import { anonymizeRanged } from '@/dashboard/anonymize';
import { formatDay, formatTokenCount, formatUsd } from '@/dashboard/format';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';
import { Tokens } from '@/dashboard/Tokens';
import { UpgradeTick, UsageTooltip } from '@/dashboard/UsageChart';

const NOW = Date.now();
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
    titles: { s1: { title: 'Build the tab' } },
  };
}

/** The Tokens tab over `choice`, this week by default. */
function tokensOf(records: UsageRecord[], choice: RangeChoice = WEEK) {
  const { view } = viewOver(inputOf(records), choice, undefined, 'tokens');
  return <Tokens view={view} />;
}

const renderTokens = (records: UsageRecord[], choice: RangeChoice = WEEK) => render(tokensOf(records, choice), { wrapper: TipProvider });

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
const tiles = () => [...screen.getByLabelText('Period totals').querySelectorAll('.tile')];
/** Each tile's label, value and change, as read. */
const tileTexts = () => tiles().map(tile => ['.tile-label', '.tile-value', '.trend-change'].map(part => tile.querySelector(part)!.textContent));
/** The text of each part of a ranking's lines, in the order shown; a line that opens a page holds its parts in its link. */
function rankLines(name: string) {
  return within(card(name)).getAllByRole('listitem').map(line => [...(line.querySelector(':scope > a') ?? line).children]
    .filter(part => part instanceof HTMLElement && !part.classList.contains('rank-track'))
    .map(part => part.textContent));
}
/** The bar widths of a ranking's lines, in percent of the longest. */
const rankWidths = (name: string) => [...card(name).querySelectorAll<HTMLElement>('.rank-track > *')].map(bar => Number.parseFloat(bar.style.width));

/** The text of the CSV the download button saves, and the file's name. */
async function downloaded(): Promise<{ name: string; text: string }> {
  const blobs: Blob[] = [];
  const names: string[] = [];
  const revoke = vi.fn();
  // jsdom has no object URLs.
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = (blob: Blob) => `blob:${blobs.push(blob)}`;
    static revokeObjectURL = revoke;
  });
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
  await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:1'));
  click.mockRestore();
  vi.unstubAllGlobals();
  return { name: names[0]!, text: await blobs[0]!.text() };
}

describe('tokens tab', () => {
  afterEach(cleanup);

  const records = [
    rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode', gitBranch: 'main', thinking: 250_000 }),
    rec(2 * HOUR_MS, { agentType: 'Explore', entrypoint: 'claude-vscode', gitBranch: 'main', sidechain: true }),
    rec(3 * HOUR_MS, { cwd: 'S:\\Dev\\other', effort: 'xhigh', entrypoint: 'cli', model: 'claude-haiku-4-5', sessionId: 's2' }),
    rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
  ];

  it('holds the tiles, the daily chart, the models, the plan\'s worth and the rankings, and nothing of the other views', () => {
    renderTokens(records);
    expect(screen.getByLabelText('Period totals')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Tokens per day', 'By model', 'Value for the price', 'By project', 'By branch']);
    for (const name of ['Where output goes', 'Who spends it', 'By skill or command', 'Conversations by size', 'What stays in the context', 'First call of a conversation', 'Far above your usual', 'Cache hit', 'Why the cache was written', 'When you work'])
      expect(screen.queryByRole('heading', { name })).toBeNull();
  });

  it('shows only the empty state for a period without usage', () => {
    renderTokens([rec(10 * DAY_MS)]);
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
    expect(screen.queryByLabelText('Period totals')).toBeNull();
  });

  describe('tiles', () => {
    const counts = { cacheRead: 4_000_000, cacheWrite5m: 1000, format: 11 };
    /** This week's two calls of one prompt, one call in the same days of last week, and one before that. */
    const compared = [
      rec(HOUR_MS, { ...counts, input: 3000, output: 2_000_000, promptId: 'p1' }),
      rec(2 * HOUR_MS, { format: 11, output: 0, promptId: 'p1', sessionId: 's2' }),
      rec(8 * DAY_MS, { ...counts, input: 1000, output: 4_000_000, promptId: 'p0' }),
      rec(20 * DAY_MS),
    ];

    it('gives the tokens by kind, the conversations and the prompts, each against the previous period', () => {
      renderTokens(compared);
      expect(tileTexts()).toEqual([
        ['Input', formatTokenCount(3000), 'Up 200%'],
        ['Output', formatTokenCount(2_000_000), 'Down 50%'],
        ['Cache read', formatTokenCount(4_000_000), '0%'],
        ['Cache write', formatTokenCount(1000), '0%'],
        ['Conversations', '2', 'Up 100%'],
        ['Prompts', '1', '0%'],
      ]);
      expect(tiles().every(tile => tile.querySelector('svg.sparkline path'))).toBe(true);
    });

    it('draws a flat arrow, neither up nor down, for a change that rounds to 0%', () => {
      // 0.4% fewer input tokens than last week, and as much output.
      renderTokens([rec(HOUR_MS, { input: 996 }), rec(8 * DAY_MS, { input: 1000 }), rec(20 * DAY_MS)]);
      for (const i of [0, 1]) {
        expect(tileTexts()[i]![2]).toBe('0%');
        expect(tiles()[i]!.querySelector('.trend-change svg')!.classList).toContain('lucide-arrow-right');
      }
    });

    it('names the day and its figure under the pointer on a trend line', () => {
      renderTokens(compared);
      const tips = [...tiles()[0]!.querySelectorAll('.sparkline-at')].map(tipOf);
      expect(tips.filter(text => !text.endsWith('\n0'))).toEqual([`${formatDay(dayKey(NOW - HOUR_MS, 'UTC'))}\n${formatTokenCount(3000)}`]);
    });

    it('splits a trend line of two days in two halves', () => {
      renderTokens(compared, { from: dayKey(NOW - DAY_MS, 'UTC'), kind: 'custom', to: dayKey(NOW, 'UTC') });
      const zones = [...tiles()[0]!.querySelectorAll<HTMLElement>('.sparkline-at')];
      expect(zones.map(zone => [zone.style.left, zone.style.width])).toEqual([['0%', '50%'], ['50%', '50%']]);
    });

    it('names a weekly window on the trend line of a long range', () => {
      renderTokens([...compared, rec(100 * DAY_MS)], ALL);
      expect(tipOf(tiles()[4]!.querySelector('.sparkline-at')!)).toMatch(/^from .+\n\d+$/);
    });

    it('shows no change for All time', () => {
      renderTokens(compared, ALL);
      expect(tileTexts().map(([,, change]) => change)).toEqual(['', '', '', '', '', '']);
      expect(tiles()[0]!.querySelector('svg.sparkline')).toBeTruthy();
    });

    it('reads a dash, without change or sparkline, for Prompts over calls read before the fields it needs', () => {
      renderTokens(records);
      const prompts = tiles()[5]!;
      expect(tileTexts()[5]).toEqual(['Prompts', '—', '']);
      expect(prompts.querySelector('svg.sparkline')).toBeNull();
    });
  });

  describe('daily chart', () => {
    const FOUR_WEEKS: RangeChoice = { back: 0, kind: 'preset', preset: '4weeks' };

    it('counts tokens per day, with no unit or bucket toggle', () => {
      renderTokens([rec(HOUR_MS)], FOUR_WEEKS);
      expect(within(card('Tokens per day')).getByRole('img', { name: 'Tokens per day by model family' })).toBeTruthy();
      expect(within(card('Tokens per day')).getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual(['Download CSV']);
    });

    it('takes weekly windows beyond 62 days', () => {
      renderTokens([rec(5 * DAY_MS), rec(100 * DAY_MS)], { back: 0, kind: 'preset', preset: '12months' });
      expect(screen.getByRole('heading', { name: 'Tokens per week' })).toBeTruthy();
    });

    it('still draws the bars of a two-year range on a phone', () => {
      // jsdom lays nothing out: the observer gives the chart the width it has on a 390 px screen.
      vi.stubGlobal('ResizeObserver', class {
        callback: ResizeObserverCallback;

        constructor(callback: ResizeObserverCallback) {
          this.callback = callback;
        }

        disconnect() {}
        observe() {
          this.callback([{ contentRect: { height: 226, width: 317 } } as ResizeObserverEntry], this);
        }

        unobserve() {}
      });
      try {
        renderTokens([rec(HOUR_MS)], { from: dayKey(NOW - 730 * DAY_MS, 'UTC'), kind: 'custom', to: dayKey(NOW, 'UTC') });
        const widths = [...card('Tokens per week').querySelectorAll('.recharts-bar-rectangle path')].map(bar => Number(bar.getAttribute('width')));
        expect(widths).toHaveLength(1);
        expect(widths[0]).toBeGreaterThan(1);
      }
      finally {
        vi.unstubAllGlobals();
      }
    });

    it('names the upgrade mark in the chart legend only when a day has an upgrade', () => {
      renderTokens([rec(3 * DAY_MS, { version: '2.1.300' }), rec(DAY_MS, { version: '2.1.325' })]);
      expect(within(card('Tokens per day')).getByText('Claude Code upgrade')).toBeTruthy();
    });

    it('names it on the weekly chart too', () => {
      renderTokens([rec(100 * DAY_MS, { version: '2.1.300' }), rec(5 * DAY_MS, { version: '2.1.325' })], { back: 0, kind: 'preset', preset: '12months' });
      expect(within(card('Tokens per week')).getByText('Claude Code upgrade')).toBeTruthy();
    });

    it('has no upgrade legend without an upgrade', () => {
      renderTokens([rec(DAY_MS, { version: '2.1.300' })]);
      expect(within(card('Tokens per day')).queryByText('Claude Code upgrade')).toBeNull();
    });

    it('downloads the range as CSV, a line per day and model with its tokens and API cost', async () => {
      const record = rec(HOUR_MS, { cacheRead: 400, cacheWrite5m: 30, input: 5 });
      renderTokens([record], FOUR_WEEKS);
      const { view } = viewOver(inputOf([record]), FOUR_WEEKS);
      const { name, text } = await downloaded();
      expect(name).toBe(`claude-usage-${dayKey(view.range.from, 'UTC')}-${dayKey(view.range.to - 1, 'UTC')}.csv`);
      const [head, line, end] = text.split('\r\n');
      expect(head).toBe('date,model,input,output,cache_read,cache_write,api_cost_usd');
      expect(line).toMatch(new RegExp(`^${dayKey(NOW - HOUR_MS, 'UTC')},claude-opus-5-5,5,1000000,400,30,\\d+\\.\\d{4}$`));
      expect(end).toBe('');
    });

    it('downloads only what the filter keeps', async () => {
      const input = inputOf([rec(HOUR_MS), rec(2 * HOUR_MS, { model: 'claude-haiku-4-5' })]);
      const { view } = viewOver(input, FOUR_WEEKS);
      const range = resolveRange(FOUR_WEEKS, view.ctx);
      const history = buildRanged(input, range, { models: ['claude-haiku-4-5'] }, { view: 'tokens' });
      render(<Tokens view={{ ...view, history }} />, { wrapper: TipProvider });
      const lines = (await downloaded()).text.trim().split('\r\n').slice(1);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(',claude-haiku-4-5,');
    });
  });

  describe('by model', () => {
    it('ranks the families by tokens, each with its share and its bar against the largest', () => {
      renderTokens([rec(HOUR_MS, { model: 'claude-haiku-4-5' }), rec(2 * HOUR_MS, { input: 2_000_000 })]);
      expect(rankLines('By model')).toEqual([
        ['Opus', formatTokenCount(3_000_000), '75%'],
        ['Haiku', formatTokenCount(1_000_000), '25%'],
      ]);
      expect(rankWidths('By model')).toEqual([100, expect.closeTo(100 / 3, 5)]);
    });

    it('sums the weekly windows of a long range', () => {
      renderTokens([rec(5 * DAY_MS), rec(100 * DAY_MS)], { back: 0, kind: 'preset', preset: '12months' });
      expect(rankLines('By model')).toEqual([['Opus', formatTokenCount(2_000_000), '100%']]);
    });

    it('links to Models on the range picked and under the filters', () => {
      const { view } = viewOver(inputOf(records), WEEK, undefined, 'tokens');
      render(<Tokens view={{ ...view, filters: { branches: ['b1'], unit: 'usd' }, picked: { usage: WEEK } }} />, { wrapper: TipProvider });
      expect(within(card('By model')).getByRole('link', { name: 'All models' }).getAttribute('href')).toBe('#/models?range=week&branch=b1&unit=usd');
    });
  });

  describe('value for the price', () => {
    /** This week's view with `planCost` in place of the computed one. */
    function withPlanCost(planCost: PlanCost) {
      const { view } = viewOver(inputOf(records), WEEK, undefined, 'tokens');
      render(<Tokens view={{ ...view, history: { ...view.history, planCost } }} />, { wrapper: TipProvider });
    }
    const figures = () => [...card('Value for the price').querySelectorAll('.tile')].map(tile => [...tile.children].map(part => part.textContent));

    it('sets the API value and its daily average against the plan\'s cost for the same days', () => {
      withPlanCost({ byPlan: [{ cost: 92.4, days: 28, plan: 'max5' }], cost: 92.4, days: 28, plan: 'max5', ratio: 19.4 });
      const [value, plan, ratio] = figures();
      expect(value![0]).toBe('API value');
      expect(value![1]).toBe('$45');
      expect(value![2]).toMatch(/^\$\d+ a day$/);
      expect(plan).toEqual(['Plan', '≈ $92', '28 days of Max']);
      expect(ratio).toEqual(['Value', '19×', 'at API prices']);
      expect(screen.queryByRole('button', { name: 'About the plan cost' })).toBeNull();
    });

    it('breaks the cost down per plan behind the info icon, across a change of plan', () => {
      withPlanCost({ byPlan: [{ cost: 19.12, days: 29, plan: 'pro' }, { cost: 145.05, days: 44, plan: 'max5' }], cost: 164.17, days: 73, ratio: 27 });
      expect(figures()[1]).toEqual(['Plan', '≈ $164', '73 days']);
      expect(tipOf(screen.getByRole('button', { name: 'About the plan cost' }))).toBe('Pro: 29 days × $0.66 ≈ $19.12\nMax: 44 days × $3.30 ≈ $145.05');
    });

    it('explains the figure behind an info icon', () => {
      renderTokens(records);
      expect(tipOf(screen.getByRole('button', { name: 'About value for the price' }))).toContain('what your plan cost for the same days');
    });

    it('keeps the API value alone when the plan cost nothing over the range', () => {
      withPlanCost({ byPlan: [], cost: 0, days: 0 });
      expect(figures().map(([label]) => label)).toEqual(['API value']);
    });

    it('takes its plan cost from the range\'s real days', () => {
      // A fixed noon: an hour ago is never the day before.
      const input = { ...inputOf([{ ...rec(0), ts: '2026-10-08T10:00:00Z' }]), now: Date.parse('2026-10-08T12:00:00Z') };
      const { view } = viewOver(input, WEEK, undefined, 'tokens');
      render(<Tokens view={view} />, { wrapper: TipProvider });
      expect(figures()[1]).toEqual(['Plan', '≈ $1', '1 day of Pro']);
    });
  });

  describe('by project', () => {
    const projects = ['one', 'two', 'three', 'four', 'five', 'six'].map((name, i) => rec(HOUR_MS + i * 60_000, { cwd: `S:\\Dev\\${name}`, output: (6 - i) * 1_000_000, sessionId: name }));

    it('lists the five largest projects, their bars split by model', () => {
      renderTokens([...projects, rec(2 * HOUR_MS, { cwd: 'S:\\Dev\\one', model: 'claude-haiku-4-5', output: 2_000_000 })]);
      expect(rankLines('By project')).toEqual([
        ['one', formatTokenCount(8_000_000)],
        ['two', formatTokenCount(5_000_000)],
        ['three', formatTokenCount(4_000_000)],
        ['four', formatTokenCount(3_000_000)],
        ['five', formatTokenCount(2_000_000)],
      ]);
      expect(rankWidths('By project')[1]).toBe(62.5);
      expect(within(card('By project')).getByRole('img', { name: `Opus ${formatTokenCount(6_000_000)}, Haiku ${formatTokenCount(2_000_000)}` }).children).toHaveLength(2);
    });

    it('links to Projects on the range picked', () => {
      const { view } = viewOver(inputOf(projects), WEEK, undefined, 'tokens');
      render(<Tokens view={{ ...view, picked: { usage: WEEK } }} />, { wrapper: TipProvider });
      expect(within(card('By project')).getByRole('link', { name: 'All projects' }).getAttribute('href')).toBe('#/projects?range=week');
    });

    it('names the path of a project in its row\'s tooltip', () => {
      renderTokens(projects);
      expect(tipOf(within(card('By project')).getByRole('link', { name: /^one/ }))).toBe('s:\\Dev\\one');
    });

    it('opens a project\'s page from its row, on the range picked and under the same filters', () => {
      const { view } = viewOver(inputOf(projects), WEEK, undefined, 'tokens');
      render(<Tokens view={{ ...view, filters: { unit: 'usd' }, picked: { usage: WEEK } }} />, { wrapper: TipProvider });
      expect(within(card('By project')).getByRole('link', { name: /^one/ }).getAttribute('href')).toMatch(/^#\/projects\/[0-9a-z]+\?range=week&unit=usd$/);
    });
  });

  describe('unit and filters', () => {
    /** This week's view under `filters`, its data as the server answers them. */
    function renderFiltered(filters: { models?: string[]; unit?: 'usd' }, onFilter = vi.fn()) {
      const input = inputOf(records);
      const { view } = viewOver(input, WEEK, undefined, 'tokens');
      const history = buildRanged(input, view.range, { models: filters.models }, { previous: previousRange(WEEK, view.ctx), view: 'tokens' });
      render(<Tokens view={{ ...view, filters, history, onFilter }} />, { wrapper: TipProvider });
      return onFilter;
    }

    it('reads every tile, chart and ranking in API $, the value for the price unchanged', () => {
      renderFiltered({ unit: 'usd' });
      // Two calls of Opus 5.5 at $20 and one of Haiku 4.5 at $5.
      expect(tileTexts().map(([, value]) => value)).toEqual(['$0.00', '$45.00', '$0.00', '$0.00', '2', '—']);
      expect(within(card('API $ per day')).getByRole('img', { name: 'API $ per day by model family' })).toBeTruthy();
      expect(rankLines('By model')).toEqual([['Opus', '$40.00', '89%'], ['Haiku', '$5.00', '11%']]);
      expect(rankLines('By project')).toEqual([['app', '$40.00'], ['other', '$5.00']]);
      expect(rankLines('By branch')).toEqual([['main app', '$40.00'], ['No branch', '$5.00']]);
      fireEvent.click(screen.getByRole('button', { name: 'Entrypoint' }));
      expect(rankLines('By entrypoint')).toEqual([['VS Code', '$40.00'], ['Terminal', '$5.00']]);
      expect(card('Value for the price').querySelector('.tile-value')!.textContent).toBe('$45');
    });

    it('counts only what a filter keeps, without the value for the price', () => {
      renderFiltered({ models: ['claude-haiku-4-5'] });
      expect(tileTexts().map(([, value]) => value)).toEqual([formatTokenCount(0), formatTokenCount(1_000_000), formatTokenCount(0), formatTokenCount(0), '1', '—']);
      expect(rankLines('By model')).toEqual([['Haiku', formatTokenCount(1_000_000), '100%']]);
      expect(rankLines('By project')).toEqual([['other', formatTokenCount(1_000_000)]]);
      expect(screen.queryByRole('heading', { name: 'Value for the price' })).toBeNull();
    });

    it('offers to clear the filters when nothing matches them, keeping the unit', () => {
      const onFilter = renderFiltered({ models: ['claude-sonnet-5-5'], unit: 'usd' });
      expect(screen.getByText('No usage matches these filters.')).toBeTruthy();
      expect(screen.queryByLabelText('Period totals')).toBeNull();
      expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
      expect(onFilter).toHaveBeenCalledWith({ unit: 'usd' });
    });
  });

  describe('by branch, entrypoint and version', () => {
    const calls = [
      ...['main', 'b', 'c', 'd', 'e', 'f'].map((gitBranch, i) => rec(HOUR_MS + i * 60_000, { entrypoint: 'cli', gitBranch, output: (6 - i) * 1_000_000, version: `2.1.${296 + i}` })),
      rec(2 * HOUR_MS, { entrypoint: 'claude-vscode', output: 500_000 }),
    ];

    it('lists the four largest branches with their project, the rest as one line and the calls on no branch last', () => {
      renderTokens(calls);
      expect(rankLines('By branch')).toEqual([
        ['main app', formatTokenCount(6_000_000)],
        ['b app', formatTokenCount(5_000_000)],
        ['c app', formatTokenCount(4_000_000)],
        ['d app', formatTokenCount(3_000_000)],
        ['2 more branches', formatTokenCount(3_000_000)],
        ['No branch', formatTokenCount(500_000)],
      ]);
      expect([...card('By branch').querySelectorAll('li.muted')].map(li => li.querySelector('.rank-name')!.textContent)).toEqual(['2 more branches', 'No branch']);
    });

    it('turns to the client used, then to the version, newest first', () => {
      renderTokens(calls);
      fireEvent.click(screen.getByRole('button', { name: 'Entrypoint' }));
      expect(rankLines('By entrypoint')).toEqual([
        ['Terminal', formatTokenCount(21_000_000)],
        ['VS Code', formatTokenCount(500_000)],
      ]);
      fireEvent.click(screen.getByRole('button', { name: 'Version' }));
      expect(rankLines('By version')).toEqual([
        ['2.1.301', formatTokenCount(1_000_000)],
        ['2.1.300', formatTokenCount(2_000_000)],
        ['2.1.299', formatTokenCount(3_000_000)],
        ['2.1.298', formatTokenCount(4_000_000)],
        ['2 older versions', formatTokenCount(11_000_000)],
        ['Unknown', formatTokenCount(500_000)],
      ]);
      // The bars are scaled to the longest line, which can be the one grouping the rest.
      expect(rankWidths('By version').at(-2)).toBe(100);
    });

    it('shows no real project or branch name with Hide names on', () => {
      const input = inputOf([rec(HOUR_MS, { cwd: 'S:\\Dev\\secret', gitBranch: 'hush' })]);
      const { view } = viewOver(input, WEEK, undefined, 'tokens');
      const { container } = render(<Tokens view={{ ...view, history: anonymizeRanged(view.history) }} />, { wrapper: TipProvider });
      expect(rankLines('By branch')).toEqual([['branch 1 Project 1', formatTokenCount(1_000_000)]]);
      expect(rankLines('By project')).toEqual([['Project 1', formatTokenCount(1_000_000)]]);
      expect(container.innerHTML).not.toContain('secret');
      expect(container.innerHTML).not.toContain('hush');
    });
  });
});

describe('usage tooltip', () => {
  afterEach(cleanup);

  const bucket: Bucket = { bucket: '2026-10-01', label: '1 Oct', total: 6, upgrade: '2.1.287', values: { haiku: 1, opus: 3, sonnet: 2 } };
  const payload = [{ payload: bucket }] as never;

  it('lists families bottom to top, then the total and the upgrade', () => {
    render(<UsageTooltip active format={formatUsd} payload={payload} />);
    expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(['Opus$3.00', 'Sonnet$2.00', 'Haiku$1.00', 'Total$6.00']);
    expect(screen.getByText('Claude Code 2.1.287')).toBeTruthy();
  });
});

describe('upgrade tick', () => {
  afterEach(cleanup);

  it('draws a short tick under the x-axis at the day, not a line across the plot', () => {
    // Recharts hands the shape the reference line's ends, from the plot's top to its bottom (the axis).
    const { container } = render(<svg><UpgradeTick x1={120} x2={120} y1={8} y2={250} /></svg>);
    const tick = container.querySelector('line')!;
    expect([tick.getAttribute('x1'), tick.getAttribute('x2')]).toEqual(['120', '120']);
    expect(Number(tick.getAttribute('y1'))).toBe(250);
    expect(Number(tick.getAttribute('y2'))).toBeGreaterThan(250);
    expect(Number(tick.getAttribute('y2'))).toBeLessThanOrEqual(257);
  });
});
