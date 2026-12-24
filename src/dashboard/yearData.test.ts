import { describe, expect, it } from 'vitest';

import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { FoundKind, UserKind } from '@/core/year';
import type { Block } from '@/dashboard/yearData';

import { QUALITY_FORMAT } from '@/core/quality';
import { buildRanged } from '@/core/ranged';
import { yearRange } from '@/core/year';
import { formatInteger, formatTokenCount } from '@/dashboard/format';
import { yearChoice, yearFigures, yearImagesData } from '@/dashboard/yearData';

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

  it('says what earns the kind, the main one first', () => {
    const night = yearFigures(answerOf([rec('2026-12-09', { ts: '2026-12-09T02:00:00Z' })]), ctx)!;
    expect(night.kinds[0]).toMatchObject({ id: 'night-owl', name: 'Night owl', line: 'The best ideas come after midnight.', proof: { figure: '100%', words: 'of your tokens between 00:00 and 05:00' } });
    expect(figures.kinds[0]).toMatchObject({ id: 'nine-to-fiver' });
  });

  it('is absent for a year without a call', () => {
    expect(yearFigures(answerOf(records, 2024), ctx)).toBeUndefined();
    expect(yearImagesData(answerOf(records, 2024), ctx, false)).toBe('empty');
  });
});

