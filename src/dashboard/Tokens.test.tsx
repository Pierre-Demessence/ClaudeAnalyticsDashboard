import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { Bucket } from '@/dashboard/usageData';

import { dayKey } from '@/core/aggregate';
import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { resolveRange } from '@/core/range';
import { buildRanged } from '@/core/ranged';
import { formatTokenCount, formatTokens, formatUsd } from '@/dashboard/format';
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

  it('holds the tiles, the daily chart, where the output goes and who spends it, and nothing of the other views', () => {
    renderTokens(records);
    expect(screen.getByLabelText('Period totals')).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Tokens per day', 'Where output goes', 'Who spends it']);
    for (const name of ['By project', 'By skill or command', 'Most expensive conversations', 'Where context grows', 'Cost per message', 'Cache efficiency', 'When you work'])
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

  it('splits agents, effort and surfaces with labels', () => {
    render(tokensOf(records), { wrapper: TipProvider });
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
    render(tokensOf([rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode' }), rec(2 * HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode' })]), { wrapper: TipProvider });
    const spend = card('Who spends it');
    expect(within(spend).getByRole('heading', { name: 'Main agent, by effort level' })).toBeTruthy();
    expect(within(spend).getByRole('img', { name: 'High 100%' }).children).toHaveLength(1);
    expect(within(spend).getByRole('heading', { name: 'By surface' })).toBeTruthy();
    expect(within(spend).getByRole('img', { name: 'VS Code 100% · $40' }).children).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Where output goes' })).toBeTruthy();
  });

  it('leaves out a part that rounds to 0%: no subagents, a surface barely used', () => {
    const many = Array.from({ length: 300 }, (_, i) => rec(HOUR_MS + i * 60_000, { entrypoint: 'claude-vscode' }));
    render(tokensOf([...many, rec(HOUR_MS / 2, { entrypoint: 'cli', output: 1000 })]), { wrapper: TipProvider });
    const spend = card('Who spends it');
    expect(within(spend).getAllByRole('img').map(img => [img.getAttribute('aria-label'), img.children.length])).toEqual([['Main agent 100% · $6000', 1], ['VS Code 100% · $6000', 1]]);
  });

  it('leaves out the effort bar and its heading when no effort level was recorded', () => {
    render(tokensOf([rec(HOUR_MS), rec(2 * HOUR_MS, { entrypoint: 'cli' })]), { wrapper: TipProvider });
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
    render(tokensOf(levels), { wrapper: TipProvider });
    const bar = within(card('Who spends it')).getByRole('img', { name: 'Medium 30%, High 60%, Max 10%' });
    expect([...bar.children].map(part => part.textContent)).toEqual(['Medium 30%', 'High 60%', 'Max 10%']);
    expect([...bar.children].map(part => part.className)).toEqual(['spend-part spend-level-2', 'spend-part spend-level-3', 'spend-part spend-level-5']);
  });

  it('keeps a level at 0.5% of the effort cost, shown as 1%, and hides one just under', () => {
    const effortBar = (lowTokens: number) => {
      render(tokensOf([rec(HOUR_MS, { effort: 'low', output: lowTokens }), rec(2 * HOUR_MS, { effort: 'high', output: 200_000 - lowTokens })]), { wrapper: TipProvider });
      const bar = within(card('Who spends it')).getByRole('img', { name: /^(Low|High)/ });
      const text = [...bar.children].map(part => part.textContent);
      cleanup();
      return text;
    };
    expect(effortBar(1000)).toEqual(['Low 1%', 'High 100%']);
    expect(effortBar(999)).toEqual(['High 100%']);
  });

  it('draws no effort bar and no heading when every level rounds to 0%', () => {
    render(tokensOf([rec(HOUR_MS, { effort: 'high', output: 0 }), rec(2 * HOUR_MS, { entrypoint: 'cli' })]), { wrapper: TipProvider });
    const spend = card('Who spends it');
    expect(within(spend).queryByRole('heading', { name: 'Main agent, by effort level' })).toBeNull();
    expect(within(spend).getAllByRole('img').map(img => img.getAttribute('aria-label'))).toEqual(['Main agent 100% · $20', 'Terminal 100% · $20']);
  });

  it('keeps a screen-reader head over the output names without showing it', () => {
    render(tokensOf(records), { wrapper: TipProvider });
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
    render(tokensOf(cheap), { wrapper: TipProvider });
    const spend = card('Who spends it');
    const growths = (bar: Element) => [...bar.children].map(part => Number((part as HTMLElement).style.flexGrow));
    const [agents, effort] = within(spend).getAllByRole('img');
    expect(growths(agents!).reduce((sum, n) => sum + n, 0)).toBeCloseTo(100);
    expect(growths(effort!)).toHaveLength(2);
    expect(growths(effort!)[0]).toBeCloseTo(25);
    expect(growths(effort!)[1]).toBeCloseTo(75);
  });

  it('names the whole label of a share row in its tooltip', () => {
    render(tokensOf(records), { wrapper: TipProvider });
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
      render(tokensOf(outputRecords), { wrapper: TipProvider });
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
      render(tokensOf([rec(HOUR_MS, { tools: Object.fromEntries(names.map(name => [name, 1])) })]), { wrapper: TipProvider });
      const rows = rowsOf('Where output goes');
      expect(rows.at(-1)).toMatch(/^Other tools \(2\)/);
      const heading = rows.findIndex(row => row?.startsWith('Tool calls · '));
      expect(rows.filter(row => row?.startsWith('Tool calls · '))).toHaveLength(1);
      expect(heading).toBeLessThan(rows.length - 1);
    });

    it('explains the estimate and the untracked messages behind the info icon', () => {
      render(tokensOf(outputRecords), { wrapper: TipProvider });
      expect(card('Where output goes').textContent).not.toContain('estimates');
      const text = tipOf(within(card('Where output goes')).getByRole('button', { name: 'About the output split' }));
      expect(text).toContain('tool figures are estimates');
      expect(text).toContain('Untracked: older messages without tool detail.');
    });

    it('leaves out the untracked row and its explanation when every message kept its tool calls', () => {
      render(tokensOf([rec(HOUR_MS, { tools: {} })]), { wrapper: TipProvider });
      const output = card('Where output goes');
      expect(output.textContent).not.toContain('Untracked');
      expect(tipOf(within(output).getByRole('button', { name: 'About the output split' }))).not.toContain('Untracked');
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
