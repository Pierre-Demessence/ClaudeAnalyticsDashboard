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

  it('holds its card alone', () => {
    renderView(records);
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['By skill or command']);
  });

  it('shows an empty state for a period without usage', () => {
    renderView([rec(10 * DAY_MS)]);
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'By skill or command' })).toBeNull();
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
