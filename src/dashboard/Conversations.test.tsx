import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { Conversations } from '@/dashboard/Conversations';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';

const NOW = Date.now();
const WEEK: RangeChoice = { back: 0, kind: 'preset', preset: 'week' };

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
  return render(<Conversations view={view} />, { wrapper: TipProvider });
}

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
const bodyRows = (name: string) => within(card(name)).getAllByRole('row').slice(1);
const heads = (name: string) => within(within(card(name)).getAllByRole('row')[0]!).getAllByRole('columnheader').map(th => th.textContent);

describe('conversations tab', () => {
  afterEach(cleanup);

  const records = [
    rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode', gitBranch: 'main', thinking: 250_000 }),
    rec(2 * HOUR_MS, { agentType: 'Explore', entrypoint: 'claude-vscode', gitBranch: 'main', sidechain: true }),
    rec(3 * HOUR_MS, { cacheRead: 1_000_000, cwd: 'S:\\Dev\\other', effort: 'xhigh', entrypoint: 'cli', model: 'claude-haiku-4-5', sessionId: 's2' }),
    rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
  ];

  it('holds its card alone', () => {
    renderView(records);
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['Most expensive conversations']);
  });

  it('shows an empty state for a period without usage', () => {
    renderView([rec(10 * DAY_MS)]);
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Most expensive conversations' })).toBeNull();
  });

  describe('most expensive conversations', () => {
    it('lists them by title, falling back to project and branch', () => {
      renderView(records);
      const rows = bodyRows('Most expensive conversations');
      expect(rows[0]!.querySelector('th')!.textContent).toBe('Build the tab' + 'app · main');
      expect(rows[1]!.querySelector('th')!.textContent).toBe('other');
      expect(heads('Most expensive conversations')).toContain('Subagents');
    });

    it('gives each its active time, leaving out the pauses', () => {
      renderView([rec(3 * HOUR_MS), rec(3 * HOUR_MS - 10 * 60_000), rec(HOUR_MS)]);
      expect(heads('Most expensive conversations')).toContain('Active time');
      expect(bodyRows('Most expensive conversations')[0]!.querySelector('.cost-active')!.textContent).toBe('10 min');
    });

    it('leaves out the subagents column when none ran', () => {
      renderView([rec(HOUR_MS), rec(2 * HOUR_MS, { sessionId: 's2' })]);
      expect(heads('Most expensive conversations')).not.toContain('Subagents');
    });

    it('names the skills each conversation ran under its title, after where it ran', () => {
      renderView([
        rec(HOUR_MS, { gitBranch: 'main', output: 2_000_000, skill: '/commit' }),
        rec(2 * HOUR_MS, { gitBranch: 'main', skill: '/review' }),
        rec(3 * HOUR_MS, { cwd: 'S:\\Dev\\other', sessionId: 's2', skill: '/run-plan' }),
      ]);
      const rows = bodyRows('Most expensive conversations');
      expect(rows[0]!.querySelector('th')!.textContent).toBe('Build the tab' + 'app · main · /commit, /review');
      expect(rows[1]!.querySelector('th')!.textContent).toBe('other' + '/run-plan');
    });

    it('pages the list ten at a time', () => {
      const many = Array.from({ length: 12 }, (_, i) => rec(HOUR_MS + i * 60_000, { output: 1_000_000 - i * 10_000, sessionId: `c${i}` }));
      renderView(many);
      const list = card('Most expensive conversations');
      expect(list.textContent).toContain('12 conversations');
      expect(bodyRows('Most expensive conversations')).toHaveLength(10);
      expect(list.textContent).toContain('1–10 of 12');
      fireEvent.click(within(list).getByRole('button', { name: 'Next page' }));
      expect(bodyRows('Most expensive conversations')).toHaveLength(2);
      expect(list.textContent).toContain('11–12 of 12');
    });

    it('has no pager for one page', () => {
      renderView(records);
      expect(within(card('Most expensive conversations')).queryByRole('navigation')).toBeNull();
    });
  });
});
