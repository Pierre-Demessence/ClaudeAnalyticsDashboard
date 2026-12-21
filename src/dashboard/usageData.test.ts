import { describe, expect, it } from 'vitest';

import type { UsageQueryRow } from '@/core/usageQuery';

import { formatTokens } from '@/dashboard/format';
import { bucketStarts, causeText, heatStep, labelledStarts, toBuckets, usageCsv } from '@/dashboard/usageData';

function row(bucket: string, model: string, cost: number): UsageQueryRow {
  return { bucket, cacheRead: 0, cacheWrite: 0, calls: 1, cost, input: 0, key: model, output: 10 };
}

describe('toBuckets', () => {
  const rows = [row('2026-10-01', 'claude-opus-5-5', 3), row('2026-10-01', 'claude-sonnet-5-5', 2), row('2026-10-02', 'claude-opus-4-8', 1)];
  const upgrades = [{ day: '2026-10-02', version: '2.1.287' }];

  it('sums families per bucket and marks upgrade days', () => {
    expect(toBuckets(rows, 'cost', 'day', upgrades, 'UTC')).toEqual([
      { bucket: '2026-10-01', label: '1 Oct', total: 5, upgrade: undefined, values: { opus: 3, sonnet: 2 } },
      { bucket: '2026-10-02', label: '2 Oct', total: 1, upgrade: '2.1.287', values: { opus: 1 } },
    ]);
  });

  it('marks only the days that have an upgrade, each with its own version', () => {
    const several = [row('2026-10-03', 'claude-opus-5-5', 1), ...rows];
    const buckets = toBuckets(several, 'cost', 'day', [{ day: '2026-10-01', version: '2.1.286' }, { day: '2026-10-03', version: '2.1.300' }], 'UTC');
    expect(buckets.map(b => [b.bucket, b.upgrade])).toEqual([
      ['2026-10-03', '2.1.300'],
      ['2026-10-01', '2.1.286'],
      ['2026-10-02', undefined],
    ]);
  });

  it('marks the weekly window holding an upgrade\'s day, with the latest version of several', () => {
    const starts = ['2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05'];
    const several = [{ day: '2026-09-21', version: '2.1.286' }, { day: '2026-10-05', version: '2.1.290' }, { day: '2026-10-08', version: '2.1.300' }];
    const buckets = toBuckets([], 'tokens', 'week', several, 'UTC', starts);
    // The month's short name depends on the ICU data: "Sep" or "Sept".
    expect(buckets[0]!.label).toMatch(/^from 14 Sep/);
    expect(buckets.map(b => [b.bucket, b.upgrade])).toEqual([
      ['2026-09-14', undefined],
      ['2026-09-21', '2.1.286'],
      ['2026-09-28', undefined],
      ['2026-10-05', '2.1.300'],
    ]);
  });

  it('places a window that starts at a reset on its local day', () => {
    // 1 October at 00:00 in Paris.
    const starts = ['2026-09-23T22:00:00.000Z', '2026-09-30T22:00:00.000Z'];
    expect(toBuckets([], 'tokens', 'week', [{ day: '2026-10-01', version: '2.1.287' }], 'Europe/Paris', starts).map(b => b.upgrade)).toEqual([undefined, '2.1.287']);
  });

  it('keeps an empty bar for a start without a row', () => {
    expect(toBuckets(rows, 'tokens', 'day', [], 'UTC', ['2026-10-01', '2026-10-02', '2026-10-03']).map(b => [b.bucket, b.total])).toEqual([
      ['2026-10-01', 20],
      ['2026-10-02', 10],
      ['2026-10-03', 0],
    ]);
  });
});

