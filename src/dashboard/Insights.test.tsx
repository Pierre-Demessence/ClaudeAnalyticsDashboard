import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { ApiEvent, UsageRecord } from '@/core/types';
import type { UsageFilter } from '@/core/usageQuery';
import type { HistoryView } from '@/dashboard/history';

import { projectOf } from '@/core/breakdown';
import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { buildRanged } from '@/core/ranged';
import { branchKey, projectKey } from '@/core/usageQuery';
import { formatTokenCount } from '@/dashboard/format';
import { Insights } from '@/dashboard/Insights';
import { NEW_FEED_LIST } from '@/dashboard/insightsData';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.now();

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

const day = (ago: number) => new Date(NOW - ago * DAY_MS).toISOString().slice(0, 10);

/** How long ago noon of the day before was: calls a few hours after it share a day. */
const NOON = NOW - Date.parse(`${day(1)}T12:00:00Z`);

interface Options {
  choice?: RangeChoice;
  events?: ApiEvent[];
  filters?: UsageFilter;
  onFilter?: HistoryView['onFilter'];
  phone?: boolean;
  unit?: 'usd';
}

/** The view of Insights with `choice` picked, this week by default, under `filters` as the server answers them; `s1` has a title. */
function viewOf(records: UsageRecord[], { choice = { back: 0, kind: 'preset', preset: 'week' }, events, filters, onFilter, unit }: Options = {}): HistoryView {
  const input = { ...inputOf(records), events, titles: { s1: { title: 'Port the physics step' } } };
  const { view } = viewOver(input, choice, undefined, 'insights');
  const history = filters ? buildRanged(input, view.range, filters, { previous: view.history.previous, view: 'insights' }) : view.history;
  return { ...view, filters: { ...filters, ...unit && { unit } }, history, onFilter };
}

/** The tab with its feed's list and page held outside it, as the app holds them. */
function Tab({ phone = false, shown = true, view }: { phone?: boolean; shown?: boolean; view: HistoryView }) {
  const [list, setList] = useState(NEW_FEED_LIST);
  return shown ? <Insights list={list} onList={setList} phone={phone} view={view} /> : null;
}

const renderView = (records: UsageRecord[], options: Options = {}) => render(<Tab phone={options.phone} view={viewOf(records, options)} />, { wrapper: TipProvider });

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

const listItems = (inside: HTMLElement) => within(inside).getAllByRole('listitem').map(li => li.textContent);

