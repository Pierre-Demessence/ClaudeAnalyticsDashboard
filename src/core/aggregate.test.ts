import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { aggregate, aggregateIndexed, createCostIndex, dailyCostSeries, dailyCostSeriesIndexed, dayKey } from './aggregate.ts';
import { createRecordIndex } from './recordIndex.ts';

function rec(ts: string, model = 'claude-opus-5-5', output = 1_000_000): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: ts + model, model, output, project: 'p', ts };
}

describe('dayKey', () => {
  it('uses the given time zone', () => {
    const ms = Date.parse('2026-10-01T23:30:00Z');
    expect(dayKey(ms, 'UTC')).toBe('2026-10-01');
    expect(dayKey(ms, 'Europe/Paris')).toBe('2026-10-02');
  });

  // The cache is keyed on 15-minute slots, so it must agree with Intl at every
  // instant, including DST changes and zones with 30- and 45-minute offsets.
  it.each([
    'Europe/Paris',
    'Asia/Kathmandu',
    'Asia/Kolkata',
    'Australia/Lord_Howe',
    'Pacific/Chatham',
  ])('matches Intl.DateTimeFormat every 7 minutes of 2026 in %s', (timeZone) => {
    const reference = new Intl.DateTimeFormat('en-CA', { day: '2-digit', month: '2-digit', timeZone, year: 'numeric' });
    const mismatches: number[] = [];
    for (let ms = Date.UTC(2026, 0, 1); ms < Date.UTC(2027, 0, 1); ms += 7 * 60_000) {
      if (dayKey(ms, timeZone) !== reference.format(ms))
        mismatches.push(ms);
    }
    expect(mismatches).toEqual([]);
  });
});

describe('aggregate', () => {
  it('sums cost and tokens per bucket and model', () => {
    const rows = aggregate(
      [rec('2026-10-01T10:00:00Z'), rec('2026-10-01T11:00:00Z'), rec('2026-10-01T12:00:00Z', 'claude-haiku-4-5'), rec('2026-10-02T10:00:00Z')],
      ms => dayKey(ms, 'UTC'),
    );
    expect(rows).toEqual([
      { bucket: '2026-10-01', cacheRead: 0, cacheWrite: 0, cost: 5, input: 0, messages: 1, model: 'claude-haiku-4-5', output: 1_000_000 },
      { bucket: '2026-10-01', cacheRead: 0, cacheWrite: 0, cost: 40, input: 0, messages: 2, model: 'claude-opus-5-5', output: 2_000_000 },
      { bucket: '2026-10-02', cacheRead: 0, cacheWrite: 0, cost: 20, input: 0, messages: 1, model: 'claude-opus-5-5', output: 1_000_000 },
    ]);
  });
});

describe('createCostIndex', () => {
  it('sums cost in a half-open time range', () => {
    const cost = createCostIndex([rec('2026-10-01T10:00:00Z'), rec('2026-10-01T12:00:00Z'), rec('2026-10-01T14:00:00Z')]);
    expect(cost(Date.parse('2026-10-01T10:00:00Z'), Date.parse('2026-10-01T14:00:00Z'))).toBe(40);
    expect(cost(Date.parse('2026-10-01T15:00:00Z'), Date.parse('2026-10-02T00:00:00Z'))).toBe(0);
  });
});

describe('dailyCostSeries', () => {
  it('includes days without usage as zero', () => {
    const series = dailyCostSeries(
      [rec('2026-10-01T10:00:00Z'), rec('2026-10-03T10:00:00Z')],
      'UTC',
      '2026-10-01',
      '2026-10-03',
    );
    expect(series).toEqual([
      { cost: 20, day: '2026-10-01' },
      { cost: 0, day: '2026-10-02' },
      { cost: 20, day: '2026-10-03' },
    ]);
  });
});

describe('dailyCostSeriesIndexed', () => {
  const records = [rec('2026-09-30T23:59:59Z'), rec('2026-10-01T10:00:00Z'), rec('2026-10-01T10:00:00Z', 'claude-haiku-4-5'), rec('2026-10-03T10:00:00Z'), rec('2026-10-04T00:00:00Z')];

  it('gives the series `dailyCostSeries` gives, from the records of the span only', () => {
    const index = createRecordIndex(records);
    const from = Date.parse('2026-09-30T00:00:00Z');
    const to = Date.parse('2026-10-04T00:00:00Z');
    expect(dailyCostSeriesIndexed(index, from, to, 'UTC', '2026-10-01', '2026-10-03')).toEqual(dailyCostSeries(records.slice(0, 4), 'UTC', '2026-10-01', '2026-10-03'));
    expect(dailyCostSeriesIndexed(index, from, to, 'UTC', '2026-10-01', '2026-10-03').map(d => d.cost)).toEqual([25, 0, 20]);
  });
});

describe('aggregateIndexed', () => {
  const records = [
    rec('2026-10-01T10:00:00Z'),
    rec('2026-10-01T11:00:00Z', 'claude-haiku-4-5'),
    rec('2026-10-01T12:00:00Z'),
    rec('2026-10-02T10:00:00Z'),
    rec('2026-10-04T23:59:59Z'),
    rec('2026-10-05T00:00:00Z'),
  ];

  it('gives the rows `aggregate` gives for the records of the span', () => {
    const index = createRecordIndex(records);
    const from = Date.parse('2026-10-01T11:00:00Z');
    const to = Date.parse('2026-10-05T00:00:00Z');
    const bucketOf = (ms: number) => dayKey(ms, 'UTC');
    expect(aggregateIndexed(index, from, to, bucketOf)).toEqual(aggregate(records.slice(1, 5), bucketOf));
    expect(aggregateIndexed(index, -Infinity, Infinity, bucketOf)).toEqual(aggregate(records, bucketOf));
  });

  it('looks a bucket up once for the span it is valid for, with the same rows', () => {
    const index = createRecordIndex(records);
    const calls: number[] = [];
    const bucketOf = (ms: number) => {
      calls.push(ms);
      return dayKey(ms, 'UTC');
    };
    const nextMidnight = (ms: number) => Math.floor(ms / 86_400_000 + 1) * 86_400_000;
    expect(aggregateIndexed(index, -Infinity, Infinity, bucketOf, nextMidnight)).toEqual(aggregate(records, ms => dayKey(ms, 'UTC')));
    expect(calls).toHaveLength(4);
  });

  it('has no rows for an empty span', () => {
    expect(aggregateIndexed(createRecordIndex(records), 5, 5, ms => dayKey(ms, 'UTC'))).toEqual([]);
  });
});
