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

  it('splits agents, effort and surfaces with labels', () => {
    render(<Tokens summary={summary(records)} />);
    expect(card('Main agent vs subagents').textContent).toContain('Subagents 44%');
    expect(within(card('Main agent vs subagents')).getAllByRole('listitem').map(li => li.textContent)).toEqual(['Explore100%']);
    const effort = card('By effort level');
    expect(effort.textContent).toContain('High');
    expect(effort.textContent).toContain('Extra high');
    expect(effort.textContent).toContain('8% of output tokens');
    const surface = card('By surface');
    expect(surface.textContent).toContain('VS Code');
    expect(surface.textContent).toContain('Terminal');
  });

  describe('output card', () => {
    const outputRecords = [
      rec(HOUR_MS, { skill: '/commit', thinking: 400_000, tools: { Bash: 1, Read: 1 } }),
      rec(2 * HOUR_MS, { tools: {} }),
      rec(3 * HOUR_MS, { skill: 'superpowers:brainstorming', thinking: 100_000 }),
    ];
    const rowsOf = (name: string) => within(card(name)).getAllByRole('row').slice(1).map(row => row.textContent);

    it('splits the output by thinking, reply text and tool, whose rows sum to the total', () => {
      render(<Tokens summary={summary(outputRecords)} />, { wrapper: TipProvider });
      const output = card('Where output goes');
      // Token counts as the formatter writes them: "3m" or "3M", depending on the ICU data.
      expect(output.textContent).toContain(`${formatTokens(3_000_000)} output tokens`);
      expect(output.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Thinking 17%, Reply text 33%, Untracked 30%, Tool calls 20%');
      expect(rowsOf('Where output goes')).toEqual([
        `Thinking${formatTokens(500_000)}17%`,
        `Reply text${formatTokens(1_000_000)}33%`,
        `Untracked${formatTokens(900_000)}30%`,
        `Bash${formatTokens(300_000)}10%`,
        `Read${formatTokens(300_000)}10%`,
        `Output total${formatTokens(3_000_000)}100%`,
      ]);
      expect(output.textContent).toContain('Untracked: messages recorded before tool calls were kept.');
    });

    it('leaves out the untracked row when every message kept its tool calls', () => {
      render(<Tokens summary={summary([rec(HOUR_MS, { tools: {} })])} />, { wrapper: TipProvider });
      expect(card('Where output goes').textContent).not.toContain('Untracked');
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
    expect(context.textContent).toContain(`${formatTokens(3_000_000)} input tokens`);
    expect(within(context).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual([
      `Read–${formatTokens(2_000_000)}67%`,
      `MCP playwright625${formatTokens(1_000_000)}33%`,
      `All tool results625${formatTokens(3_000_000)}100%`,
    ]);
  });

  it('says so when no tool result was sized in the period', () => {
    render(<Tokens summary={summary([rec(HOUR_MS)])} />, { wrapper: TipProvider });
    expect(card('Where context grows').textContent).toContain('No tool results in this period.');
  });

  it('shows this week\'s cache figures and flags poor days', () => {
    // Whole days apart, so the two days never merge whatever the time of the run.
    render(<Tokens summary={summary([rec(DAY_MS, { cacheRead: 900_000, input: 100_000 }), rec(2 * DAY_MS, { cacheRead: 100, input: 900 })])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    expect(within(cache).getByText('input from cache').previousElementSibling!.textContent).toBe('90%');
    const bars = [...cache.querySelectorAll('.cache-bars .mini-bar')].filter(bar => tipOf(bar).endsWith('of input from cache'));
    expect(bars.map(bar => [tipOf(bar).endsWith(': 10% of input from cache'), bar.classList.contains('poor')])).toEqual([[true, true], [false, false]]);
  });

  it('marks the days that flushed the cache, and totals the 14 days', () => {
    // Ten steady turns three days ago, then one after a 10-minute pause that writes their 20.2k-token prompt again: $0.10 more than reading it.
    const steady = Array.from({ length: 10 }, (_, i) => rec(3 * DAY_MS - i * 30_000, { cacheRead: 20_000, cacheWrite5m: 200, output: 0 }));
    const flush = rec(3 * DAY_MS - 270_000 - 600_000, { cacheRead: 0, cacheWrite5m: 50_000, output: 0 });
    render(<Tokens summary={summary([...steady, flush])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    const marks = [...cache.querySelectorAll('.flush-marks .flush-mark')];
    expect(marks).toHaveLength(1);
    expect(marks[0]!.textContent).toBe('1');
    expect(tipOf(marks[0]!)).toMatch(/: 1 flush after a pause longer than the cache lifetime · \$0\.10 extra$/);
    expect(within(cache).getByText(/cache flush: a turn that rewrote the cache instead of reading it, counted per day\. 1 in these 14 days, \$0\.10 extra\.$/)).toBeTruthy();
  });

  it('shows no flush marks without flushes', () => {
    render(<Tokens summary={summary([rec(DAY_MS, { cacheRead: 900_000, input: 100_000 })])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    expect(cache.querySelectorAll('.flush-mark')).toHaveLength(0);
    expect(within(cache).queryByText(/cache flush:/)).toBeNull();
  });

  it('lists the outliers with their cause, and the total count', () => {
    // Two hours apart: each one's 1-hour cache had expired.
    const records = [1, 2, 3, 4, 5, 6].map(n => rec(n * 2 * HOUR_MS, { cacheWrite1h: 500_000, output: 0 }));
    render(<Tokens summary={summary(records)} />);
    const costs = card('Cost per message');
    expect(within(costs).getByText('The 5 costliest of 6 messages over $1.')).toBeTruthy();
    expect(within(costs).getAllByRole('row')).toHaveLength(5);
    expect(within(costs).getAllByText(new RegExp(`^1h cache write, ${formatTokens(500_000)} tokens`))).toHaveLength(5);
    // The 5 newest tie on cost and stay in order: each has an older message 2 hours before it.
    expect(within(costs).getAllByText(/after a 2 h 0 min pause$/)).toHaveLength(5);
  });

  it('shows empty states for the cache and the cost per message without usage this week', () => {
    render(<Tokens summary={summary([rec(40 * DAY_MS)])} />, { wrapper: TipProvider });
    expect(within(card('Cache efficiency')).getByText('No usage this week yet.')).toBeTruthy();
    expect(within(card('Cost per message')).getByText('No usage this week yet.')).toBeTruthy();
  });

  it('names the range in the cache and cost cards', () => {
    const input = { endpointEnabled: true, now: NOW, planHistory: [], records: [rec(5 * DAY_MS), rec(40 * DAY_MS)].map(r => ({ ...r, cacheRead: 900, input: 100 })), snapshots: [], timeZone: 'UTC' };
    const { summary: data, view } = viewOver(input, { back: 0, kind: 'preset', preset: '4weeks' });
    render(<Tokens summary={data} view={view} />, { wrapper: TipProvider });
    expect(card('Cost per message').textContent).toContain('Outliers in this range');
    expect(card('Cache efficiency').textContent).toContain('saved in this range');
  });

  it('shows the cache and the cost per message without usage in the period', () => {
    render(<Tokens summary={summary([rec(10 * DAY_MS)])} />, { wrapper: TipProvider });
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'By effort level' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Cache efficiency' })).toBeTruthy();
  });
});
