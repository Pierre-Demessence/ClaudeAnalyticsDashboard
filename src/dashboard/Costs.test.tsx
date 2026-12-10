import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { Costs } from '@/dashboard/Costs';
import { formatTokens } from '@/dashboard/format';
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

function inputOf(records: UsageRecord[], weekly = 42): SummaryInput {
  const resetsAt = new Date(NOW + 3 * DAY_MS).toISOString();
  return {
    endpointEnabled: true,
    now: NOW,
    planHistory: [],
    records,
    snapshots: [{ source: 'endpoint', ts: new Date(NOW - 10 * 60_000).toISOString(), weekly, weeklyResetsAt: resetsAt }],
    timeZone: 'UTC',
    titles: { s1: { title: 'Build the tab' } },
  };
}

function renderCosts(records: UsageRecord[], choice: RangeChoice = WEEK) {
  const { summary, view } = viewOver(inputOf(records), choice);
  return render(<Costs summary={summary} view={view} />, { wrapper: TipProvider });
}

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;
const bodyRows = (name: string) => within(card(name)).getAllByRole('row').slice(1);
const heads = (name: string) => within(within(card(name)).getAllByRole('row')[0]!).getAllByRole('columnheader').map(th => th.textContent);
const tiles = () => [...screen.getByLabelText('Costs summary').querySelectorAll('.tile')].map(tile => tile.textContent);

