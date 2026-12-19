import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { Projects } from '@/dashboard/Projects';
import { viewOver } from '@/dashboard/rangeTesting';
import { TipProvider } from '@/dashboard/Tip';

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

function renderView(records: UsageRecord[], choice: RangeChoice = WEEK) {
  const { view } = viewOver(inputOf(records), choice);
  return render(<Projects view={view} />, { wrapper: TipProvider });
}

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
const bodyRows = (name: string) => within(card(name)).getAllByRole('row').slice(1);
const heads = (name: string) => within(within(card(name)).getAllByRole('row')[0]!).getAllByRole('columnheader').map(th => th.textContent);

describe('projects tab', () => {
  afterEach(cleanup);

  const records = [
    rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode', gitBranch: 'main', thinking: 250_000 }),
    rec(2 * HOUR_MS, { agentType: 'Explore', entrypoint: 'claude-vscode', gitBranch: 'main', sidechain: true }),
    rec(3 * HOUR_MS, { cacheRead: 1_000_000, cwd: 'S:\\Dev\\other', effort: 'xhigh', entrypoint: 'cli', model: 'claude-haiku-4-5', sessionId: 's2' }),
    rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
  ];

  it('holds its card alone', () => {
    renderView(records);
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(['By project']);
  });

  it('shows an empty state for a period without usage', () => {
    renderView([rec(10 * DAY_MS)]);
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'By project' })).toBeNull();
  });

  describe('by project', () => {
    it('lists the projects with their cost, share, cache and active time', () => {
      renderView([...records, rec(HOUR_MS - 10 * 60_000, { sessionId: 's4' })]);
      expect(heads('By project')).toEqual(['Project', 'Cost by model', 'Cost', 'Share', 'Cache', 'Active time']);
      const rows = bodyRows('By project');
      expect(rows.map(row => row.querySelector('th')!.textContent)).toEqual(['app', 'other']);
      expect(rows[0]!.textContent).toBe('app$6092%0%10 min');
      expect(card('By project').textContent).toContain('2 projects');
      expect(tipOf(rows[0]!.querySelector('.cost-name')!)).toBe('s:\\Dev\\app');
    });

    it('follows the range picked', () => {
      renderView(records, ALL);
      expect(within(card('By project')).getByText('old')).toBeTruthy();
    });

    it('leaves out the cache column when every project reads the same', () => {
      renderView([records[0]!, records[1]!, rec(HOUR_MS, { cwd: 'S:\\Dev\\other', sessionId: 's2' })]);
      expect(heads('By project')).toEqual(['Project', 'Cost by model', 'Cost', 'Share', 'Active time']);
    });
  });

  describe('branches of a project', () => {
    const branched = [
      rec(HOUR_MS, { gitBranch: 'main', output: 2_000_000 }),
      rec(2 * HOUR_MS, { gitBranch: 'feat' }),
      rec(3 * HOUR_MS, { sessionId: 's2' }),
      rec(4 * HOUR_MS, { cwd: 'S:\\Dev\\other', gitBranch: 'main', sessionId: 's3' }),
    ];
    const names = () => bodyRows('By project').map(row => row.querySelector('th')!.textContent);

    it('opens a project to its branches, the rest and the cost under no branch last, then closes it', () => {
      renderView(branched);
      const toggle = within(card('By project')).getByRole('button', { name: 'Branches of app' });
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(names()).toEqual(['app', 'other']);
      fireEvent.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(names()).toEqual(['app', 'main', 'feat', 'No branch', 'other']);
      const rows = bodyRows('By project');
      expect(rows[1]!.textContent).toBe('main$4040%');
      expect(rows.map(row => row.className)).toEqual(['', 'cost-branch', 'cost-branch', 'cost-branch cost-muted', '']);
      fireEvent.click(toggle);
      expect(names()).toEqual(['app', 'other']);
    });

    it('gives no toggle to a project with a single branch', () => {
      renderView(branched);
      expect(within(card('By project')).queryByRole('button', { name: 'Branches of other' })).toBeNull();
    });

    it('starts open when the period has a single project', () => {
      renderView(branched.slice(0, 3));
      expect(names()).toEqual(['app', 'main', 'feat', 'No branch']);
    });

    it('starts over when the range changes, opening a period with a single project', () => {
      const several = viewOver(inputOf([...branched, rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', gitBranch: 'main', sessionId: 's4' })]), ALL);
      const { rerender } = render(<Projects view={several.view} />, { wrapper: TipProvider });
      fireEvent.click(within(card('By project')).getByRole('button', { name: 'Branches of app' }));
      fireEvent.click(within(card('By project')).getByRole('button', { name: 'Branches of app' }));
      expect(names()).toEqual(['app', 'old', 'other']);
      const single = viewOver(inputOf(branched.slice(0, 3)), WEEK);
      rerender(<Projects view={single.view} />);
      expect(names()).toEqual(['app', 'main', 'feat', 'No branch']);
    });
  });
});
