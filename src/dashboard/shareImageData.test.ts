import { describe, expect, it } from 'vitest';

import type { PresetId, RangeChoice } from '@/core/range';
import type { SummaryInput } from '@/core/summary';
import type { UsageRecord } from '@/core/types';
import type { UsageFilter } from '@/core/usageQuery';
import type { ShareImageData, ShareImageSource } from '@/dashboard/shareImageData';
import type { PickedFilters } from '@/dashboard/tabs';

import { dayKey } from '@/core/aggregate';
import { resolveRange } from '@/core/range';
import { buildRanged } from '@/core/ranged';
import { buildSummary } from '@/core/summary';
import { activityStats } from '@/dashboard/activityData';
import { formatDayCount, formatInteger } from '@/dashboard/format';
import { rangeContext } from '@/dashboard/history';
import { shareImageData } from '@/dashboard/shareImageData';
import { tokensTiles } from '@/dashboard/tokensData';
import { formatAmount } from '@/dashboard/usageData';

/** Wednesday 9 Dec 2026. */
const NOW = Date.parse('2026-12-09T12:00:00Z');
const APP = 'S:\\Dev\\secret-app';
const TOOL = 'S:\\Dev\\secret-tool';

let serial = 0;
function rec(day: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  serial++;
  return { cacheRead: 600_000, cacheWrite1h: 0, cacheWrite5m: 200_000, cwd: APP, input: 100_000, key: `k${serial}`, model: 'claude-opus-5-5', output: 100_000, project: 'p', sessionId: `s-${day}`, ts: `${day}T10:00:00Z`, ...extra };
}

