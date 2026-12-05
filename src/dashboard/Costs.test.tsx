import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { SummaryInput } from '@/core/summary';
import type { PlanPeriod, UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { buildSummary } from '@/core/summary';
import { Costs } from '@/dashboard/Costs';
import { formatTokens } from '@/dashboard/format';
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

function inputOf(records: UsageRecord[], subscriptionStart?: number, planHistory: PlanPeriod[] = []): SummaryInput {
  const resetsAt = new Date(NOW + 3 * DAY_MS).toISOString();
  return {
    endpointEnabled: true,
    now: NOW,
    planHistory,
    records,
    snapshots: [{ source: 'endpoint', ts: new Date(NOW - 10 * 60_000).toISOString(), weekly: 42, weeklyResetsAt: resetsAt }],
    subscriptionStart,
    timeZone: 'UTC',
    titles: { s1: { title: 'Build the tab' } },
  };
}

const summary = (records: UsageRecord[], subscriptionStart?: number, planHistory: PlanPeriod[] = []): Summary => ({ ...buildSummary(inputOf(records, subscriptionStart, planHistory)), status: {} });

const card = (name: string) => screen.getByRole('heading', { name }).closest('section')!;

describe('costs tab', () => {
  afterEach(cleanup);

  const records = [
    rec(HOUR_MS, { effort: 'high', entrypoint: 'claude-vscode', gitBranch: 'main', thinking: 250_000 }),
    rec(2 * HOUR_MS, { agentType: 'Explore', entrypoint: 'claude-vscode', gitBranch: 'main', sidechain: true }),
    rec(3 * HOUR_MS, { cwd: 'S:\\Dev\\other', effort: 'xhigh', entrypoint: 'cli', model: 'claude-haiku-4-5', sessionId: 's2' }),
    rec(10 * DAY_MS, { cwd: 'S:\\Dev\\old', sessionId: 's3' }),
  ];

  it('shows the total and its share of the weekly limit for this week', () => {
    render(<Costs summary={summary(records)} />, { wrapper: TipProvider });
    expect(screen.getByText(/^Total/).textContent).toBe('Total $45 · 42% of the weekly limit');
    const projects = within(card('By project')).getAllByRole('row').slice(1);
    expect(projects.map(row => row.querySelector('th')!.textContent)).toEqual(['app', 'other']);
    expect(tipOf(projects[0]!.querySelector('th')!)).toBe('s:\\Dev\\app');
  });

  it('follows the range picked, without the weekly limit beyond the current week', () => {
    const { summary: data, view } = viewOver(inputOf(records), { back: 0, kind: 'preset', preset: 'all' });
    render(<Costs summary={data} view={view} />);
    expect(screen.getByText(/^Total/).textContent).toBe('Total $65');
    expect(within(card('By project')).getByText('old')).toBeTruthy();
  });

  it('keeps the weekly limit for the current week picked as a preset', () => {
    const { summary: data, view } = viewOver(inputOf(records), { back: 0, kind: 'preset', preset: 'week' });
    render(<Costs summary={data} view={view} />);
    expect(screen.getByText(/^Total/).textContent).toBe('Total $45 · 42% of the weekly limit');
  });

  it('splits cost and output tokens by skill, with the rest under No skill', () => {
    const outputRecords = [
      rec(HOUR_MS, { skill: '/commit', thinking: 400_000, tools: { Bash: 1, Read: 1 } }),
      rec(2 * HOUR_MS, { tools: {} }),
      rec(3 * HOUR_MS, { skill: 'superpowers:brainstorming', thinking: 100_000 }),
    ];
    render(<Costs summary={summary(outputRecords)} />, { wrapper: TipProvider });
    const rows = within(card('By skill or command')).getAllByRole('row').slice(1).map(row => row.textContent);
    expect(rows).toEqual([
      'No skill' + 'no skill active' + `${formatTokens(1_000_000)}$2033%`,
      '/commit' + 'slash command' + `${formatTokens(1_000_000)}$2033%`,
      'superpowers:brainstorming' + 'skill' + `${formatTokens(1_000_000)}$2033%`,
      `All messages${formatTokens(3_000_000)}$60100%`,
    ]);
    expect(tipOf(screen.getByRole('button', { name: 'About tokens and cost' }))).toBe('Cost includes input and cache; tokens are output only.');
  });

  it('says so when no skill or command ran in the period', () => {
    render(<Costs summary={summary([rec(HOUR_MS, { tools: {} })])} />, { wrapper: TipProvider });
    expect(card('By skill or command').textContent).toContain('No skill or slash command in this period.');
  });

  it('lists conversations by title, falling back to project and branch', () => {
    render(<Costs summary={summary(records)} />, { wrapper: TipProvider });
    const rows = within(card('Most expensive conversations')).getAllByRole('row').slice(1);
    expect(rows[0]!.textContent).toContain('Build the tab');
    expect(rows[0]!.textContent).toContain('app · main');
    expect(rows[1]!.querySelector('th')!.textContent).toBe('other');
  });

  it('shows an empty state for a period without usage', () => {
    render(<Costs summary={summary([rec(10 * DAY_MS)])} />);
    expect(screen.getByText('No usage in this period.')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'By project' })).toBeNull();
  });

  it('sets the subscription against the API value, over 4 weeks or all time', () => {
    render(<Costs summary={summary([rec(60 * DAY_MS), rec(10 * DAY_MS)])} />);
    const value = card('Subscription vs API prices');
    const figures = () => [...value.querySelectorAll('.stats div')].map(div => div.textContent);
    expect(figures()).toEqual(['Subscription$18', 'API value$20', 'Saved$28% below API']);
    fireEvent.click(within(value).getByRole('button', { name: 'All time' }));
    expect(figures()).toEqual(['Subscription$39', 'API value$40', 'Saved$11% below API']);
  });

  it('charges the whole billing cycle when the subscription start is known', () => {
    render(<Costs summary={summary([rec(9 * DAY_MS), rec(8 * DAY_MS)], NOW - 10 * DAY_MS)} />);
    const value = card('Subscription vs API prices');
    expect(within(value).getByRole('button', { name: 'This billing cycle' }).getAttribute('aria-pressed')).toBe('true');
    expect([...value.querySelectorAll('.stats div')].map(div => div.textContent)).toEqual(['Subscription$20', 'API value$40', 'Saved$2050% below API']);
  });

  it('takes the credit for the unused plan off an upgrade', () => {
    const planHistory: PlanPeriod[] = [
      { from: new Date(NOW - 40 * DAY_MS).toISOString(), plan: 'pro', source: 'manual' },
      { from: new Date(NOW - 5 * DAY_MS).toISOString(), plan: 'max5', source: 'manual' },
    ];
    render(<Costs summary={summary([rec(9 * DAY_MS), rec(2 * DAY_MS)], NOW - 10 * DAY_MS, planHistory)} />);
    const subscription = card('Subscription vs API prices').querySelector('.stats div')!;
    expect(subscription.textContent).toMatch(/^Subscription\$\d+after \$\d+ credit for unused Pro$/);
  });

  it('opens on all time when the last 4 weeks had no usage', () => {
    render(<Costs summary={summary([rec(60 * DAY_MS)])} />);
    expect(within(card('Subscription vs API prices')).getByRole('button', { name: 'All time' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('says so when the plan cost more than the usage', () => {
    render(<Costs summary={summary([rec(10 * DAY_MS, { output: 10_000 })])} />);
    expect(within(card('Subscription vs API prices')).getByText(/% above API$/)).toBeTruthy();
  });

  it('has no value card without usage', () => {
    render(<Costs summary={summary([])} />);
    expect(screen.queryByRole('heading', { name: 'Subscription vs API prices' })).toBeNull();
  });
});
