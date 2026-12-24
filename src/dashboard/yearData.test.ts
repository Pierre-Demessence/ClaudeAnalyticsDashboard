import { describe, expect, it } from 'vitest';

import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';

import { QUALITY_FORMAT } from '@/core/quality';
import { buildRanged } from '@/core/ranged';
import { yearRange } from '@/core/year';
import { formatInteger, formatTokenCount } from '@/dashboard/format';
import { yearChoice, yearFigures, yearImageData } from '@/dashboard/yearData';

/** Wednesday 9 Dec 2026. */
const NOW = Date.parse('2026-12-09T12:00:00Z');
const ctx = { now: NOW, timeZone: 'UTC' };

let serial = 0;
function rec(day: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  serial++;
  return { cacheRead: 600_000, cacheWrite1h: 0, cacheWrite5m: 200_000, cwd: 'S:\\Dev\\app', format: QUALITY_FORMAT, input: 100_000, key: `k${serial}`, linesAdded: 2, linesRemoved: 1, model: 'claude-opus-5-5', output: 100_000, project: 'p', promptId: `p${serial}`, sessionId: `s-${day}`, tools: { Read: 3 }, ts: `${day}T10:00:00Z`, ...extra };
}

function inputOf(records: UsageRecord[]): SummaryInput {
  return { endpointEnabled: false, events: [], limitThreshold: 95, now: NOW, planHistory: [], records, snapshots: [], timeZone: 'UTC', titles: {} };
}

const answerOf = (records: UsageRecord[], year = 2026) => buildRanged(inputOf(records), yearRange(year, ctx), undefined, { view: 'year' });

const records = [
  // A run of 3 days over New Year: 1 of them in 2025.
  rec('2025-12-31'),
  rec('2026-01-01'),
  rec('2026-01-02', { cwd: 'S:\\Dev\\tool', model: 'claude-sonnet-5-5' }),
  rec('2026-03-05', { cacheRead: 9_000_000, cwd: 'S:\\Dev\\site' }),
  rec('2026-12-08', { cwd: 'S:\\Dev\\tool' }),
  rec('2026-12-09', { cacheRead: 0, cwd: 'S:\\Dev\\other' }),
];

describe('yearChoice', () => {
  const days = ['2025-09-28', '2026-03-05'];

  it('shows the year asked, else the one the review opens on, and says when its data starts late', () => {
    expect(yearChoice(days, ctx)).toEqual({ empty: false, year: 2026, years: [2025, 2026] });
    expect(yearChoice(days, ctx, 2025)).toEqual({ empty: false, since: '28 Sept', year: 2025, years: [2025, 2026] });
    expect(yearChoice(['2025-01-01'], ctx, 2025)).not.toHaveProperty('since');
    expect(yearChoice(days, ctx, 2024)).toEqual({ empty: true, year: 2024, years: [2025, 2026] });
  });

  it('has no year without any call', () => {
    expect(yearChoice([], ctx, 2025)).toEqual({ empty: false, years: [] });
  });
});

