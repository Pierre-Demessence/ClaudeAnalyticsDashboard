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

describe('runNamedQueries', () => {
  it('answers the chart per model for the days and the weeks of a short range', () => {
    const answers = runNamedQueries(index, { from: START - DAY_MS, to: START + 5 * DAY_MS }, ctx);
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
    const opus = runNamedQueries(index, range, ctx, { models: ['claude-opus-5-5'] });
    expect(opus.chartByDay!.map(row => [row.bucket, row.key, row.calls])).toEqual([['2026-10-01', 'claude-opus-5-5', 1], ['2026-10-03', 'claude-opus-5-5', 1]]);
    expect(opus.chartByWeek!.reduce((sum, row) => sum + row.calls!, 0)).toBe(2);
    const nothing = runNamedQueries(index, range, ctx, { projects: ['nothing'] });
    expect(nothing).toEqual({ chartByDay: [], chartByWeek: [] });
  });

  it('answers a query marked unfiltered over every call', () => {
    const queries = {
      all: { query: { by: 'model', measures: ['calls'] }, unfiltered: true },
      some: { query: { by: 'model', measures: ['calls'] } },
    } as const;
    const answers = runNamedQueries(index, { from: START - DAY_MS, to: START + 5 * DAY_MS }, ctx, { models: ['claude-sonnet-5-5'] }, queries) as Record<string, { calls: number; key: string }[]>;
    expect(answers.all!.map(row => [row.key, row.calls])).toEqual([['claude-opus-5-5', 2], ['claude-sonnet-5-5', 1]]);
    expect(answers.some!.map(row => [row.key, row.calls])).toEqual([['claude-sonnet-5-5', 1]]);
  });

  it('leaves out the daily answer for a range too long for a bar per day', () => {
    const answers = runNamedQueries(index, { from: START - 100 * DAY_MS, to: START + DAY_MS }, ctx);
    expect(answers).not.toHaveProperty('chartByDay');
    expect(answers.chartByWeek).toHaveLength(2);
  });
});
