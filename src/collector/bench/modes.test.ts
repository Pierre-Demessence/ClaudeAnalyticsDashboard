// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { UsageRecord } from '../../core/types.ts';

import { afterWrite, copyRecords, differingBuilds } from './modes.ts';

function record(key: string, ts: string): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 1, key, model: 'claude-sonnet-5', output: 1, project: 'p', ts };
}

const results = (summary: unknown, ranged: unknown, kept: unknown) => ({ 'after a write': ranged, 'kept': kept, 'new data': summary });

describe('differingBuilds', () => {
  it('names no build when every mode gives the same result', () => {
    expect(differingBuilds({ summary: results({ a: [1, 2] }, { a: [1, 2] }, { a: [1, 2] }) })).toEqual([]);
  });

  it('names each build whose results differ between modes, and only those', () => {
    const found = differingBuilds({
      'range 28d': results(1, 1, 2),
      'summary': results(1, 1, 1),
      'widget': results({ x: 1 }, { x: 2 }, { x: 1 }),
    });
    expect(found).toHaveLength(2);
    expect(found).toEqual(expect.arrayContaining(['range 28d', 'widget']));
  });

  it('tells a missing result from a present one', () => {
    expect(differingBuilds({ summary: results(undefined, null, null) })).toEqual(['summary']);
  });
});

describe('copyRecords', () => {
  it('gives equal records that are new objects', () => {
    const records = [record('a', '2026-11-01T00:00:00.000Z'), record('b', '2026-12-01T00:00:00.000Z')];
    const copies = copyRecords(records);
    expect(copies).toEqual(records);
    expect(copies[0]).not.toBe(records[0]);
    expect(copies[1]).not.toBe(records[1]);
  });
});

describe('afterWrite', () => {
  const records = [
    record('a', '2026-10-31T23:59:59.999Z'),
    record('b', '2026-11-30T23:59:59.999Z'),
    record('c', '2026-12-01T00:00:00.000Z'),
    record('d', '2026-12-19T18:00:00.000Z'),
  ];

  it('replaces the newest UTC month by copies and keeps the other objects', () => {
    const written = afterWrite(records);
    expect(written).toEqual(records);
    expect(written).not.toBe(records);
    expect(written[0]).toBe(records[0]);
    expect(written[1]).toBe(records[1]);
    expect(written[2]).not.toBe(records[2]);
    expect(written[3]).not.toBe(records[3]);
  });

  it('keeps a record with an invalid time as it is and still replaces the newest month', () => {
    const odd = record('x', 'not a time');
    const written = afterWrite([odd, ...records]);
    expect(written[0]).toBe(odd);
    expect(written).toHaveLength(5);
    expect(written[1]).toBe(records[0]);
    expect(written[2]).toBe(records[1]);
    expect(written[3]).not.toBe(records[2]);
    expect(written[4]).not.toBe(records[3]);
  });
});