describe('the kinds of a year', () => {
  const history = answerOf(records);
  const cards = (kinds: FoundKind[], usage: Partial<typeof history.usage> = {}) => yearFigures({ ...history, usage: { ...history.usage, ...usage }, year: { kinds, longestConversationMs: 0 } }, ctx)!.kinds;
  const drawingOf = (found: FoundKind, usage?: Partial<typeof history.usage>) => cards([found], usage)[0]!.proof!.drawing;
  const solid = (blocks: Block[]) => blocks.filter(block => !block.soft);
  /** Weekday-hour rows of `[bucket, tokens]`. */
  const hours = (...rows: [string, number][]) => ({ hours: rows.map(([bucket, input]) => ({ bucket, input })) });
  const projects = (...sizes: number[]) => ({ projectList: sizes.map((input, i) => ({ input, key: `p${i}` })), yearTotals: [{ input: sizes.reduce((sum, size) => sum + size, 0) }] });

  it('names an All-rounder by its line alone, and the kinds it nears "Almost"', () => {
    const [main, near] = cards([{ id: 'all-rounder', value: 0 }, { id: 'one-model', almost: true, value: 70 }]);
    expect(main).toEqual({ id: 'all-rounder', name: 'All-rounder', line: 'A bit of everything, at any hour.' });
    expect(near).toMatchObject({ name: 'Almost one-model fan', proof: { figure: '70%', words: 'of your tokens on Opus' } });
  });

  it('writes an "Almost" figure as the rest of the page writes that figure', () => {
    const figure = (found: FoundKind) => cards([found])[0]!.proof!.figure;
    expect(figure({ id: 'night-owl', almost: true, value: 24.6 })).toBe('25%');
    expect(figure({ id: 'night-owl', value: 25 })).toBe('25%');
    expect(figure({ id: 'juggler', almost: true, value: 9.5 })).toBe('10');
    expect(figure({ id: 'marathoner', almost: true, value: 7.99 })).toBe('8 h');
    expect(figure({ id: 'marathoner', value: 10.8 })).toBe('10.8 h');
    expect(figure({ id: 'explorer', value: 15 })).toBe('15');
  });

  it('draws the hours of a Night owl and an Early bird, theirs solid', () => {
    const usage = hours(['0-02', 10], ['1-06', 20], ['2-14', 40]);
    const night = drawingOf({ id: 'night-owl', value: 30 }, usage);
    expect(night.blocks).toHaveLength(24);
    expect(night.blocks[14]!.height).toBe(100);
    expect(night.blocks[2]!.height).toBe(25);
    expect(solid(night.blocks)).toEqual(night.blocks.slice(0, 5));
    expect(night.axis!.map(part => part.label)).toEqual(['00:00', '06:00', '12:00', '18:00']);
    const early = drawingOf({ id: 'early-bird', value: 30 }, usage);
    expect(solid(early.blocks)).toEqual(early.blocks.slice(5, 9));
  });

  it('draws the weekdays of each office hour solid for a Nine-to-fiver, under the weekend above them', () => {
    // At 10:00, 30 on a Monday and 10 on a Saturday; at 20:00, 20 on a Monday.
    const { blocks } = drawingOf({ id: 'nine-to-fiver', value: 50 }, hours(['0-10', 30], ['5-10', 10], ['0-20', 20]));
    expect(blocks).toHaveLength(24 + 9);
    expect(blocks[10]).toMatchObject({ height: 100, soft: true });
    expect(solid(blocks)).toHaveLength(9);
    expect(solid(blocks)[1]).toMatchObject({ height: 75, left: blocks[10]!.left });
    expect(solid(blocks).reduce((sum, block) => sum + block.height, 0)).toBe(75);
  });

  it('draws the weekdays of a Weekender, Monday first', () => {
    const { axis, blocks } = drawingOf({ id: 'weekender', value: 50 }, hours(['0-10', 10], ['5-10', 40], ['6-23', 20]));
    expect(blocks.map(block => block.height)).toEqual([25, 0, 0, 0, 0, 100, 50]);
    expect(solid(blocks)).toEqual(blocks.slice(5));
    expect(axis!.map(part => part.label)).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  });

  it('draws an Explorer\'s projects above 1 % of the tokens, largest first', () => {
    const { blocks } = drawingOf({ id: 'explorer', value: 2 }, projects(1, 33, 66));
    expect(blocks.map(block => block.height)).toEqual([100, 50]);
  });

  it.each<[UserKind, string, string]>([
    ['conductor', 'Subagents', 'Main conversation'],
    ['deep-thinker', 'Thinking', 'Answers and tool calls'],
    ['homebody', 'Largest project', 'All the others'],
    ['one-model', 'Opus', 'Others'],
  ])('splits a strip at the share of a %s', (id, part, rest) => {
    const { axis, blocks } = drawingOf({ id, value: 60 });
    expect(axis).toEqual([{ label: part, width: 60 }, { label: rest, width: 40 }]);
    expect(blocks).toMatchObject([{ left: 0, width: 59.75 }, { left: 60.25, soft: true, width: 39.75 }]);
    // Nothing left: the whole strip, with no gap.
    expect(drawingOf({ id, value: 100 }).blocks.map(block => block.width)).toEqual([100, 0]);
  });

  it('draws a block per hour of a Marathoner, the last one filled as far as it went', () => {
    const { blocks } = drawingOf({ id: 'marathoner', value: 10.8 });
    expect(blocks).toHaveLength(12);
    const [track, filled] = blocks.slice(10);
    expect(track!.soft).toBe(true);
    expect(filled!.width / track!.width).toBeCloseTo(0.8);
    expect(track!.left + track!.width).toBeCloseTo(100);
    const long = drawingOf({ id: 'marathoner', value: 100 }).blocks;
    expect(long).toHaveLength(40);
    expect(solid(long)).toHaveLength(40);
    expect(cards([{ id: 'marathoner', value: 100 }])[0]!.proof!.figure).toBe('100 h');
  });

  it('keeps a Marathoner\'s 40 blocks apart on the narrowest drawing', () => {
    const { blocks } = drawingOf({ id: 'marathoner', value: 100 });
    // 0.4 % of a phone's 330 px is over one pixel: a thinner gap can be lost, and the blocks run together.
    for (const [i, block] of blocks.slice(1).entries())
      expect(block.left - blocks[i]!.left - blocks[i]!.width).toBeGreaterThanOrEqual(0.399);
    expect(blocks.at(-1)!.left + blocks.at(-1)!.width).toBeCloseTo(100);
  });

  it('draws a block per conversation of a Juggler, ten a row or half of them, 40 at most', () => {
    const rows = (value: number) => {
      const { blocks } = drawingOf({ id: 'juggler', value });
      return [blocks.filter(block => block.bottom > 0).length, blocks.filter(block => block.bottom === 0).length];
    };
    expect(rows(8)).toEqual([8, 0]);
    expect(rows(19)).toEqual([10, 9]);
    expect(rows(31)).toEqual([16, 15]);
    expect(rows(120)).toEqual([20, 20]);
  });
});