describe('costs tab', () => {
  afterEach(cleanup);

  const records = [
    rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode', gitBranch: 'main', thinking: 250_000 }),
    rec(2 * HOUR_MS, { agentType: 'Explore', entrypoint: 'claude-vscode', gitBranch: 'main', sidechain: true }),
    rec(3 * HOUR_MS, { cacheRead: 1_000_000, cwd: 'S:\\Dev\\other', effort: 'xhigh', entrypoint: 'cli', model: 'claude-haiku-4-5', sessionId: 's2' }),
    rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
  ];

  describe('tiles', () => {
    it('sets the week against the weekly limit and the plan', () => {
      renderCosts(records);
      const [value, plan, ratio, conversations] = tiles();
      expect(value).toBe('API value$4542% of the weekly limit');
      expect(plan).toMatch(/^Subscription cost≈ \$\d{2,} days? of Pro$/);
      expect(ratio).toMatch(/^Value for the price[\d.]+×API value ÷ subscription cost$/);
      expect(conversations).toBe('Conversations23 messages');
    });

    it('never reads 100% of the weekly limit before the limit', () => {
      const { summary, view } = viewOver(inputOf(records, 99.6), WEEK);
      render(<Costs summary={summary} view={view} />, { wrapper: TipProvider });
      expect(tiles()[0]).toMatch(/99\.6% of the weekly limit$/);
    });

    it('gives the cost a day for a range that is not the current week', () => {
      renderCosts(records, ALL);
      expect(tiles()[0]).toBe('API value$65$7 a day');
    });

    it('leaves the plan name out of the subscription tile when the plan changed', () => {
      const { summary, view } = viewOver(inputOf(records), WEEK);
      const planCost = { ...view.history.planCost!, plan: undefined };
      render(<Costs summary={summary} view={{ ...view, history: { ...view.history, planCost } }} />);
      expect(tiles()[1]).toMatch(/^Subscription cost≈ \$\d+ days?$/);
    });

    it('breaks the subscription cost down per plan behind its info icon', () => {
      const { summary, view } = viewOver(inputOf(records), WEEK);
      const planCost = { ...view.history.planCost!, byPlan: [{ cost: 19.12, days: 29, plan: 'pro' as const }, { cost: 145.05, days: 44, plan: 'max5' as const }], plan: undefined };
      render(<Costs summary={summary} view={{ ...view, history: { ...view.history, planCost } }} />, { wrapper: TipProvider });
      expect(tipOf(screen.getByRole('button', { name: 'About subscription cost' }))).toBe('Pro: 29 days × $0.66 = $19.12\nMax: 44 days × $3.30 = $145.05');
    });

    it('gives the one plan its own line, from the real plan cost', () => {
      const { summary, view } = viewOver({ ...inputOf(records), now: Date.parse('2026-10-08T12:00:00Z'), records: [{ ...records[0]!, ts: '2026-10-08T10:00:00Z' }] }, WEEK);
      render(<Costs summary={summary} view={view} />, { wrapper: TipProvider });
      expect(tipOf(screen.getByRole('button', { name: 'About subscription cost' }))).toBe('Pro: 1 day × $0.66 = $0.66');
    });
  });

  describe('by project', () => {
    it('lists the projects with their cost, share, cache and active time', () => {
      renderCosts([...records, rec(HOUR_MS - 10 * 60_000, { sessionId: 's4' })]);
      expect(heads('By project')).toEqual(['Project', 'Cost by model', 'Cost', 'Share', 'Cache', 'Active time']);
      const rows = bodyRows('By project');
      expect(rows.map(row => row.querySelector('th')!.textContent)).toEqual(['app', 'other']);
      expect(rows[0]!.textContent).toBe('app$6092%0%10 min');
      expect(card('By project').textContent).toContain('2 projects');
      expect(tipOf(rows[0]!.querySelector('.cost-name')!)).toBe('s:\\Dev\\app');
    });

    it('follows the range picked', () => {
      renderCosts(records, ALL);
      expect(within(card('By project')).getByText('old')).toBeTruthy();
    });

    it('leaves out the cache column when every project reads the same', () => {
      renderCosts([records[0]!, records[1]!, rec(HOUR_MS, { cwd: 'S:\\Dev\\other', sessionId: 's2' })]);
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
      renderCosts(branched);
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
      renderCosts(branched);
      expect(within(card('By project')).queryByRole('button', { name: 'Branches of other' })).toBeNull();
    });

    it('starts open when the period has a single project', () => {
      renderCosts(branched.slice(0, 3));
      expect(names()).toEqual(['app', 'main', 'feat', 'No branch']);
    });

    it('starts over when the range changes, opening a period with a single project', () => {
      const several = viewOver(inputOf([...branched, rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', gitBranch: 'main', sessionId: 's4' })]), ALL);
      const { rerender } = render(<Costs summary={several.summary} view={several.view} />, { wrapper: TipProvider });
      fireEvent.click(within(card('By project')).getByRole('button', { name: 'Branches of app' }));
      fireEvent.click(within(card('By project')).getByRole('button', { name: 'Branches of app' }));
      expect(names()).toEqual(['app', 'old', 'other']);
      const single = viewOver(inputOf(branched.slice(0, 3)), WEEK);
      rerender(<Costs summary={single.summary} view={single.view} />);
      expect(names()).toEqual(['app', 'main', 'feat', 'No branch']);
    });
  });

  describe('by skill or command', () => {
    const skillRecords = [
      ...Array.from({ length: 10 }, (_, i) => rec(HOUR_MS + i * 60_000, { output: 100_000 * (10 - i), skill: `skill-${i}`, tools: {} })),
      rec(2 * HOUR_MS, { tools: {} }),
    ];

    it('lists the skills by cost, then the rest grouped and the cost under no skill, last and muted', () => {
      renderCosts(skillRecords);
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
      renderCosts([rec(HOUR_MS, { skill: '/commit', tools: {} })]);
      expect(card('By skill or command').textContent).toContain(`${formatTokens(1_000_000)} output tokens`);
      expect(tipOf(screen.getByRole('button', { name: 'About tokens and cost' }))).toContain('Tokens are output only.');
    });

    it('says so when no skill or command ran in the period', () => {
      renderCosts([rec(HOUR_MS, { tools: {} })]);
      expect(card('By skill or command').textContent).toContain('No skill or slash command in this period.');
      expect(within(card('By skill or command')).queryByRole('table')).toBeNull();
    });
  });

  describe('most expensive conversations', () => {
    it('lists them by title, falling back to project and branch', () => {
      renderCosts(records);
      const rows = bodyRows('Most expensive conversations');
      expect(rows[0]!.querySelector('th')!.textContent).toBe('Build the tab' + 'app · main');
      expect(rows[1]!.querySelector('th')!.textContent).toBe('other');
      expect(heads('Most expensive conversations')).toContain('Subagents');
    });

    it('gives each its active time, leaving out the pauses', () => {
      renderCosts([rec(3 * HOUR_MS), rec(3 * HOUR_MS - 10 * 60_000), rec(HOUR_MS)]);
      expect(heads('Most expensive conversations')).toContain('Active time');
      expect(bodyRows('Most expensive conversations')[0]!.querySelector('.cost-active')!.textContent).toBe('10 min');
    });

    it('leaves out the subagents column when none ran', () => {
      renderCosts([rec(HOUR_MS), rec(2 * HOUR_MS, { sessionId: 's2' })]);
      expect(heads('Most expensive conversations')).not.toContain('Subagents');
    });

    it('names the skills each conversation ran under its title, after where it ran', () => {
      renderCosts([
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
      renderCosts(many);
      const list = card('Most expensive conversations');
      expect(list.textContent).toContain('12 conversations');
      expect(bodyRows('Most expensive conversations')).toHaveLength(10);
      expect(list.textContent).toContain('1–10 of 12');
      fireEvent.click(within(list).getByRole('button', { name: 'Next page' }));
      expect(bodyRows('Most expensive conversations')).toHaveLength(2);
      expect(list.textContent).toContain('11–12 of 12');
    });

    it('has no pager for one page', () => {
      renderCosts(records);
      expect(within(card('Most expensive conversations')).queryByRole('navigation')).toBeNull();
    });
  });

  it('shows an empty state for a period without usage', () => {
    renderCosts([rec(10 * DAY_MS)]);
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'By project' })).toBeNull();
    expect(screen.queryByLabelText('Costs summary')).toBeNull();
  });
});