describe('insights tab', () => {
  afterEach(cleanup);

  /** A 1-hour cache write, then another two hours later, once it had expired: a first call and a pause, $4 each. */
  const paused = [
    rec(NOON - 2 * HOUR_MS, { cacheWrite1h: 500_000, output: 0 }),
    rec(NOON, { cacheWrite1h: 500_000, output: 0 }),
  ];

  it.each([false, true])('opens with what to change, then the cache, the costs and what stands out (phone: %s)', (phone) => {
    renderView([rec(HOUR_MS)], { phone });
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['What to change', 'Cache hit', 'Why the cache was written', 'What it would have cost', 'First call of a conversation', 'Who spends it', 'What stays in the context', 'Far above your usual']);
  });

  it('shows one note for a period without usage', () => {
    renderView([rec(10 * DAY_MS)]);
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryAllByRole('heading')).toEqual([]);
  });

  describe('what to change', () => {
    it('says so when nothing stands out', () => {
      renderView([rec(HOUR_MS)]);
      expect(card('What to change').textContent).toContain('Nothing stands out in this period.');
    });

    it('tells what pauses cost, and links to the conversation where they cost the most', () => {
      renderView(paused);
      const tips = card('What to change');
      const [row] = within(tips).getAllByRole('listitem');
      expect(row!.textContent).toContain('1 pause outlived the cache');
      expect(row!.textContent).toContain('Compact before a long break');
      expect(row!.querySelector('.insight-tip-amount')!.textContent).toMatch(/^\$3\.\d\d$/);
      const link = within(tips).getByRole('link');
      expect(link.textContent).toBe('Most in Port the physics step');
      expect(link.getAttribute('href')).toMatch(/^#\/conversations\/s1/);
    });

    it('links a project reading less from the cache than usual to its page', () => {
      const web = Array.from({ length: 100 }, (_, i) => rec(NOON - i * 60_000, { cacheRead: 80_000, cacheWrite5m: 20_000, cwd: 'S:\\Dev\\web', output: 0, sessionId: 's2' }));
      renderView([...web, rec(HOUR_MS, { cacheRead: 9_900_000, input: 100_000 })]);
      const tips = card('What to change');
      expect(tips.textContent).toContain('web reads 80% from cache, your usual is 90%');
      expect(within(tips).getByRole('link', { name: 'Open project' }).getAttribute('href')).toMatch(/^#\/projects\//);
    });

    it('gives a tip with no place to look no link', () => {
      renderView([rec(HOUR_MS, { input: 1_000_000, output: 600, promptId: 'p' })]);
      const tips = card('What to change');
      const [row] = within(tips).getAllByRole('listitem');
      expect(row!.textContent).toContain('1 small prompt on Opus or Fable');
      expect(row!.classList.contains('opens')).toBe(false);
      expect(within(tips).queryByRole('link')).toBeNull();
    });
  });

  describe('the cache', () => {
    // 99% of the input from the cache one day and 89% the day before, 94% over all calls.
    const read = [rec(DAY_MS, { cacheRead: 990_000, input: 10_000 }), rec(2 * DAY_MS, { cacheRead: 890_000, input: 110_000 })];

    it('draws the share read from the cache per day against the usual one, and names the days well under it', () => {
      renderView(read);
      const cache = card('Cache hit');
      expect(cache.querySelector('.insight-stat strong')!.textContent).toBe('94%');
      const plot = within(cache).getByRole('group', { name: 'Share of input read from the cache per day' });
      expect(plot.querySelectorAll('polyline')).toHaveLength(1);
      expect(plot.querySelector('polyline')!.getAttribute('points')!.split(' ')).toHaveLength(2);
      expect(plot.querySelectorAll('.hit-usual')).toHaveLength(1);
      expect([...plot.querySelectorAll('.hit-value')].map(value => value.textContent)).toEqual(['89%']);
      const tips = [...plot.querySelectorAll('.insight-column')].map(tipOf);
      expect(tips.filter(text => text.endsWith('No usage'))).toHaveLength(tips.length - 2);
      expect(tips.filter(text => text.endsWith('89% of input from cache, your usual 94%'))).toHaveLength(1);
    });

    it('breaks the line on a day without input, and dots a day left alone', () => {
      // Yesterday and the day before, then nothing until four days ago.
      renderView([0, 1, 3].map(back => rec(NOON + back * DAY_MS, { cacheRead: 990_000, input: 10_000 })), { choice: { from: day(6), kind: 'custom', to: day(0) } });
      const plot = screen.getByRole('group', { name: 'Share of input read from the cache per day' });
      expect([...plot.querySelectorAll('polyline')].map(line => line.getAttribute('points')!.split(' ').length)).toEqual([2]);
      expect(plot.querySelectorAll('.hit-dot')).toHaveLength(1);
      expect(plot.querySelectorAll('.hit-flag')).toHaveLength(0);
    });

    it('splits the cache writes by cause, and into what was new and what was written again', () => {
      renderView(paused);
      const causes = card('Why the cache was written');
      expect(causes.textContent).toContain('100% of the cost');
      expect(listItems(causes.querySelector<HTMLElement>('.insight-bars')!)).toEqual([
        'New content0 calls$0.00',
        'First call1 call$4.00',
        'After a compaction0 calls$0.00',
        'After a pause1 call$4.00',
        'Model switch0 calls$0.00',
        'Unexplained0 calls$0.00',
      ]);
      expect(within(causes).getByText('New to the cache', { selector: '.tile-label' }).nextElementSibling!.textContent).toBe('$4.00');
      expect(within(causes).getByText('Written again', { selector: '.tile-label' }).nextElementSibling!.textContent).toBe('$4.00');
      const columns = within(causes).getByRole('group', { name: 'Cost of the cache writes per day' });
      const tips = [...columns.querySelectorAll('.insight-column')].map(tipOf);
      expect(tips.filter(text => text.endsWith('$4.00 new to the cache\n$4.00 written again'))).toHaveLength(1);
      expect(tips.filter(text => text.endsWith('No cache writes'))).toHaveLength(tips.length - 1);
    });

    it('draws a bucket per week over a range too long for days', () => {
      renderView(paused, { choice: { from: day(90), kind: 'custom', to: day(0) } });
      expect(screen.getByRole('group', { name: 'Share of input read from the cache per week' })).toBeTruthy();
      const columns = screen.getByRole('group', { name: 'Cost of the cache writes per week' });
      const tips = [...columns.querySelectorAll('.insight-column')].map(tipOf);
      expect(tips.filter(text => text.endsWith('$4.00 new to the cache\n$4.00 written again'))).toHaveLength(1);
      expect(screen.getByRole('heading', { name: 'Cache writes per week' })).toBeTruthy();
    });

    it('gives the phone a card for each, without the columns: a cause\'s row tells its calls', () => {
      renderView(paused, { phone: true });
      expect(screen.queryByRole('group', { name: /^Cost of the cache writes/ })).toBeNull();
      expect(card('Cache hit').textContent).toContain('your usual');
      const causes = card('Why the cache was written');
      expect(causes.querySelector('.tile')).toBeNull();
      const rows = [...causes.querySelectorAll('.insight-bars li')];
      expect(rows.map(row => row.textContent)).toContain('After a pause$4.00');
      expect(tipOf(rows[3]!)).toBe('After a pause\n1 call');
    });
  });

  it('shows what the same tokens would have cost without a cache and on Opus', () => {
    renderView([rec(HOUR_MS, { cacheRead: 1_000_000, model: 'claude-sonnet-5-6', output: 0 })]);
    const savings = card('What it would have cost');
    expect(listItems(savings)).toEqual(['All on Opus, no cache$4.00', 'Your models, no cache$2.00', 'Your models, with cache$0.10']);
    expect(within(savings).getByText('Saved by the cache').nextElementSibling!.textContent).toBe('$1.90');
    expect(within(savings).getByText('By cheaper models').nextElementSibling!.textContent).toBe('$2.00');
  });

  it('claims no saving where the cache or the models came out dearer', () => {
    // A cache write never read, on a model priced above today's Opus.
    renderView([rec(HOUR_MS, { cacheWrite1h: 500_000, model: 'claude-opus-4-6', output: 0 })]);
    const savings = card('What it would have cost');
    expect(listItems(savings)).toEqual(['All on Opus, no cache$2.00', 'Your models, no cache$2.50', 'Your models, with cache$5.00']);
    expect(within(savings).getByText('The cache adds').nextElementSibling!.textContent).toBe('$2.50');
    expect(within(savings).getByText('Pricier models add').nextElementSibling!.textContent).toBe('$0.50');
    expect(within(savings).queryByText(/^(Saved|By cheaper)/)).toBeNull();
  });

  describe('the first call of a conversation', () => {
    /** Two conversations of this week, two days apart, one of the week before and one long before: 40k, 20k, 20k and 1k tokens. */
    const started = [
      rec(NOON, { input: 40_000, output: 0 }),
      rec(NOON + 2 * DAY_MS, { input: 20_000, output: 0, sessionId: 's2' }),
      rec(NOON + 8 * DAY_MS, { input: 20_000, output: 0, sessionId: 's3' }),
      rec(NOON + 20 * DAY_MS, { input: 1000, output: 0, sessionId: 's4' }),
    ];
    const baseline = () => card('First call of a conversation');
    const about = () => within(baseline()).getByRole('button', { name: 'About the first call' });

    it('gives the median first prompt, its change and its value per day', () => {
      renderView(started);
      expect(baseline().querySelector('.insight-stat strong')!.textContent).toBe(formatTokenCount(30_000));
      expect(baseline().querySelector('.insight-change')!.textContent).toBe('Up 50% on the week before');
      const plot = within(baseline()).getByRole('group', { name: 'First call of a conversation per day' });
      const tips = [...plot.querySelectorAll('.insight-column')].map(tipOf);
      expect(tips.filter(text => text.endsWith('No conversation started'))).toHaveLength(tips.length - 2);
      expect(tips.filter(text => text.endsWith(`${formatTokenCount(40_000)} tokens`))).toHaveLength(1);
      expect(tipOf(about())).toBe('The size of the first prompt, median over the conversations started that day.');
    });

    it('follows the unit', () => {
      renderView(started, { unit: 'usd' });
      expect(baseline().querySelector('.insight-stat strong')!.textContent).toMatch(/^\$0\.\d\d$/);
      expect(tipOf(about())).toContain('The cost of the first prompt');
    });

    it('gives no change for a period that reaches back before the first call', () => {
      renderView(started.slice(0, 2));
      expect(baseline().querySelector('.insight-change')).toBeNull();
    });

    it('says so when no conversation started', () => {
      renderView([rec(HOUR_MS, { sidechain: true })]);
      expect(baseline().textContent).toContain('No conversation started in this period.');
      expect(baseline().querySelector('.insight-stat')).toBeNull();
    });
  });

  describe('what stays in the context', () => {
    const records = [
      rec(2 * HOUR_MS, { context: { Read: { chars: 4_800_000, images: 0, results: 4 } } }),
      rec(HOUR_MS, { context: { mcp__plugin_playwright_playwright__browser_take_screenshot: { chars: 0, images: 625, results: 625 } } }),
    ];
    const context = () => card('What stays in the context');
    const rows = () => within(context()).getAllByRole('row').slice(1);
    const cells = () => rows().map(row => [...row.children].filter(cell => !cell.classList.contains('carried-bar')).map(cell => cell.textContent));

    it('lists what each tool added and what was read again, the screenshots in its readout', () => {
      renderView(records);
      // Only the first result is read again, by the call after it.
      expect(cells()).toEqual([
        ['Read', formatTokenCount(2_000_000), formatTokenCount(2_000_000)],
        ['MCP playwright', formatTokenCount(1_000_000), formatTokenCount(0)],
      ]);
      expect(tipOf(rows()[1]!)).toBe('MCP playwright\n625 screenshots');
      expect(tipOf(within(context()).getByRole('button', { name: 'About what stays in the context' }))).toContain('An estimate');
    });

    it('reads again in dollars in that unit', () => {
      renderView(records, { unit: 'usd' });
      expect(cells()[0]![2]).toMatch(/^\$\d/);
    });

    it('sums the tools past the ninth', () => {
      renderView([rec(HOUR_MS, { context: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`Tool${i}`, { chars: 4000, images: 0, results: 1 }])) })]);
      expect(rows()).toHaveLength(10);
      expect(rows().at(-1)!.textContent).toContain('2 more tools');
      expect(rows().at(-1)!.classList.contains('muted')).toBe(true);
    });

    it('says so when no tool result was sized in the period', () => {
      renderView([rec(HOUR_MS)]);
      expect(context().textContent).toContain('No tool results in this period.');
    });
  });

  describe('who spends it', () => {
    const records = [
      rec(HOUR_MS, { effort: 'high' }),
      rec(2 * HOUR_MS, { agentType: 'Explore', sidechain: true }),
      rec(3 * HOUR_MS, { effort: 'xhigh', output: 250_000 }),
    ];
    const spend = () => card('Who spends it');
    const split = () => within(spend()).getByRole('img');
    const lists = () => within(spend()).queryAllByRole('list').map(list => within(list).getAllByRole('listitem').map(li => li.textContent));

    it('splits the usage between the main agent and the subagents, by effort level and by type', () => {
      renderView(records);
      expect([...split().children].map(part => part.textContent)).toEqual([`Main agent 56% · ${formatTokenCount(1_250_000)}`, `Subagents 44% · ${formatTokenCount(1_000_000)}`]);
      expect(within(spend()).getAllByRole('heading', { level: 3 }).map(h => h.textContent)).toEqual(['Main agent, by effort level', 'Subagents, by type']);
      expect(lists()).toEqual([
        [`High${formatTokenCount(1_000_000)}`, `Extra high${formatTokenCount(250_000)}`],
        [`Explore${formatTokenCount(1_000_000)}`],
      ]);
    });

    it('follows the unit, and names the main agent in one word on a phone', () => {
      renderView(records, { phone: true, unit: 'usd' });
      expect(split().getAttribute('aria-label')).toBe('Main 56% · $25.00, Subagents 44% · $20.00');
      expect(lists()[0]).toEqual(['High$20.00', 'Extra high$5.00']);
    });

    it('names a subagent type in full once its row cuts it off', () => {
      renderView([rec(HOUR_MS, { agentType: 'feature-dev:code-reviewer', sidechain: true })]);
      const label = within(spend()).getByText('feature-dev:code-reviewer', { selector: '.insight-bar-label' });
      fireEvent.pointerEnter(label, { pointerType: 'mouse' });
      expect(screen.queryByRole('tooltip')).toBeNull();
      Object.defineProperties(label, { clientWidth: { value: 80 }, scrollWidth: { value: 120 } });
      fireEvent.pointerEnter(label, { pointerType: 'mouse' });
      expect(screen.getByRole('tooltip').textContent).toBe('feature-dev:code-reviewer');
    });

    it('sizes the parts of the split bar by their share, so a period under $1 still fills it', () => {
      renderView([rec(HOUR_MS, { output: 3000 }), rec(2 * HOUR_MS, { agentType: 'Explore', output: 1000, sidechain: true })], { unit: 'usd' });
      const growths = [...split().children].map(part => Number((part as HTMLElement).style.flexGrow));
      expect(growths).toHaveLength(2);
      expect(growths[0]).toBeCloseTo(75);
      expect(growths[1]).toBeCloseTo(25);
    });

    it('leaves a share that rounds to 0% out of the split bar', () => {
      renderView([rec(HOUR_MS), rec(2 * HOUR_MS, { agentType: 'Explore', output: 1000, sidechain: true })]);
      expect([...split().children].map(part => part.textContent)).toEqual([`Main agent 100% · ${formatTokenCount(1_000_000)}`]);
    });

    it('draws one part and no list without subagents or an effort level', () => {
      renderView([rec(HOUR_MS)]);
      expect(split().children).toHaveLength(1);
      expect(within(spend()).queryAllByRole('heading', { level: 3 })).toEqual([]);
      expect(lists()).toEqual([]);
    });
  });

  describe('far above your usual', () => {
    /** Thirty cheap conversations, then `dear` conversations of one $20 call each, a minute apart. */
    const feedOf = (dear: number) => [
      ...Array.from({ length: 30 }, (_, i) => rec(NOON + i * 60_000, { output: 1000, sessionId: `cheap${i}` })),
      ...Array.from({ length: dear }, (_, i) => rec(HOUR_MS + i * 60_000, { sessionId: i === 0 ? 's1' : `dear${i}` })),
    ];
    const feed = () => card('Far above your usual');
    const toggle = () => within(feed()).getByRole('group', { name: 'What to list' });
    const pick = (name: string) => fireEvent.click(within(toggle()).getByRole('button', { name }));
    const rows = () => within(feed()).getAllByRole('row').slice(1);

    it('lists the conversations, then the calls with why, each row opening its conversation', () => {
      renderView(feedOf(2));
      expect(within(toggle()).getAllByRole('button').map(button => button.textContent)).toEqual(['2 conversations', '2 calls']);
      expect(rows()).toHaveLength(2);
      expect(rows()[0]!.textContent).toMatch(/× your median\$20\.00$/);
      expect(within(feed()).getByRole('link', { name: /Port the physics step/ }).getAttribute('href')).toMatch(/^#\/conversations\/s1/);
      pick('2 calls');
      expect(rows()[0]!.textContent).toContain('Long reply');
      expect(within(feed()).getAllByRole('link')).toHaveLength(2);
    });

    it('pages ten at a time', () => {
      renderView(feedOf(12));
      expect(rows()).toHaveLength(10);
      expect(feed().querySelector('.card-foot')!.textContent).toBe('1–10 of 12');
      fireEvent.click(within(feed()).getByRole('button', { name: 'Next page' }));
      expect(rows()).toHaveLength(2);
    });

    it('keeps the list picked and its page once the tab is left and opened again', () => {
      const view = viewOf(feedOf(12));
      const { rerender } = render(<Tab view={view} />, { wrapper: TipProvider });
      pick('12 calls');
      fireEvent.click(within(feed()).getByRole('button', { name: 'Next page' }));
      rerender(<Tab shown={false} view={view} />);
      rerender(<Tab view={view} />);
      expect(within(toggle()).getByRole('button', { name: '12 calls' }).getAttribute('aria-pressed')).toBe('true');
      expect(feed().querySelector('.card-foot')!.textContent).toBe('11–12 of 12');
    });

    it.each([false, true])('opens on the calls when no conversation is that far above, and gives a call of none no link (phone: %s)', (phone) => {
      renderView([rec(HOUR_MS, { sessionId: undefined })], { phone });
      expect(within(toggle()).getByRole('button', { name: '1 call' }).getAttribute('aria-pressed')).toBe('true');
      if (phone)
        expect(within(feed()).getByRole('listitem').querySelector('.list-value')!.textContent).toBe('$20.00');
      else
        expect(rows()[0]!.classList.contains('plain')).toBe(true);
      expect(within(feed()).queryByRole('link')).toBeNull();
    });

    it('gives a phone a row per item, a call\'s reason on its own line', () => {
      renderView(feedOf(1), { phone: true });
      expect(within(feed()).queryByRole('table')).toBeNull();
      const row = () => within(feed()).getByRole('listitem');
      expect(row().querySelector('.list-title')!.textContent).toBe('Port the physics step');
      // The date and the reason hold no space the line could break at.
      expect(row().querySelector('.list-sub')!.textContent).toMatch(/^app\u00A0· \d+\u00A0\w+\u00A0· [\d,]+×\u00A0your\u00A0median$/);
      pick('1 call');
      expect([...row().querySelectorAll('.list-sub')].at(-1)!.textContent).toBe('Long reply');
    });

    it('keeps a picked list a new range leaves empty, and says that list is', () => {
      const { rerender } = render(<Tab view={viewOf(feedOf(2))} />, { wrapper: TipProvider });
      pick('2 conversations');
      rerender(<Tab view={viewOf([rec(HOUR_MS, { sessionId: undefined })])} />);
      expect(feed().textContent).toContain('No conversations far above your usual in this period.');
      expect(feed().textContent).not.toContain('Nothing far above');
      pick('1 call');
      expect(rows()).toHaveLength(1);
    });

    it('says so when nothing is, without a switch', () => {
      renderView([rec(HOUR_MS, { output: 1000 })]);
      expect(feed().textContent).toContain('Nothing far above your usual in this period.');
      expect(within(feed()).queryByRole('group')).toBeNull();
    });
  });

  describe('the overload line', () => {
    const overload = (ago: number): ApiEvent => ({ key: `o${ago}`, kind: 'overload', sessionId: 's1', ts: new Date(NOW - ago).toISOString() });

    it('is absent without an overload', () => {
      renderView([rec(HOUR_MS)]);
      expect(screen.queryByText(/overloaded/)).toBeNull();
    });

    it('tells one, or how many and the last', () => {
      renderView([rec(HOUR_MS)], { events: [overload(HOUR_MS)] });
      expect(screen.getByText(/^Claude was overloaded once, on .+ at \d\d:\d\d\.$/)).toBeTruthy();
      cleanup();
      renderView([rec(HOUR_MS)], { events: [overload(2 * HOUR_MS), overload(HOUR_MS)] });
      expect(screen.getByText(/^Claude was overloaded 2 times, last on .+ at \d\d:\d\d\.$/)).toBeTruthy();
    });
  });

  describe('under the filters', () => {
    const appPath = projectOf('S:\\Dev\\app', 'p').path;
    const webPath = projectOf('S:\\Dev\\web', 'p').path;
    const web = { cwd: 'S:\\Dev\\web', gitBranch: 'feat', model: 'claude-sonnet-5-6', sessionId: 's2' };
    /**
     * Opus in app, paused past its cache, with a large result and a subagent; Sonnet in web, two calls that read what
     * they were given.
     */
    const records = [
      rec(NOON, { cacheWrite1h: 500_000, context: { Read: { chars: 4_800_000, images: 0, results: 4 } }, gitBranch: 'main', output: 0 }),
      rec(NOON - 2 * HOUR_MS, { cacheWrite1h: 500_000, gitBranch: 'main', output: 0 }),
      rec(NOON - 3 * HOUR_MS, { agentType: 'Explore', gitBranch: 'main', sidechain: true }),
      rec(NOON - HOUR_MS, { ...web, cacheRead: 900_000, context: { Bash: { chars: 400_000, images: 0, results: 1 } }, effort: 'high', input: 100_000, output: 2_000_000 }),
      rec(NOON - 90 * 60_000, { ...web, cacheRead: 1_000_000, output: 0 }),
    ];
    const sonnet: UsageFilter = { models: ['claude-sonnet-5-6'] };

    describe.each([['tokens', undefined], ['API $', 'usd']] as const)('in %s', (_, unit) => {
      const amount = (tokens: number, usd: string) => (unit ? usd : formatTokenCount(tokens));
      const filtered = () => renderView(records, { filters: sonnet, unit });

      it('keeps the tips to them, in dollars', () => {
        renderView(records, { unit });
        expect(card('What to change').textContent).toContain('1 pause outlived the cache');
        expect(card('What to change').querySelector('.insight-tip-amount')!.textContent).toMatch(/^\$/);
        cleanup();
        filtered();
        expect(card('What to change').textContent).toContain('Nothing stands out in this period.');
      });

      it('keeps the cache hit and the cache writes to them', () => {
        filtered();
        // The desktop's one card holds both figures.
        expect([...card('Cache hit').querySelectorAll('.insight-stat strong')].map(figure => figure.textContent)).toEqual(['95%', '$0.00']);
      });

      it('keeps the savings to them, in dollars', () => {
        filtered();
        expect(listItems(card('What it would have cost')).at(-1)).toBe('Your models, with cache$20.39');
      });

      it('keeps the first call to them', () => {
        filtered();
        expect(card('First call of a conversation').querySelector('.insight-stat strong')!.textContent).toBe(amount(1_000_000, '$0.29'));
      });

      it('keeps who spends it to them', () => {
        filtered();
        expect([...within(card('Who spends it')).getByRole('img').children].map(part => part.textContent)).toEqual([`Main agent 100% · ${amount(4_000_000, '$20.39')}`]);
        expect(listItems(card('Who spends it'))).toEqual([`High${amount(3_000_000, '$20.29')}`]);
      });

      it('keeps what stays in the context to them', () => {
        filtered();
        const rows = within(card('What stays in the context')).getAllByRole('row').slice(1);
        expect(rows.map(row => row.querySelector('th')!.textContent)).toEqual(['Bash']);
        expect(rows[0]!.lastElementChild!.textContent!.startsWith('$')).toBe(unit === 'usd');
      });

      it('keeps what is far above your usual to them, in dollars', () => {
        filtered();
        expect(within(card('Far above your usual')).getByRole('button', { name: '1 call' })).toBeTruthy();
        expect(within(card('Far above your usual')).getAllByRole('row').slice(1).map(row => row.querySelector('.list-unit')!.textContent)).toEqual(['$20.29']);
      });

      it('offers to clear them when nothing matches', () => {
        const onFilter = vi.fn();
        renderView(records, { filters: { models: ['claude-haiku-4-5'] }, onFilter, unit });
        expect(screen.getByText('No usage matches these filters.')).toBeTruthy();
        expect(screen.queryAllByRole('heading')).toEqual([]);
        fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
        expect(onFilter).toHaveBeenCalledWith({ unit });
      });
    });

    it.each([
      ['Project', { projects: [projectKey(webPath)] }, 'Claude was overloaded once, on'],
      ['Model', sonnet, undefined],
      ['Branch', { branches: [branchKey(appPath, 'main')] }, undefined],
    ])('tells the overloads a %s filter can place', (_, filters, told) => {
      const overload = (ago: number, sessionId: string): ApiEvent => ({ key: `${sessionId}-${ago}`, kind: 'overload', sessionId, ts: new Date(NOW - ago).toISOString() });
      renderView(records, { events: [overload(3 * HOUR_MS, 's1'), overload(2 * HOUR_MS, 's1'), overload(HOUR_MS, 's2')], filters });
      // The filter leaves usage: the line's absence is not the empty card's.
      expect(screen.getByRole('heading', { name: 'What to change' })).toBeTruthy();
      if (told)
        expect(screen.getByText(/overloaded/).textContent!.startsWith(told)).toBe(true);
      else
        expect(screen.queryByText(/overloaded/)).toBeNull();
    });
  });
});