describe('yearFigures', () => {
  const history = answerOf(records);
  const figures = yearFigures(history, ctx)!;
  const range = yearRange(2026, ctx);

  it('has the figures of the usage views over the same dates', () => {
    const tokens = buildRanged(inputOf(records), range, undefined, { view: 'tokens' }).usage.totals![0]!;
    expect(figures.tokens).toBe(tokens.cacheRead! + tokens.cacheWrite! + tokens.input! + tokens.output!);
    expect(figures.conversations).toBe(tokens.conversations);
    expect(figures.activeDays).toBe(5);
    expect(figures.peak).toEqual({ bar: figures.bars.length - 280, text: expect.stringContaining('Thu 5 Mar, ') });
    expect(figures.facts.map(fact => fact.label)).toEqual(['at API prices', 'prompts', 'active', 'in the longest conversation', 'tool calls', 'lines added', 'lines removed', 'cache hit']);
    expect(figures.facts[1]!.value).toBe(formatInteger(tokens.prompts!));
    expect(figures.facts[4]!.value).toBe('15');
    expect(figures.hours[10]).toBe(figures.tokens);
    expect(figures.months.map(month => month.name)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']);
    expect(figures.months[2]!.total).toBe(formatTokenCount(9_400_000));
  });

  it('lists the three largest projects, with their share of the year', () => {
    expect(figures.projects.map(project => project.name)).toEqual(['site', 'tool', 'app']);
    expect(figures.projects[0]).toMatchObject({ share: '73%', width: 1 });
  });

  it('cuts the streak at both ends of the year, and counts a blocked day', () => {
    // The latest of the two runs of 2 days; the one over New Year would have 3.
    expect(figures.streak).toEqual({ bar: 341, days: 2 });
    const blocked = { ...history, blockedDays: [{ day: '2026-01-03', until: '2026-01-05T00:00:00Z' }] };
    expect(yearFigures(blocked, ctx)!.streak).toEqual({ bar: 0, days: 3 });
    // A day of 2025 counts in 2025 alone, and so does a blocked one of 2026.
    const before = answerOf(records, 2025);
    expect(yearFigures(before, ctx)!.streak!.days).toBe(1);
    expect(yearFigures({ ...before, blockedDays: [{ day: '2026-01-01', until: '2026-01-02T00:00:00Z' }] }, ctx)!.streak!.days).toBe(1);
  });

  it('starts its charts at the first stored day, and stops them today', () => {
    expect([figures.from, figures.to, figures.bars.length]).toEqual(['2026-01-01', '2026-12-09', 343]);
    const late = yearFigures(answerOf([rec('2026-09-28'), rec('2026-12-09')]), ctx)!;
    expect([late.from, late.bars.length, late.months[0]!.name]).toEqual(['2026-09-28', 73, 'Sept']);
  });

  it.each<[string, number, string]>([
    ['1 call in 100 lacks them', 99, '—'],
    ['fewer lack them', 100, '200'],
  ])('reads prompts and lines from the quality fields: %s', (_, covered, lines) => {
    const calls = [...Array.from({ length: covered }, () => rec('2026-12-09')), rec('2026-12-09', { format: undefined, linesAdded: undefined, linesRemoved: undefined, promptId: undefined })];
    const facts = yearFigures(answerOf(calls), ctx)!.facts;
    expect(facts[5]!.value).toBe(lines);
    expect(facts[1]!.value).toBe(lines === '—' ? '—' : '100');
    expect(facts[6]!.value).toBe(lines === '—' ? '—' : '100');
  });

  it('says what earns the kind, and marks the hours that make it', () => {
    const night = yearFigures(answerOf([rec('2026-12-09', { ts: '2026-12-09T02:00:00Z' })]), ctx)!;
    expect(night.kind).toEqual({ id: 'night-owl', label: 'Night owl', why: '100% of your tokens between 00:00 and 05:00' });
    expect(night.marked).toEqual([0, 5]);
    expect(figures.kind).toMatchObject({ id: 'one-model' });
    expect(figures).not.toHaveProperty('marked');
  });

  it('is absent for a year without a call', () => {
    expect(yearFigures(answerOf(records, 2024), ctx)).toBeUndefined();
    expect(yearImageData(answerOf(records, 2024), ctx, false)).toBe('empty');
  });
});

describe('yearImageData', () => {
  const history = answerOf([rec('2026-09-28'), rec('2026-10-02', { cwd: 'S:\\Dev\\tool' }), rec('2026-12-09')]);

  it('draws the year of the page, naming its first day and the months after it', () => {
    const image = yearImageData(history, ctx, false);
    expect(image).toMatchObject({ dates: 'since 28 Sept', from: '2026-09-28', title: '2026', to: '2026-12-09' });
    if (typeof image === 'string')
      return;
    expect(image.axis.map(label => label.text)).toEqual(['28 Sept', 'Oct', 'Nov', 'Dec']);
    expect(image.figures.map(figure => figure.value)).toEqual([formatTokenCount(3_000_000), '3', '3']);
    expect(image.facts.map(fact => fact.label)).toEqual(['Longest streak', 'Top project', 'Kind of user']);
    expect(image.facts[1]!.value).toBe('app');
  });

  it('names a whole year by its months alone, and leaves the top project out with names hidden', () => {
    const whole = yearImageData(answerOf([rec('2025-12-31'), rec('2026-03-05')]), ctx, true);
    if (typeof whole === 'string')
      throw new Error(whole);
    expect(whole).not.toHaveProperty('dates');
    expect(whole.axis[0]!.text).toBe('Jan');
    expect(whole.facts.map(fact => fact.label)).not.toContain('Top project');
  });
});