describe('bucketStarts', () => {
  const at = (iso: string) => Date.parse(iso);
  const ctx = { now: at('2026-10-03T12:00:00Z'), resets: [], timeZone: 'UTC' };

  it('lists the days of the range up to today, whether they had a call or not', () => {
    expect(bucketStarts({ from: at('2026-09-30T00:00:00Z'), to: at('2026-10-07T00:00:00Z') }, ctx, 'day', [row('2026-10-01', 'claude-opus-5-5', 1)]))
      .toEqual(['2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03']);
  });

  it('stops at the end of a range in the past, and lists none for one not begun', () => {
    expect(bucketStarts({ from: at('2026-09-29T00:00:00Z'), to: at('2026-10-01T00:00:00Z') }, ctx, 'day', [])).toEqual(['2026-09-29', '2026-09-30']);
    expect(bucketStarts({ from: at('2026-10-10T00:00:00Z'), to: at('2026-10-12T00:00:00Z') }, ctx, 'day', [])).toEqual([]);
  });

  it('lists the weekly windows by the reset times, the one a moved reset cut short included', () => {
    const resets = [at('2026-09-17T07:00:00Z'), at('2026-09-24T07:00:00Z'), at('2026-09-27T07:00:00Z'), at('2026-10-04T07:00:00Z')];
    expect(bucketStarts({ from: at('2026-09-10T07:00:00Z'), to: at('2026-10-04T07:00:00Z') }, { ...ctx, resets }, 'week', []))
      .toEqual(['2026-09-10T07:00:00.000Z', '2026-09-17T07:00:00.000Z', '2026-09-20T07:00:00.000Z', '2026-09-27T07:00:00.000Z']);
  });
});

describe('labelledStarts', () => {
  const starts = (count: number) => Array.from({ length: count }, (_, i) => `${i}`);

  it('dates every bar of a few', () => {
    expect(labelledStarts(starts(7), 'day')).toEqual(starts(7));
  });

  it('dates one day a week and the last, and about four weekly windows and the last', () => {
    expect(labelledStarts(starts(28), 'day')).toEqual(['0', '7', '14', '21', '27']);
    expect(labelledStarts(starts(13), 'week')).toEqual(['0', '4', '8', '12']);
  });
});

describe('usageCsv', () => {
  const rows = [{ ...row('2026-10-01', 'claude-opus-5-5', 1.234567), cacheRead: 7, cacheWrite: 3, input: 2 }, row('2026-10-02', 'odd,"model"', 0)];

  it('writes a line per day and model under its head, quoting a field that needs it', () => {
    expect(usageCsv(rows, 'day', 'UTC')).toBe([
      'date,model,input,output,cache_read,cache_write,api_cost_usd',
      '2026-10-01,claude-opus-5-5,2,10,7,3,1.2346',
      '2026-10-02,"odd,""model""",0,10,0,0,0.0000',
      '',
    ].join('\r\n'));
  });

  it('dates a weekly window by the local day it starts', () => {
    const week = usageCsv([row('2026-09-30T22:00:00.000Z', 'claude-opus-5-5', 1)], 'week', 'Europe/Paris');
    expect(week.split('\r\n').slice(0, 2)).toEqual(['week_start,model,input,output,cache_read,cache_write,api_cost_usd', '2026-10-01,claude-opus-5-5,0,10,0,0,1.0000']);
  });
});

describe('heatStep', () => {
  it('maps a value to 1–5 by share of the busiest cell, 0 when empty', () => {
    expect([0, 0.01, 2, 5, 10].map(v => heatStep(v, 10))).toEqual([0, 1, 1, 3, 5]);
    expect(heatStep(0, 0)).toBe(0);
  });
});

describe('causeText', () => {
  it('names the cost component, its tokens and the pause', () => {
    const outlier = { name: 'app', cause: 'cacheWrite1h' as const, cost: 4.4, path: 'app', tokens: 554_000, ts: '2026-10-01T10:00:00Z' };
    expect(causeText(outlier)).toBe(`1h cache write, ${formatTokens(554_000)} tokens`);
    expect(causeText({ ...outlier, pauseMs: 3.5 * 3_600_000 })).toBe(`1h cache write, ${formatTokens(554_000)} tokens, after a 3 h 30 min pause`);
  });
});
