import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { DAY_MS } from './calibration.ts';
import { createRecordIndex } from './recordIndex.ts';
import { runNamedQueries } from './usageQueries.ts';

const START = Date.parse('2026-10-01T12:00:00Z');

function rec(ts: number, model: string): UsageRecord {
  return { cacheRead: 5, cacheWrite1h: 0, cacheWrite5m: 3, cwd: 'S:\\Dev\\app', input: 2, key: `${ts}${model}`, model, output: 7, project: 'p', ts: new Date(ts).toISOString() };
}

const index = createRecordIndex([rec(START, 'claude-opus-5-5'), rec(START + 60_000, 'claude-sonnet-5-5'), rec(START + 2 * DAY_MS, 'claude-opus-5-5')]);
const ctx = { resets: [], timeZone: 'UTC', titles: {} };

const TOKENS = { view: 'tokens' } as const;

describe('runNamedQueries', () => {
  const short = { from: START - DAY_MS, to: START + 5 * DAY_MS };
  const long = { from: START - 100 * DAY_MS, to: START + DAY_MS };
  const before = { from: START - 2 * DAY_MS, to: START - DAY_MS };

  it('answers the chart per model for the days and the weeks of a short range', () => {
    const answers = runNamedQueries(index, short, ctx, undefined, TOKENS);
    expect(answers.chartByDay!.map(row => [row.bucket, row.key, row.calls])).toEqual([
      ['2026-10-01', 'claude-opus-5-5', 1],
      ['2026-10-01', 'claude-sonnet-5-5', 1],
      ['2026-10-03', 'claude-opus-5-5', 1],
    ]);
    expect(answers.chartByDay![0]).toMatchObject({ cacheRead: 5, cacheWrite: 3, input: 2, output: 7 });
    expect(answers.chartByWeek!.reduce((sum, row) => sum + row.calls!, 0)).toBe(3);
  });

  it('narrows the answers to the filter, and gives empty ones for a value matching nothing', () => {
    const range = { from: START - DAY_MS, to: START + 5 * DAY_MS };
    const opus = runNamedQueries(index, range, ctx, { models: ['claude-opus-5-5'] }, TOKENS);
    expect(opus.chartByDay!.map(row => [row.bucket, row.key, row.calls])).toEqual([['2026-10-01', 'claude-opus-5-5', 1], ['2026-10-03', 'claude-opus-5-5', 1]]);
    expect(opus.chartByWeek!.reduce((sum, row) => sum + row.calls!, 0)).toBe(2);
    const nothing = runNamedQueries(index, range, ctx, { projects: ['nothing'] }, { previous: before, view: 'tokens' });
    for (const name of ['chartByDay', 'chartByWeek', 'totals', 'previousTotals', 'tilesByDay', 'byBranch', 'byEntrypoint', 'byProject', 'byVersion'] as const)
      expect(nothing[name], name).toEqual([]);
  });

  it('offers every value of the range to the filters, whatever is picked', () => {
    const answers = runNamedQueries(index, short, ctx, { models: ['claude-sonnet-5-5'] }, TOKENS);
    expect(answers.modelOptions!.map(row => [row.key, row.input, row.output, row.cacheRead, row.cacheWrite])).toEqual([['claude-opus-5-5', 4, 14, 10, 6], ['claude-sonnet-5-5', 2, 7, 5, 3]]);
    expect(answers.projectOptions!.map(row => [row.name, row.input])).toEqual([['app', 6]]);
    // No call has a branch: one row without a name, which is no option.
    expect(answers.branchOptions).toEqual([{ cacheRead: 15, cacheWrite: 9, input: 6, key: '', output: 21 }]);
    expect(runNamedQueries(index, short, ctx, { models: ['claude-sonnet-5-5'] }, { view: 'activity' }).modelOptions).toEqual(answers.modelOptions);
  });

  it('splits each ranking row by model', () => {
    const answers = runNamedQueries(index, short, ctx, undefined, TOKENS);
    expect(answers.byProject!.map(row => [row.name, row.splitKey, row.calls])).toEqual([['app', 'claude-opus-5-5', 2], ['app', 'claude-sonnet-5-5', 1]]);
    expect(answers.byVersion!.map(row => [row.key, row.splitKey, row.calls])).toEqual([['', 'claude-opus-5-5', 2], ['', 'claude-sonnet-5-5', 1]]);
  });

  it('answers the queries of the view asked alone, the period before when one is given', () => {
    const tokens = runNamedQueries(index, short, ctx, undefined, TOKENS);
    expect(Object.keys(tokens).sort()).toEqual(['branchOptions', 'byBranch', 'byEntrypoint', 'byProject', 'byVersion', 'chartByDay', 'chartByWeek', 'modelOptions', 'projectOptions', 'tilesByDay', 'totals']);
    const activity = runNamedQueries(index, short, ctx, undefined, { previous: before, view: 'activity' });
    expect(Object.keys(activity).sort()).toEqual(['branchOptions', 'days', 'hours', 'modelOptions', 'projectOptions']);
    const previous = { from: START + 2 * DAY_MS, to: START + 3 * DAY_MS };
    expect(runNamedQueries(index, short, ctx, undefined, { previous, view: 'tokens' }).previousTotals![0]!.calls).toBe(1);
    expect(runNamedQueries(index, short, ctx, undefined, { view: 'tokens' })).not.toHaveProperty('previousTotals');
  });

  it('answers only the queries no view claims when none is named', () => {
    expect(runNamedQueries(index, short, ctx)).toEqual({});
    const queries = {
      free: { query: { measures: ['calls'] } },
      owned: { query: { measures: ['calls'] }, views: ['tokens'] },
    } as const;
    expect(Object.keys(runNamedQueries(index, short, ctx, undefined, { queries }))).toEqual(['free']);
  });

  it('gives a sparkline per day up to 62 days, per week past that', () => {
    expect(runNamedQueries(index, short, ctx, undefined, TOKENS)).not.toHaveProperty('tilesByWeek');
    const answers = runNamedQueries(index, long, ctx, undefined, TOKENS);
    expect(answers).not.toHaveProperty('tilesByDay');
    expect(answers.tilesByWeek!.length).toBeGreaterThan(0);
  });

  it('reads the calendar days from every stored day, under the filter', () => {
    const answers = runNamedQueries(index, { from: START + 2 * DAY_MS, to: START + 3 * DAY_MS }, ctx, { models: ['claude-opus-5-5'] }, { view: 'activity' });
    expect(answers.days!.map(row => [row.bucket, row.calls, row.input])).toEqual([['2026-10-01', 1, 2], ['2026-10-03', 1, 2]]);
    expect(answers.hours!.map(row => [row.bucket, row.output])).toEqual([['5-12', 7]]);
  });

  it('gives the hour grid the whole local days of the range, as the calendar counts them', () => {
    // From the middle of 1 Oct to the middle of 3 Oct: the calls earlier and later on those days count.
    const answers = runNamedQueries(index, { from: START + 3_600_000, to: START + 2 * DAY_MS - 3_600_000 }, ctx, undefined, { view: 'activity' });
    expect(answers.hours!.map(row => [row.bucket, row.calls])).toEqual([['3-12', 2], ['5-12', 1]]);
  });

  it('answers a query marked unfiltered over every call', () => {
    const queries = {
      all: { query: { by: 'model', measures: ['calls'] }, unfiltered: true },
      some: { query: { by: 'model', measures: ['calls'] } },
    } as const;
    const answers = runNamedQueries(index, { from: START - DAY_MS, to: START + 5 * DAY_MS }, ctx, { models: ['claude-sonnet-5-5'] }, { queries }) as Record<string, { calls: number; key: string }[]>;
    expect(answers.all!.map(row => [row.key, row.calls])).toEqual([['claude-opus-5-5', 2], ['claude-sonnet-5-5', 1]]);
    expect(answers.some!.map(row => [row.key, row.calls])).toEqual([['claude-sonnet-5-5', 1]]);
  });

  it('leaves out the daily answer for a range too long for a bar per day', () => {
    const answers = runNamedQueries(index, long, ctx, undefined, TOKENS);
    expect(answers).not.toHaveProperty('chartByDay');
    expect(answers.chartByWeek).toHaveLength(2);
  });
});
