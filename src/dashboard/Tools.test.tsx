import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { formatTokens } from '@/dashboard/format';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';
import { Tools } from '@/dashboard/Tools';

const NOW = Date.now();
const WEEK: RangeChoice = { back: 0, kind: 'preset', preset: 'week' };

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

function renderView(records: UsageRecord[], choice: RangeChoice = WEEK) {
  const { view } = viewOver(inputOf(records), choice);
  return render(<Tools view={view} />, { wrapper: TipProvider });
}

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
const bodyRows = (name: string) => within(card(name)).getAllByRole('row').slice(1);
const heads = (name: string) => within(within(card(name)).getAllByRole('row')[0]!).getAllByRole('columnheader').map(th => th.textContent);

describe('tools tab', () => {
  afterEach(cleanup);

  const records = [
    rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode', gitBranch: 'main', thinking: 250_000 }),
    rec(2 * HOUR_MS, { agentType: 'Explore', entrypoint: 'claude-vscode', gitBranch: 'main', sidechain: true }),
    rec(3 * HOUR_MS, { cacheRead: 1_000_000, cwd: 'S:\\Dev\\other', effort: 'xhigh', entrypoint: 'cli', model: 'claude-haiku-4-5', sessionId: 's2' }),
    rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
  ];

  it('holds the skills and where the output goes, and nothing of the other views', () => {
    renderView(records);
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['By skill or command', 'Where output goes']);
    expect(card('Where output goes').textContent).toContain('8% thinking');
  });

  it('shows an empty state for a period without usage', () => {
    renderView([rec(10 * DAY_MS)]);
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 2 })).toBeNull();
  });

  describe('where output goes', () => {
    const outputRecords = [
      rec(HOUR_MS, { skill: '/commit', thinking: 400_000, tools: { Bash: 1, Read: 1 } }),
      rec(2 * HOUR_MS, { tools: {} }),
      rec(3 * HOUR_MS, { skill: 'superpowers:brainstorming', thinking: 100_000 }),
    ];
    const rowsOf = (name: string) => within(card(name)).getAllByRole('row').slice(1).map(row => row.textContent);

    it('splits the output by thinking, reply text and tool, under a heading for each', () => {
      renderView(outputRecords);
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
      renderView([rec(HOUR_MS, { tools: Object.fromEntries(names.map(name => [name, 1])) })]);
      const rows = rowsOf('Where output goes');
      expect(rows.at(-1)).toMatch(/^Other tools \(2\)/);
      const heading = rows.findIndex(row => row?.startsWith('Tool calls · '));
      expect(rows.filter(row => row?.startsWith('Tool calls · '))).toHaveLength(1);
      expect(heading).toBeLessThan(rows.length - 1);
    });

    it('keeps a screen-reader head over the output names without showing it', () => {
      renderView(records);
      const head = within(card('Where output goes')).getByRole('columnheader', { name: 'Where it goes' });
      expect(head.querySelector('.visually-hidden')?.textContent).toBe('Where it goes');
    });

    it('explains the estimate and the untracked messages behind the info icon', () => {
      renderView(outputRecords);
      expect(card('Where output goes').textContent).not.toContain('estimates');
      const text = tipOf(within(card('Where output goes')).getByRole('button', { name: 'About the output split' }));
      expect(text).toContain('tool figures are estimates');
      expect(text).toContain('Untracked: older messages without tool detail.');
    });

    it('leaves out the untracked row and its explanation when every message kept its tool calls', () => {
      renderView([rec(HOUR_MS, { tools: {} })]);
      const output = card('Where output goes');
      expect(output.textContent).not.toContain('Untracked');
      expect(tipOf(within(output).getByRole('button', { name: 'About the output split' }))).not.toContain('Untracked');
    });
  });

  describe('by skill or command', () => {
    const skillRecords = [
      ...Array.from({ length: 10 }, (_, i) => rec(HOUR_MS + i * 60_000, { output: 100_000 * (10 - i), skill: `skill-${i}`, tools: {} })),
      rec(2 * HOUR_MS, { tools: {} }),
    ];

    it('lists the skills by cost, then the rest grouped and the cost under no skill, last and muted', () => {
      renderView(skillRecords);
      expect(heads('By skill or command')).toEqual(['Skill or command', 'Relative cost', 'Output', 'Cost', 'Share']);
      const rows = bodyRows('By skill or command');
      expect(rows.map(row => row.querySelector('th')!.textContent)).toEqual([
        ...Array.from({ length: 8 }, (_, i) => `skill-${i}`),
        'Other skills (2)',
        'No skill',
      ]);
      expect(rows.map(row => row.className)).toEqual([...Array.from({ length: 8 }).fill(''), 'cost-muted', 'cost-muted']);
      expect(rows[0]!.textContent).toContain(formatTokens(1_000_000));
      expect(rows[0]!.querySelector('.share-fill')!.getAttribute('style')).toContain('width: 100%');
      expect(rows[9]!.querySelector('.share-track')).toBeNull();
    });

    it('explains tokens and cost behind an info icon', () => {
      renderView([rec(HOUR_MS, { skill: '/commit', tools: {} })]);
      expect(card('By skill or command').textContent).toContain(`${formatTokens(1_000_000)} output tokens`);
      expect(tipOf(screen.getByRole('button', { name: 'About tokens and cost' }))).toContain('Tokens are output only.');
    });

    it('says so when no skill or command ran in the period', () => {
      renderView([rec(HOUR_MS, { tools: {} })]);
      expect(card('By skill or command').textContent).toContain('No skill or slash command in this period.');
      expect(within(card('By skill or command')).queryByRole('table')).toBeNull();
    });
  });
});
