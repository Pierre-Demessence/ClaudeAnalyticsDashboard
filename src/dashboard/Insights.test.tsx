import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { formatTokens } from '@/dashboard/format';
import { Insights } from '@/dashboard/Insights';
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

/** The view of Insights with `choice` picked, this week by default; `s1` has a title. */
const viewOf = (records: UsageRecord[], choice: RangeChoice = { back: 0, kind: 'preset', preset: 'week' }) => viewOver({ ...inputOf(records), titles: { s1: { title: 'Port the physics step' } } }, choice, undefined, 'insights').view;

const renderView = (records: UsageRecord[], { choice, phone = false }: { choice?: RangeChoice; phone?: boolean } = {}) => render(<Insights phone={phone} view={viewOf(records, choice)} />, { wrapper: TipProvider });

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

const listItems = (inside: HTMLElement) => within(inside).getAllByRole('listitem').map(li => li.textContent);

describe('insights tab', () => {
  afterEach(cleanup);

  /** A 1-hour cache write, then another two hours later, once it had expired: a first call and a pause, $4 each. */
  const paused = [
    rec(NOON - 2 * HOUR_MS, { cacheWrite1h: 500_000, output: 0 }),
    rec(NOON, { cacheWrite1h: 500_000, output: 0 }),
  ];

  it.each([false, true])('opens with what to change, the cache and the savings (phone: %s)', (phone) => {
    renderView([rec(HOUR_MS)], { phone });
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['What to change', 'Cache hit', 'Why the cache was written', 'What it would have cost', 'Where context grows', 'Cost per message', 'Who spends it']);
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
      const web = Array.from({ length: 100 }, (_, i) => rec(NOON - i * 60_000, { cacheRead: 80_000, cwd: 'S:\\Dev\\web', input: 20_000, output: 0, sessionId: 's2' }));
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

  it('shows the context each tool added, with its screenshots', () => {
    renderView([
      rec(HOUR_MS, { context: { Read: { chars: 4_800_000, images: 0, results: 4 } } }),
      rec(2 * HOUR_MS, { context: { mcp__plugin_playwright_playwright__browser_take_screenshot: { chars: 0, images: 625, results: 625 } } }),
    ]);
    const context = card('Where context grows');
    expect(context.textContent).toContain(`${formatTokens(3_000_000)} input tokens, 625 screenshots`);
    expect(within(context).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual([
      `Read–${formatTokens(2_000_000)}67%`,
      `MCP playwright625${formatTokens(1_000_000)}33%`,
    ]);
  });

  it('leaves out the screenshots column when no tool sent a screenshot', () => {
    renderView([rec(HOUR_MS, { context: { Read: { chars: 4_800_000, images: 0, results: 4 } } })]);
    const context = card('Where context grows');
    expect(within(context).queryByRole('columnheader', { name: 'Screenshots' })).toBeNull();
    expect(within(context).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual([`Read${formatTokens(2_000_000)}100%`]);
  });

  it('says so when no tool result was sized in the period', () => {
    renderView([rec(HOUR_MS)]);
    expect(card('Where context grows').textContent).toContain('No tool results in this period.');
  });

  it('lists the outliers with their cause, and the total count', () => {
    // Two hours apart: each one's 1-hour cache had expired.
    const outliers = [1, 2, 3, 4, 5, 6].map(n => rec(n * 2 * HOUR_MS, { cacheWrite1h: 500_000, output: 0 }));
    renderView(outliers);
    const costs = card('Cost per message');
    expect(costs.textContent).toContain('Over $1 · the 5 costliest of 6');
    expect(within(costs).getAllByRole('row')).toHaveLength(6);
    expect(within(costs).getAllByText(new RegExp(`^1h cache write, ${formatTokens(500_000)} tokens`))).toHaveLength(5);
    // The 5 newest tie on cost and stay in order: each has an older message 2 hours before it.
    expect(within(costs).getAllByText(/after a 2 h 0 min pause$/)).toHaveLength(5);
  });

  it('draws the cost bins over $1 apart and counts the messages', () => {
    renderView([rec(HOUR_MS, { cacheWrite1h: 500_000, output: 0 }), rec(2 * HOUR_MS, { output: 0 })]);
    const costs = card('Cost per message');
    expect(costs.textContent).toContain('2 messages, bar heights on a log scale');
    expect(costs.querySelectorAll('.cost-bin-bar.over')).toHaveLength(3);
    expect(costs.querySelectorAll('.cost-bin-bar')).toHaveLength(8);
  });

  describe('who spends it', () => {
    const records = [
      rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode', gitBranch: 'main', thinking: 250_000 }),
      rec(2 * HOUR_MS, { agentType: 'Explore', entrypoint: 'claude-vscode', gitBranch: 'main', sidechain: true }),
      rec(3 * HOUR_MS, { cwd: 'S:\\Dev\\other', effort: 'xhigh', entrypoint: 'cli', model: 'claude-haiku-4-5', sessionId: 's2' }),
      rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
    ];
    const spendCard = () => card('Who spends it');

    it('splits agents, effort and surfaces with labels', () => {
      renderView(records);
      const spend = spendCard();
      expect(spend.textContent).toContain('Subagents 44%');
      expect(listItems(spend)).toEqual(['Explore100%']);
      expect(within(spend).getByRole('heading', { name: 'By surface' })).toBeTruthy();
      expect(within(spend).getByRole('img', { name: 'VS Code 89% · $40, Terminal 11% · $5' }).children).toHaveLength(2);
      expect(screen.queryByRole('heading', { name: 'By effort level' })).toBeNull();
      expect(within(spend).getByRole('heading', { name: 'Main agent, by effort level' })).toBeTruthy();
      expect(within(spend).getByRole('img', { name: 'High 80%, Extra high 20%' }).textContent).toBe('High 80%Extra high 20%');
    });

    it('shows a single effort level and a single surface as one whole part each', () => {
      renderView([rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode' }), rec(2 * HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode' })]);
      const spend = spendCard();
      expect(within(spend).getByRole('heading', { name: 'Main agent, by effort level' })).toBeTruthy();
      expect(within(spend).getByRole('img', { name: 'High 100%' }).children).toHaveLength(1);
      expect(within(spend).getByRole('heading', { name: 'By surface' })).toBeTruthy();
      expect(within(spend).getByRole('img', { name: 'VS Code 100% · $40' }).children).toHaveLength(1);
    });

    it('leaves out a part that rounds to 0%: no subagents, a surface barely used', () => {
      const many = Array.from({ length: 300 }, (_, i) => rec(HOUR_MS + i * 60_000, { entrypoint: 'claude-vscode' }));
      renderView([...many, rec(HOUR_MS / 2, { entrypoint: 'cli', output: 1000 })]);
      expect(within(spendCard()).getAllByRole('img').map(img => [img.getAttribute('aria-label'), img.children.length])).toEqual([['Main agent 100% · $6000', 1], ['VS Code 100% · $6000', 1]]);
    });

    it('leaves out the effort bar and its heading when no effort level was recorded', () => {
      renderView([rec(HOUR_MS), rec(2 * HOUR_MS, { entrypoint: 'cli' })]);
      const spend = spendCard();
      expect(within(spend).queryByRole('heading', { name: 'Main agent, by effort level' })).toBeNull();
      expect(within(spend).getAllByRole('img').map(img => img.getAttribute('aria-label'))).toEqual(['Main agent 100% · $40', 'Terminal 50% · $20, Unknown 50% · $20']);
    });

    it('hides a level that rounds to 0% and gives the others the shade of their level', () => {
      renderView([
        rec(HOUR_MS, { effort: 'low', output: 100 }),
        rec(2 * HOUR_MS, { effort: 'medium', output: 300_000 }),
        rec(3 * HOUR_MS, { effort: 'high', output: 600_000 }),
        rec(4 * HOUR_MS, { effort: 'max', output: 100_000 }),
      ]);
      const bar = within(spendCard()).getByRole('img', { name: 'Medium 30%, High 60%, Max 10%' });
      expect([...bar.children].map(part => part.textContent)).toEqual(['Medium 30%', 'High 60%', 'Max 10%']);
      expect([...bar.children].map(part => part.className)).toEqual(['spend-part spend-level-2', 'spend-part spend-level-3', 'spend-part spend-level-5']);
    });

    it('keeps a level at 0.5% of the effort cost, shown as 1%, and hides one just under', () => {
      const effortBar = (lowTokens: number) => {
        renderView([rec(HOUR_MS, { effort: 'low', output: lowTokens }), rec(2 * HOUR_MS, { effort: 'high', output: 200_000 - lowTokens })]);
        const bar = within(spendCard()).getByRole('img', { name: /^(Low|High)/ });
        const text = [...bar.children].map(part => part.textContent);
        cleanup();
        return text;
      };
      expect(effortBar(1000)).toEqual(['Low 1%', 'High 100%']);
      expect(effortBar(999)).toEqual(['High 100%']);
    });

    it('draws no effort bar and no heading when every level rounds to 0%', () => {
      renderView([rec(HOUR_MS, { effort: 'high', output: 0 }), rec(2 * HOUR_MS, { entrypoint: 'cli' })]);
      const spend = spendCard();
      expect(within(spend).queryByRole('heading', { name: 'Main agent, by effort level' })).toBeNull();
      expect(within(spend).getAllByRole('img').map(img => img.getAttribute('aria-label'))).toEqual(['Main agent 100% · $20', 'Terminal 100% · $20']);
    });

    it('sizes the parts of the split bars by their share, so a period under $1 still fills them', () => {
      // 1,000 output tokens each: well under $1 in all.
      renderView([
        rec(HOUR_MS, { effort: 'high', output: 1000 }),
        rec(2 * HOUR_MS, { effort: 'xhigh', output: 3000 }),
        rec(3 * HOUR_MS, { agentType: 'Explore', output: 1000, sidechain: true }),
      ]);
      const growths = (bar: Element) => [...bar.children].map(part => Number((part as HTMLElement).style.flexGrow));
      const [agents, effort] = within(spendCard()).getAllByRole('img');
      expect(growths(agents!).reduce((sum, n) => sum + n, 0)).toBeCloseTo(100);
      expect(growths(effort!)).toHaveLength(2);
      expect(growths(effort!)[0]).toBeCloseTo(25);
      expect(growths(effort!)[1]).toBeCloseTo(75);
    });

    it('names the whole label of a share row in its tooltip', () => {
      renderView(records);
      expect(tipOf(within(spendCard()).getAllByRole('listitem')[0]!)).toMatch(/^Explore: \$/);
    });
  });
});
