import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { buildSummary } from '@/core/summary';
import { formatTokens } from '@/dashboard/format';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';
import { Tokens } from '@/dashboard/Tokens';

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
    titles: { s1: { title: 'Build the tab' } },
  };
}

const summary = (records: UsageRecord[]): Summary => ({ ...buildSummary(inputOf(records)), status: {} });

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

describe('tokens tab', () => {
  afterEach(cleanup);

  const records = [
    rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode', gitBranch: 'main', thinking: 250_000 }),
    rec(2 * HOUR_MS, { agentType: 'Explore', entrypoint: 'claude-vscode', gitBranch: 'main', sidechain: true }),
    rec(3 * HOUR_MS, { cwd: 'S:\\Dev\\other', effort: 'xhigh', entrypoint: 'cli', model: 'claude-haiku-4-5', sessionId: 's2' }),
    rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
  ];

  it('groups its cards under Output, Context and cache, Cost and Models', () => {
    render(<Tokens summary={summary(records)} />, { wrapper: TipProvider });
    const groups = screen.getAllByRole('region').map(group => [group.querySelector('.group-title')!.textContent, [...group.querySelectorAll('h2:not(.group-title)')].map(h => h.textContent)]);
    expect(groups).toEqual([
      ['Output', ['Where output goes', 'By effort level']],
      ['Context and cache', ['Where context grows', 'Cache efficiency']],
      ['Cost', ['Cost per message', 'Who spends it']],
      ['Models', ['Model ratios']],
    ]);
  });

  it('splits agents, effort and surfaces with labels', () => {
    render(<Tokens summary={summary(records)} />, { wrapper: TipProvider });
    const spend = card('Who spends it');
    expect(spend.textContent).toContain('Subagents 44%');
    expect(within(spend).getAllByRole('listitem').map(li => li.textContent)).toEqual(['Explore100%', 'VS Code89%', 'Terminal11%']);
    const effort = card('By effort level');
    expect(effort.textContent).toContain('High');
    expect(effort.textContent).toContain('Extra high');
    expect(card('Where output goes').textContent).toContain('8% thinking');
  });

  it('leaves out the effort card and the surface list when they have a single row', () => {
    render(<Tokens summary={summary([rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode' }), rec(2 * HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode' })])} />, { wrapper: TipProvider });
    expect(screen.queryByRole('heading', { name: 'By effort level' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'By surface' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Where output goes' })).toBeTruthy();
  });

  it('names the whole label of a share row in its tooltip', () => {
    render(<Tokens summary={summary(records)} />, { wrapper: TipProvider });
    const row = within(card('Who spends it')).getAllByRole('listitem')[0]!;
    expect(tipOf(row)).toMatch(/^Explore: \$/);
  });

  describe('output card', () => {
    const outputRecords = [
      rec(HOUR_MS, { skill: '/commit', thinking: 400_000, tools: { Bash: 1, Read: 1 } }),
      rec(2 * HOUR_MS, { tools: {} }),
      rec(3 * HOUR_MS, { skill: 'superpowers:brainstorming', thinking: 100_000 }),
    ];
    const rowsOf = (name: string) => within(card(name)).getAllByRole('row').slice(1).map(row => row.textContent);

    it('splits the output by thinking, reply text and tool, with a pill on the estimated tools', () => {
      render(<Tokens summary={summary(outputRecords)} />, { wrapper: TipProvider });
      const output = card('Where output goes');
      // Token counts as the formatter writes them: "3m" or "3M", depending on the ICU data.
      expect(output.textContent).toContain(`${formatTokens(3_000_000)} output tokens, 17% thinking`);
      expect(rowsOf('Where output goes')).toEqual([
        `Thinking${formatTokens(500_000)}17%`,
        `Reply text${formatTokens(1_000_000)}33%`,
        `Untracked${formatTokens(900_000)}30%`,
        `Bashtool call${formatTokens(300_000)}10%`,
        `Readtool call${formatTokens(300_000)}10%`,
      ]);
    });

    it('explains the estimate and the untracked messages behind the info icon', () => {
      render(<Tokens summary={summary(outputRecords)} />, { wrapper: TipProvider });
      expect(card('Where output goes').textContent).not.toContain('estimates');
      const text = tipOf(within(card('Where output goes')).getByRole('button', { name: 'About the output split' }));
      expect(text).toContain('so they are estimates');
      expect(text).toContain('Tool calls together: 20%.');
      expect(text).toContain('Untracked: messages recorded before tool calls were kept.');
    });

    it('leaves out the untracked row and its explanation when every message kept its tool calls', () => {
      render(<Tokens summary={summary([rec(HOUR_MS, { tools: {} })])} />, { wrapper: TipProvider });
      const output = card('Where output goes');
      expect(output.textContent).not.toContain('Untracked');
      expect(tipOf(within(output).getByRole('button', { name: 'About the output split' }))).not.toContain('Untracked');
    });
  });

  it('shows the context each tool added, with its screenshots', () => {
    render(
      <Tokens summary={summary([
        rec(HOUR_MS, { context: { Read: { chars: 8_000_000, images: 0, results: 4 } } }),
        rec(2 * HOUR_MS, { context: { mcp__plugin_playwright_playwright__browser_take_screenshot: { chars: 0, images: 625, results: 625 } } }),
      ])}
      />,
      { wrapper: TipProvider },
    );
    const context = card('Where context grows');
    expect(context.textContent).toContain(`${formatTokens(3_000_000)} input tokens, 625 screenshots`);
    expect(within(context).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual([
      `Read–${formatTokens(2_000_000)}67%`,
      `MCP playwright625${formatTokens(1_000_000)}33%`,
    ]);
  });

  it('leaves out the screenshots column when no tool sent a screenshot', () => {
    render(<Tokens summary={summary([rec(HOUR_MS, { context: { Read: { chars: 8_000_000, images: 0, results: 4 } } })])} />, { wrapper: TipProvider });
    const context = card('Where context grows');
    expect(within(context).queryByRole('columnheader', { name: 'Screenshots' })).toBeNull();
    expect(within(context).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual([`Read${formatTokens(2_000_000)}100%`]);
  });

  it('says so when no tool result was sized in the period', () => {
    render(<Tokens summary={summary([rec(HOUR_MS)])} />, { wrapper: TipProvider });
    expect(card('Where context grows').textContent).toContain('No tool results in this period.');
  });

  it('shows this week\'s cache figures and flags poor days', () => {
    // Whole days apart, so the two days never merge whatever the time of the run.
    render(<Tokens summary={summary([rec(DAY_MS, { cacheRead: 900_000, input: 100_000 }), rec(2 * DAY_MS, { cacheRead: 100, input: 900 })])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    expect(within(cache).getByText('Input from cache').nextElementSibling!.textContent).toBe('90%');
    const columns = [...cache.querySelectorAll('.cache-col')].filter(col => tipOf(col).endsWith('of input from cache'));
    expect(columns.map(col => [tipOf(col).endsWith(': 10% of input from cache'), col.querySelector('.cache-dot')!.classList.contains('poor'), col.querySelector('.cache-value')?.textContent])).toEqual([[true, true, '10%'], [false, false, undefined]]);
    expect(cache.querySelectorAll('.cache-dot')).toHaveLength(2);
  });

  it('marks the days that flushed the cache, and totals them in a tile', () => {
    // Ten steady turns three days ago, then one after a 10-minute pause that writes their 20.2k-token prompt again: $0.10 more than reading it.
    const steady = Array.from({ length: 10 }, (_, i) => rec(3 * DAY_MS - i * 30_000, { cacheRead: 20_000, cacheWrite5m: 200, output: 0 }));
    const flush = rec(3 * DAY_MS - 270_000 - 600_000, { cacheRead: 0, cacheWrite5m: 50_000, output: 0 });
    render(<Tokens summary={summary([...steady, flush])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    const flushed = [...cache.querySelectorAll('.cache-col')].filter(col => tipOf(col).includes('flush'));
    expect(flushed).toHaveLength(1);
    expect(tipOf(flushed[0]!)).toMatch(/\n1 flush after a pause longer than the cache lifetime · \$0\.10 extra$/);
    const tile = within(cache).getByText('Cache flushes').parentElement!;
    expect(tile.textContent).toContain('1');
    expect(tile.textContent).toContain('$0.10 extra');
  });

  it('shows no flushes in the tile or the days without any', () => {
    render(<Tokens summary={summary([rec(DAY_MS, { cacheRead: 900_000, input: 100_000 })])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    expect([...cache.querySelectorAll('.cache-col')].some(col => tipOf(col).includes('flush'))).toBe(false);
    expect(within(cache).getByText('Cache flushes').parentElement!.textContent).toContain('none');
  });

  it('explains its figures behind info icons, not under the title', () => {
    render(<Tokens summary={summary([rec(DAY_MS, { cacheRead: 900_000, input: 100_000 })])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    expect(cache.textContent).not.toContain('Drops usually mean');
    expect(tipOf(within(cache).getByRole('button', { name: 'About the cache chart' }))).toContain('Drops usually mean long pauses');
    expect(tipOf(within(cache).getByRole('button', { name: 'About saved' }))).toContain('full input price');
  });

  it('lists the outliers with their cause, and the total count', () => {
    // Two hours apart: each one's 1-hour cache had expired.
    const outliers = [1, 2, 3, 4, 5, 6].map(n => rec(n * 2 * HOUR_MS, { cacheWrite1h: 500_000, output: 0 }));
    render(<Tokens summary={summary(outliers)} />, { wrapper: TipProvider });
    const costs = card('Cost per message');
    expect(costs.textContent).toContain('Over $1 this week · the 5 costliest of 6');
    expect(within(costs).getAllByRole('row')).toHaveLength(6);
    expect(within(costs).getAllByText(new RegExp(`^1h cache write, ${formatTokens(500_000)} tokens`))).toHaveLength(5);
    // The 5 newest tie on cost and stay in order: each has an older message 2 hours before it.
    expect(within(costs).getAllByText(/after a 2 h 0 min pause$/)).toHaveLength(5);
  });

  it('draws the cost bins over $1 apart and counts the messages', () => {
    render(<Tokens summary={summary([rec(HOUR_MS, { cacheWrite1h: 500_000, output: 0 }), rec(2 * HOUR_MS, { output: 0 })])} />, { wrapper: TipProvider });
    const costs = card('Cost per message');
    expect(costs.textContent).toContain('2 messages, bar heights on a log scale');
    expect(costs.querySelectorAll('.cost-bin-bar.over')).toHaveLength(3);
    expect(costs.querySelectorAll('.cost-bin-bar')).toHaveLength(8);
  });

  it('shows empty states for the cache and the cost per message without usage this week', () => {
    render(<Tokens summary={summary([rec(40 * DAY_MS)])} />, { wrapper: TipProvider });
    expect(within(card('Cache efficiency')).getByText('No usage this week yet.')).toBeTruthy();
    expect(within(card('Cost per message')).getByText('No usage this week yet.')).toBeTruthy();
  });

  it('names the range in the cache tiles and leaves the period out of the cost card', () => {
    const input = { endpointEnabled: true, now: NOW, planHistory: [], records: [rec(5 * DAY_MS), rec(40 * DAY_MS)].map(r => ({ ...r, cacheRead: 900, input: 100 })), snapshots: [], timeZone: 'UTC' };
    const { summary: data, view } = viewOver(input, { back: 0, kind: 'preset', preset: '4weeks' });
    render(<Tokens summary={data} view={view} />, { wrapper: TipProvider });
    expect(card('Cost per message').textContent).not.toContain('this week');
    expect(card('Cache efficiency').textContent).toContain('in this range');
    expect(card('Who spends it').textContent).not.toContain('this week');
  });

  it('shows the cache and the cost per message without usage in the period', () => {
    render(<Tokens summary={summary([rec(10 * DAY_MS)])} />, { wrapper: TipProvider });
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'By effort level' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Cache efficiency' })).toBeTruthy();
  });
});