/** `count` days from `first`. */
const daysFrom = (first: string, count: number) => Array.from({ length: count }, (_, i) => new Date(Date.parse(`${first}T12:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

const input: SummaryInput = {
  endpointEnabled: false,
  events: [],
  limitThreshold: 95,
  now: NOW,
  planHistory: [],
  snapshots: [],
  timeZone: 'UTC',
  titles: {},
  records: [
    // A run of 6 days in September, the longest.
    ...daysFrom('2026-09-10', 6).map(day => rec(day)),
    // 4 days to today.
    ...daysFrom('2026-12-06', 4).map(day => rec(day)),
    rec('2026-11-20', { cacheRead: 9_000_000, cwd: TOOL, gitBranch: 'secret-branch', model: 'claude-sonnet-5-5' }),
    rec('2026-11-25', { cacheRead: 0, cacheWrite5m: 0, input: 1000, model: 'claude-haiku-5-5', output: 1000 }),
  ],
};

const ctx = rangeContext({ ...buildSummary(input), status: {} });

const preset = (id: PresetId, back = 0): RangeChoice => ({ back, kind: 'preset', preset: id });

const filterOf = ({ unit: _unit, ...filter }: PickedFilters): UsageFilter => filter;

function source(choice: RangeChoice, { filters = {}, ...extra }: Partial<ShareImageSource> = {}): ShareImageSource {
  const history = buildRanged(input, resolveRange(choice, ctx), filterOf(filters), { view: 'share' });
  return { choice, ctx, filters, hidden: false, history, ...extra };
}

function imageOf(choice: RangeChoice, extra?: Partial<ShareImageSource>): ShareImageData {
  const image = shareImageData(source(choice, extra));
  if (typeof image === 'string')
    throw new Error(image);
  return image;
}

describe('shareImageData', () => {
  it.each<[string, RangeChoice, PickedFilters]>([
    ['the last 4 weeks', preset('4weeks'), {}],
    ['a past range', { from: '2026-09-01', kind: 'custom', to: '2026-09-30' }, {}],
    ['the last 3 months in API dollars', preset('3months'), { unit: 'usd' }],
    ['a model filter', preset('3months'), { models: ['claude-sonnet-5-5'] }],
  ])('shows the figures of Tokens and Activity over %s', (_, choice, filters) => {
    const range = resolveRange(choice, ctx);
    const tokens = buildRanged(input, range, filterOf(filters), { view: 'tokens' });
    const activity = buildRanged(input, range, filterOf(filters), { view: 'activity' });
    const metric = filters.unit === 'usd' ? 'cost' : 'tokens';
    const tiles = new Map(tokensTiles({ ctx, metric, range, usage: tokens.usage }).map(tile => [tile.id, tile.value!]));
    const amount = tiles.get('input')! + tiles.get('output')! + tiles.get('cacheRead')! + tiles.get('cacheWrite')!;
    const stats = activityStats(activity.usage.days!, [], range, ctx, metric, activity.blockedDays);
    const streak = stats.current ?? stats.longest!;

    const image = imageOf(choice, { filters });

    expect(image.figures.map(figure => figure.value)).toEqual([formatAmount(metric)(amount), formatInteger(tiles.get('conversations')!), formatInteger(stats.activeDays)]);
    expect(image.facts[0]).toEqual({ label: stats.current ? 'Current streak' : 'Longest streak', value: formatDayCount(streak.days) });
    // Over 62 days the bars are weekly windows, so the chart names a week, not Activity's busiest day.
    if (tokens.usage.chartByDay)
      expect(image.peak!.text).toContain(formatAmount(metric)(stats.busiestDay!.amount));
  });

  it('shows the longest streak once none reaches today', () => {
    expect(imageOf(preset('4weeks')).facts[0]).toEqual({ label: 'Current streak', value: '4 days' });
    expect(imageOf(preset('3months'), { filters: { models: ['claude-sonnet-5-5'] } }).facts[0]).toEqual({ label: 'Longest streak', value: '1 day' });
  });

  it('counts a day the weekly limit took in the streak', () => {
    // A call on 4 Dec, then the limit is hit that evening: 5 Dec has no call and could have none.
    const events: SummaryInput['events'] = [{ key: 'hit', kind: 'limit', limitType: 'seven_day', resetsAt: '2026-12-06T09:00:00Z', ts: '2026-12-04T23:00:00Z' }];
    const history = buildRanged({ ...input, events, records: [...input.records, rec('2026-12-04')] }, resolveRange(preset('4weeks'), ctx), undefined, { view: 'share' });
    expect(imageOf(preset('4weeks'), { history }).facts[0]).toEqual({ label: 'Current streak', value: '6 days' });
  });

  it('has a bar per day up to today, stacked by model from the one used most, with the busiest named', () => {
    const image = imageOf(preset('4weeks'));
    expect(image.title).toBe('Last 4 weeks');
    expect(image.models.map(model => model.name)).toEqual(['Sonnet', 'Opus', 'Haiku']);
    expect(image.models.map(model => model.share)).toEqual([expect.stringMatching(/^\d+%$/), expect.stringMatching(/^\d+%$/), '<1%']);
    const range = resolveRange(preset('4weeks'), ctx);
    const first = dayKey(range.from, 'UTC');
    expect(image.bars).toHaveLength((Date.parse('2026-12-09T00:00:00Z') - Date.parse(`${first}T00:00:00Z`)) / 86_400_000 + 1);
    expect(image.peak).toEqual({ bar: (Date.parse('2026-11-20T00:00:00Z') - Date.parse(`${first}T00:00:00Z`)) / 86_400_000, text: 'Fri 20 Nov, 9.40m' });
    expect(image.axis.map(label => label.bar)).toEqual([0, image.bars.length]);
    expect(image.axis.at(-1)!.text).toBe('9 Dec');
  });

  it('has a bar per weekly window for a period over 62 days, and names the busiest week', () => {
    const image = imageOf(preset('3months'));
    expect(image.bars.length).toBeLessThan(20);
    expect(image.peak!.text).toMatch(/^Week of \d+ \w+, /);
  });

  it('stops the dates of a running period at today', () => {
    const image = imageOf(preset('4weeks'));
    expect(image.to).toBe('2026-12-09');
    expect(image.dates).toMatch(/9 Dec 2026$/);
    expect(image.axis.at(-1)?.text).toBe('9 Dec');
  });

  it('names a period that is no longer the last one by its dates', () => {
    const image = imageOf(preset('week', 1));
    expect(image.title).toMatch(/^\d+ \w+ – \d+ \w+ 2026$/);
    expect(image.dates).toBeUndefined();
    expect(imageOf(preset('week')).dates).toMatch(/2026$/);
  });

  const rows = buildRanged(input, resolveRange(preset('3months'), ctx), undefined, { view: 'share' }).usage;
  const toolKey = rows.byProject!.find(row => row.name === 'secret-tool')!.key!;
  const branchKey = rows.byBranch!.find(row => row.name === 'secret-branch')!.key!;
  const picked: PickedFilters = { models: ['claude-sonnet-5-5'], projects: [toolKey] };

  it('names the picked values and the top project, which a picked project already names', () => {
    expect(imageOf(preset('3months')).facts[1]).toEqual({ label: 'Top project', value: 'secret-app' });
    // A model picked leaves the top project: only a project names it.
    expect(imageOf(preset('3months'), { filters: { models: ['claude-sonnet-5-5'] } }).facts[1]).toEqual({ label: 'Top project', value: 'secret-tool' });
    const filtered = imageOf(preset('3months'), { filters: picked });
    expect(filtered.picked).toBe('secret-tool, Sonnet 5.5');
    expect(filtered.facts).toHaveLength(1);
  });

  it('counts a picked value whose name it cannot know, and names it once seen', () => {
    const filters: PickedFilters = { projects: [toolKey, 'gone'] };
    expect(imageOf(preset('3months'), { filters }).picked).toBe('secret-tool, +1');
    expect(imageOf(preset('3months'), { filters, seen: new Map([['gone', { name: 'old-app' }]]) }).picked).toBe('secret-tool, old-app');
  });

  it('names two values of a filter, then counts the rest', () => {
    const filters: PickedFilters = { models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] };
    expect(imageOf(preset('3months'), { filters }).picked).toBe('Opus 5.5, Sonnet 5.5, +1');
  });

  it('names a branch of two projects once and counts the other', () => {
    const history = source(preset('3months')).history;
    const byBranch = ['a', 'b'].map(key => ({ ...history.usage.byBranch![0]!, name: 'main', key }));
    const image = shareImageData({ ...source(preset('3months'), { filters: { branches: ['a', 'b'] } }), history: { ...history, usage: { ...history.usage, byBranch } } });
    expect((image as ShareImageData).picked).toBe('main, +1');
  });

  it('words what is picked a second time with projects and branches counted, for a line too long', () => {
    const image = imageOf(preset('3months'), { filters: { ...picked, branches: [branchKey] } });
    expect(image.picked).toBe('secret-tool, Sonnet 5.5, secret-branch');
    expect(image.pickedCounted).toBe('1 project, Sonnet 5.5, 1 branch');
  });

  it('leaves the top project out and counts the picked projects and branches with names hidden', () => {
    expect(imageOf(preset('3months'), { hidden: true }).facts).toHaveLength(1);
    const image = imageOf(preset('3months'), { filters: { branches: [branchKey], projects: [toolKey] }, hidden: true, seen: new Map([[branchKey, { name: 'secret-branch' }]]) });
    expect(image.picked).toBe('1 project, 1 branch');
    expect(JSON.stringify(image)).not.toContain('secret');
    // A picked value without a call in the period is counted too.
    expect(imageOf(preset('3months'), { filters: { projects: [toolKey, 'gone'] }, hidden: true }).picked).toBe('2 projects');
  });

  it('says why there is no image', () => {
    expect(shareImageData(source({ from: '2026-01-01', kind: 'custom', to: '2026-01-31' }))).toBe('empty');
    expect(shareImageData(source(preset('4weeks'), { filters: { projects: ['nothing'] } }))).toBe('nomatch');
  });
});