/** The images of a year that has calls. */
function imagesOf(...args: Parameters<typeof yearImagesData>) {
  const images = yearImagesData(...args);
  if (typeof images === 'string')
    throw new Error(images);
  return images;
}

describe('yearImagesData', () => {
  const history = answerOf([rec('2026-09-28'), rec('2026-10-02', { cwd: 'S:\\Dev\\tool' }), rec('2026-12-09')]);

  it('draws the year of the page, naming its first day and the months after it', () => {
    const image = imagesOf(history, ctx, false).usage;
    expect(image).toMatchObject({ dates: 'since 28 Sept', from: '2026-09-28', title: '2026', to: '2026-12-09' });
    expect(image.axis.map(label => label.text)).toEqual(['28 Sept', 'Oct', 'Nov', 'Dec']);
    expect(image.figures.map(figure => figure.value)).toEqual([formatTokenCount(3_000_000), '3', '3']);
    expect(image.facts.map(fact => fact.label)).toEqual(['Longest streak', 'Top project', 'Kind of user']);
    expect(image.facts[1]!.value).toBe('app');
  });

  it('names a whole year by its months alone, and leaves the top project out with names hidden', () => {
    const { numbers, usage: whole } = imagesOf(answerOf([rec('2025-12-31'), rec('2026-03-05')]), ctx, true);
    expect(numbers.dates).toBe('2026');
    expect(whole).not.toHaveProperty('dates');
    expect(whole.axis[0]!.text).toBe('Jan');
    expect(whole.facts.map(fact => fact.label)).not.toContain('Top project');
  });

  it('gives the projects, the hours and the other figures of the page, each under the year and its first day', () => {
    const figures = yearFigures(history, ctx)!;
    const { hours, numbers, projects } = imagesOf(history, ctx, false);
    expect([hours, numbers, projects].map(({ dates, title }) => `${title}: ${dates}`)).toEqual(['Hours: 2026, since 28 Sept', 'Numbers: 2026, since 28 Sept', 'Top projects: 2026, since 28 Sept']);
    expect(projects.projects).toEqual(figures.projects);
    expect(hours.hours).toEqual(figures.hours);
    // The same figures in the image's own order.
    expect(numbers.numbers.map(({ value }) => value).toSorted()).toEqual(figures.facts.map(({ value }) => value).toSorted());
    expect(numbers.numbers.map(({ label }) => label)).toEqual(['at API prices', 'prompts', 'active', 'longest conversation', 'tool calls', 'cache hit', 'lines added', 'lines removed']);
  });

  it('numbers the projects by rank with names hidden', () => {
    expect(imagesOf(history, ctx, true).projects.projects.map(({ name, total }) => [name, total])).toEqual([['Project 1', formatTokenCount(2_000_000)], ['Project 2', formatTokenCount(1_000_000)]]);
  });

  it('says what earns each kind to others, not to the user', () => {
    const history = answerOf([rec('2026-12-09', { ts: '2026-12-09T02:00:00Z' })]);
    const { kind } = imagesOf(history, ctx, false);
    expect(kind).toMatchObject({ dates: '2026, since 9 Dec', title: 'Kind of user' });
    expect(kind.kinds.map(found => found.id)).toEqual(yearFigures(history, ctx)!.kinds.map(found => found.id));
    expect(kind.kinds[0]).toMatchObject({ name: 'Night owl', proof: { figure: '100%', words: 'of the tokens between 00:00 and 05:00' } });
  });
});
