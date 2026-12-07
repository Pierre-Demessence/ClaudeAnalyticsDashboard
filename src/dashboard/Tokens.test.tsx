import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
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

const day = (ago: number) => new Date(NOW - ago * DAY_MS).toISOString().slice(0, 10);

/** The view of a tab with `choice` picked, this week by default. */
const viewOf = (records: UsageRecord[], choice: RangeChoice = { back: 0, kind: 'preset', preset: 'week' }) => viewOver(inputOf(records), choice).view;

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

describe('tokens tab', () => {
  afterEach(cleanup);

  const records = [
    rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode', gitBranch: 'main', thinking: 250_000 }),
    rec(2 * HOUR_MS, { agentType: 'Explore', entrypoint: 'claude-vscode', gitBranch: 'main', sidechain: true }),
    rec(3 * HOUR_MS, { cwd: 'S:\\Dev\\other', effort: 'xhigh', entrypoint: 'cli', model: 'claude-haiku-4-5', sessionId: 's2' }),
    rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
  ];

  it('groups its cards under Output and context, Cost and Cache', () => {
    render(<Tokens view={viewOf(records)} />, { wrapper: TipProvider });
    const groups = screen.getAllByRole('region').map(group => [group.querySelector('.group-title')!.textContent, [...group.querySelectorAll('h2:not(.group-title)')].map(h => h.textContent)]);
    expect(groups).toEqual([
      ['Output and context', ['Where output goes', 'Where context grows']],
      ['Cost', ['Cost per message', 'Who spends it']],
      ['Cache', ['Cache efficiency']],
    ]);
  });

  it('splits agents, effort and surfaces with labels', () => {
    render(<Tokens view={viewOf(records)} />, { wrapper: TipProvider });
    const spend = card('Who spends it');
    expect(spend.textContent).toContain('Subagents 44%');
    expect(within(spend).getAllByRole('listitem').map(li => li.textContent)).toEqual(['Explore100%']);
    expect(within(spend).getByRole('heading', { name: 'By surface' })).toBeTruthy();
    expect(within(spend).getByRole('img', { name: 'VS Code 89% · $40, Terminal 11% · $5' }).children).toHaveLength(2);
    expect(screen.queryByRole('heading', { name: 'By effort level' })).toBeNull();
    expect(within(spend).getByRole('heading', { name: 'Main agent, by effort level' })).toBeTruthy();
    expect(within(spend).getByRole('img', { name: 'High 80%, Extra high 20%' }).textContent).toBe('High 80%Extra high 20%');
    expect(card('Where output goes').textContent).toContain('8% thinking');
  });

  it('shows a single effort level and a single surface as one whole part each', () => {
    render(<Tokens view={viewOf([rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode' }), rec(2 * HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode' })])} />, { wrapper: TipProvider });
    const spend = card('Who spends it');
    expect(within(spend).getByRole('heading', { name: 'Main agent, by effort level' })).toBeTruthy();
    expect(within(spend).getByRole('img', { name: 'High 100%' }).children).toHaveLength(1);
    expect(within(spend).getByRole('heading', { name: 'By surface' })).toBeTruthy();
    expect(within(spend).getByRole('img', { name: 'VS Code 100% · $40' }).children).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Where output goes' })).toBeTruthy();
  });

  it('leaves out a part that rounds to 0%: no subagents, a surface barely used', () => {
    const many = Array.from({ length: 300 }, (_, i) => rec(HOUR_MS + i * 60_000, { entrypoint: 'claude-vscode' }));
    render(<Tokens view={viewOf([...many, rec(HOUR_MS / 2, { entrypoint: 'cli', output: 1000 })])} />, { wrapper: TipProvider });
    const spend = card('Who spends it');
    expect(within(spend).getAllByRole('img').map(img => [img.getAttribute('aria-label'), img.children.length])).toEqual([['Main agent 100% · $6000', 1], ['VS Code 100% · $6000', 1]]);
  });

  it('leaves out the effort bar and its heading when no effort level was recorded', () => {
    render(<Tokens view={viewOf([rec(HOUR_MS), rec(2 * HOUR_MS, { entrypoint: 'cli' })])} />, { wrapper: TipProvider });
    const spend = card('Who spends it');
    expect(within(spend).queryByRole('heading', { name: 'Main agent, by effort level' })).toBeNull();
    expect(within(spend).getAllByRole('img').map(img => img.getAttribute('aria-label'))).toEqual(['Main agent 100% · $40', 'Terminal 50% · $20, Unknown 50% · $20']);
  });

  it('hides a level that rounds to 0% and gives the others the shade of their level', () => {
    const levels = [
      rec(HOUR_MS, { effort: 'low', output: 100 }),
      rec(2 * HOUR_MS, { effort: 'medium', output: 300_000 }),
      rec(3 * HOUR_MS, { effort: 'high', output: 600_000 }),
      rec(4 * HOUR_MS, { effort: 'max', output: 100_000 }),
    ];
    render(<Tokens view={viewOf(levels)} />, { wrapper: TipProvider });
    const bar = within(card('Who spends it')).getByRole('img', { name: 'Medium 30%, High 60%, Max 10%' });
    expect([...bar.children].map(part => part.textContent)).toEqual(['Medium 30%', 'High 60%', 'Max 10%']);
    expect([...bar.children].map(part => part.className)).toEqual(['spend-part spend-level-2', 'spend-part spend-level-3', 'spend-part spend-level-5']);
  });

  it('keeps a level at 0.5% of the effort cost, shown as 1%, and hides one just under', () => {
    const effortBar = (lowTokens: number) => {
      render(<Tokens view={viewOf([rec(HOUR_MS, { effort: 'low', output: lowTokens }), rec(2 * HOUR_MS, { effort: 'high', output: 200_000 - lowTokens })])} />, { wrapper: TipProvider });
      const bar = within(card('Who spends it')).getByRole('img', { name: /^(Low|High)/ });
      const text = [...bar.children].map(part => part.textContent);
      cleanup();
      return text;
    };
    expect(effortBar(1000)).toEqual(['Low 1%', 'High 100%']);
    expect(effortBar(999)).toEqual(['High 100%']);
  });

  it('draws no effort bar and no heading when every level rounds to 0%', () => {
    render(<Tokens view={viewOf([rec(HOUR_MS, { effort: 'high', output: 0 }), rec(2 * HOUR_MS, { entrypoint: 'cli' })])} />, { wrapper: TipProvider });
    const spend = card('Who spends it');
    expect(within(spend).queryByRole('heading', { name: 'Main agent, by effort level' })).toBeNull();
    expect(within(spend).getAllByRole('img').map(img => img.getAttribute('aria-label'))).toEqual(['Main agent 100% · $20', 'Terminal 100% · $20']);
  });

  it('keeps a screen-reader head over the output names without showing it', () => {
    render(<Tokens view={viewOf(records)} />, { wrapper: TipProvider });
    const head = within(card('Where output goes')).getByRole('columnheader', { name: 'Where it goes' });
    expect(head.querySelector('.visually-hidden')?.textContent).toBe('Where it goes');
  });

  it('sizes the parts of the split bars by their share, so a period under $1 still fills them', () => {
    // 1,000 output tokens each: well under $1 in all.
    const cheap = [
      rec(HOUR_MS, { effort: 'high', output: 1000 }),
      rec(2 * HOUR_MS, { effort: 'xhigh', output: 3000 }),
      rec(3 * HOUR_MS, { agentType: 'Explore', output: 1000, sidechain: true }),
    ];
    render(<Tokens view={viewOf(cheap)} />, { wrapper: TipProvider });
    const spend = card('Who spends it');
    const growths = (bar: Element) => [...bar.children].map(part => Number((part as HTMLElement).style.flexGrow));
    const [agents, effort] = within(spend).getAllByRole('img');
    expect(growths(agents!).reduce((sum, n) => sum + n, 0)).toBeCloseTo(100);
    expect(growths(effort!)).toHaveLength(2);
    expect(growths(effort!)[0]).toBeCloseTo(25);
    expect(growths(effort!)[1]).toBeCloseTo(75);
  });

  it('names the whole label of a share row in its tooltip', () => {
    render(<Tokens view={viewOf(records)} />, { wrapper: TipProvider });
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

    it('splits the output by thinking, reply text and tool, under a heading for each', () => {
      render(<Tokens view={viewOf(outputRecords)} />, { wrapper: TipProvider });
      const output = card('Where output goes');
      // Token counts as the formatter writes them: "3m" or "3M", depending on the ICU data.
      expect(output.textContent).toContain(`${formatTokens(3_000_000)} output tokens, 17% thinking`);
      expect(rowsOf('Where output goes')).toEqual([
        'Text',
        `Thinking${formatTokens(500_000)}17%`,
        `Reply text${formatTokens(1_000_000)}33%`,
        `Untracked${formatTokens(900_000)}30%`,
        'Tool calls · 20%',
        `Bash${formatTokens(300_000)}10%`,
        `Read${formatTokens(300_000)}10%`,
      ]);
      expect(output.textContent).not.toContain('tool call');
    });

    it('ends the tool calls with the tools beyond the largest ones, as one row', () => {
      const names = Array.from({ length: 10 }, (_, i) => `Tool${i}`);
      render(<Tokens view={viewOf([rec(HOUR_MS, { tools: Object.fromEntries(names.map(name => [name, 1])) })])} />, { wrapper: TipProvider });
      const rows = rowsOf('Where output goes');
      expect(rows.at(-1)).toMatch(/^Other tools \(2\)/);
      const heading = rows.findIndex(row => row?.startsWith('Tool calls · '));
      expect(rows.filter(row => row?.startsWith('Tool calls · '))).toHaveLength(1);
      expect(heading).toBeLessThan(rows.length - 1);
    });

    it('explains the estimate and the untracked messages behind the info icon', () => {
      render(<Tokens view={viewOf(outputRecords)} />, { wrapper: TipProvider });
      expect(card('Where output goes').textContent).not.toContain('estimates');
      const text = tipOf(within(card('Where output goes')).getByRole('button', { name: 'About the output split' }));
      expect(text).toContain('tool figures are estimates');
      expect(text).toContain('Untracked: older messages without tool detail.');
    });

    it('leaves out the untracked row and its explanation when every message kept its tool calls', () => {
      render(<Tokens view={viewOf([rec(HOUR_MS, { tools: {} })])} />, { wrapper: TipProvider });
      const output = card('Where output goes');
      expect(output.textContent).not.toContain('Untracked');
      expect(tipOf(within(output).getByRole('button', { name: 'About the output split' }))).not.toContain('Untracked');
    });
  });

  it('shows the context each tool added, with its screenshots', () => {
    render(
      <Tokens view={viewOf([
        rec(HOUR_MS, { context: { Read: { chars: 4_800_000, images: 0, results: 4 } } }),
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
    render(<Tokens view={viewOf([rec(HOUR_MS, { context: { Read: { chars: 4_800_000, images: 0, results: 4 } } })])} />, { wrapper: TipProvider });
    const context = card('Where context grows');
    expect(within(context).queryByRole('columnheader', { name: 'Screenshots' })).toBeNull();
    expect(within(context).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual([`Read${formatTokens(2_000_000)}100%`]);
  });

  it('says so when no tool result was sized in the period', () => {
    render(<Tokens view={viewOf([rec(HOUR_MS)])} />, { wrapper: TipProvider });
    expect(card('Where context grows').textContent).toContain('No tool results in this period.');
  });

  it('shows this week\'s cache figures and flags poor days', () => {
    // Whole days apart, so the two days never merge whatever the time of the run.
    render(<Tokens view={viewOf([rec(DAY_MS, { cacheRead: 900_000, input: 100_000 }), rec(2 * DAY_MS, { cacheRead: 100, input: 900 })])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    expect(within(cache).getByText('Input from cache').nextElementSibling!.textContent).toBe('90%');
    const columns = [...cache.querySelectorAll('.cache-col')].filter(col => tipOf(col).endsWith('of input from cache'));
    expect(columns.map(col => [tipOf(col).endsWith('\n10% of input from cache'), col.querySelector('.cache-dot')!.classList.contains('poor'), col.querySelector('.cache-value')?.textContent])).toEqual([[true, true, '10%'], [false, false, undefined]]);
    expect(cache.querySelectorAll('.cache-dot')).toHaveLength(2);
  });

  it('draws the cache share as a line over the days with usage, labelled by weekday and day', () => {
    // Whole days apart; the two middle days are empty, so the line breaks between the two groups of days.
    render(<Tokens view={viewOf([rec(DAY_MS, { cacheRead: 900_000, input: 100_000 }), rec(2 * DAY_MS, { cacheRead: 800_000, input: 200_000 }), rec(5 * DAY_MS, { cacheRead: 950_000, input: 50_000 })], { from: day(13), kind: 'custom', to: day(0) })} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    const lines = [...cache.querySelectorAll('.cache-line polyline')];
    expect(lines).toHaveLength(1);
    expect(lines[0]!.getAttribute('points')!.split(' ')).toHaveLength(2);
    expect(cache.querySelectorAll('.cache-dot')).toHaveLength(3);
    const labels = [...cache.querySelectorAll('.cache-day')].map(label => label.textContent);
    expect(labels).toHaveLength(14);
    expect(labels.every(label => /^[A-Z][a-z]{2} \d{1,2}$/.test(label!))).toBe(true);
  });

  it('starts the cache scale under the lowest day instead of at 50%', () => {
    render(<Tokens view={viewOf([rec(DAY_MS, { cacheRead: 970_000, input: 30_000 }), rec(2 * DAY_MS, { cacheRead: 930_000, input: 70_000 })])} />, { wrapper: TipProvider });
    const ticks = [...card('Cache efficiency').querySelectorAll('.cache-tick')].map(tick => tick.textContent);
    expect(ticks).toEqual(['85%', '90%', '100%']);
  });

  it('marks the days that flushed the cache, and totals them in a tile', () => {
    // Ten steady turns three days ago, then one after a 10-minute pause that writes their 20.2k-token prompt again: $0.10 more than reading it.
    const steady = Array.from({ length: 10 }, (_, i) => rec(3 * DAY_MS - i * 30_000, { cacheRead: 20_000, cacheWrite5m: 200, output: 0 }));
    const flush = rec(3 * DAY_MS - 270_000 - 600_000, { cacheRead: 0, cacheWrite5m: 50_000, output: 0 });
    render(<Tokens view={viewOf([...steady, flush])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    const flushed = [...cache.querySelectorAll('.cache-col')].filter(col => tipOf(col).includes('flush'));
    expect(flushed).toHaveLength(1);
    expect(tipOf(flushed[0]!)).toMatch(/\n1 flush after a pause\n\$0\.10 extra$/);
    // The day is the tooltip's bold title, with its weekday.
    fireEvent.focus(flushed[0]!);
    expect(screen.getByRole('tooltip').querySelector('strong')!.textContent).toMatch(/^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]+$/);
    fireEvent.blur(flushed[0]!);
    const tile = within(cache).getByText('Cache flushes').parentElement!;
    expect(tile.textContent).toContain('1');
    expect(tile.textContent).toContain('$0.10 extra');
  });

  it('shows no flushes in the tile or the days without any', () => {
    render(<Tokens view={viewOf([rec(DAY_MS, { cacheRead: 900_000, input: 100_000 })])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    expect([...cache.querySelectorAll('.cache-col')].some(col => tipOf(col).includes('flush'))).toBe(false);
    expect(within(cache).getByText('Cache flushes').parentElement!.textContent).toContain('none');
  });

  it('explains its figures behind info icons, not under the title', () => {
    render(<Tokens view={viewOf([rec(DAY_MS, { cacheRead: 900_000, input: 100_000 })])} />, { wrapper: TipProvider });
    const cache = card('Cache efficiency');
    expect(cache.textContent).not.toContain('Drops mean');
    expect(tipOf(within(cache).getByRole('button', { name: 'About the cache chart' }))).toContain('Drops mean long pauses');
    expect(tipOf(within(cache).getByRole('button', { name: 'About saved' }))).toContain('after paying for cache writes');
  });

  it('lists the outliers with their cause, and the total count', () => {
    // Two hours apart: each one's 1-hour cache had expired.
    const outliers = [1, 2, 3, 4, 5, 6].map(n => rec(n * 2 * HOUR_MS, { cacheWrite1h: 500_000, output: 0 }));
    render(<Tokens view={viewOf(outliers)} />, { wrapper: TipProvider });
    const costs = card('Cost per message');
    expect(costs.textContent).toContain('Over $1 · the 5 costliest of 6');
    expect(within(costs).getAllByRole('row')).toHaveLength(6);
    expect(within(costs).getAllByText(new RegExp(`^1h cache write, ${formatTokens(500_000)} tokens`))).toHaveLength(5);
    // The 5 newest tie on cost and stay in order: each has an older message 2 hours before it.
    expect(within(costs).getAllByText(/after a 2 h 0 min pause$/)).toHaveLength(5);
  });

  it('draws the cost bins over $1 apart and counts the messages', () => {
    render(<Tokens view={viewOf([rec(HOUR_MS, { cacheWrite1h: 500_000, output: 0 }), rec(2 * HOUR_MS, { output: 0 })])} />, { wrapper: TipProvider });
    const costs = card('Cost per message');
    expect(costs.textContent).toContain('2 messages, bar heights on a log scale');
    expect(costs.querySelectorAll('.cost-bin-bar.over')).toHaveLength(3);
    expect(costs.querySelectorAll('.cost-bin-bar')).toHaveLength(8);
  });

  it('shows empty states for the cache and the cost per message without usage in the range', () => {
    render(<Tokens view={viewOf([rec(40 * DAY_MS)])} />, { wrapper: TipProvider });
    expect(within(card('Cache efficiency')).getByText('No usage in this range.')).toBeTruthy();
    expect(within(card('Cost per message')).getByText('No usage in this range.')).toBeTruthy();
  });

  it('names the range in the cache tiles', () => {
    const input = { endpointEnabled: true, now: NOW, planHistory: [], records: [rec(5 * DAY_MS), rec(40 * DAY_MS)].map(r => ({ ...r, cacheRead: 900, input: 100 })), snapshots: [], timeZone: 'UTC' };
    const { view } = viewOver(input, { back: 0, kind: 'preset', preset: '4weeks' });
    render(<Tokens view={view} />, { wrapper: TipProvider });
    expect(card('Cache efficiency').textContent).toContain('in this range');
  });

  it('shows the cache and the cost per message without usage in the period', () => {
    render(<Tokens view={viewOf([rec(10 * DAY_MS)])} />, { wrapper: TipProvider });
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Main agent, by effort level' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Cache efficiency' })).toBeTruthy();
  });
});
