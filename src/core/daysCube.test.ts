import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { daysCube, runDaysQuery } from './daysCube.ts';
import { createRecordIndex, indexOf } from './recordIndex.ts';
import { textKey } from './usageQuery.ts';

/** $20 of Opus 5.5 output unless told otherwise. */
function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + (extra.model ?? '') + (extra.gitBranch ?? ''), model: 'claude-opus-5-5', output: 1_000_000, project: 'p', ts, ...extra };
}

describe('daysCube', () => {
  const records = [
    rec('2026-10-01T10:00:00Z', { cacheRead: 5, cacheWrite1h: 3, cacheWrite5m: 2, gitBranch: 'main', input: 7 }),
    rec('2026-10-01T11:00:00Z', { gitBranch: 'main' }),
    rec('2026-10-01T12:00:00Z', { gitBranch: 'feature' }),
    rec('2026-10-01T23:30:00Z', { gitBranch: 'main', model: 'claude-haiku-4-5' }),
    rec('2026-10-03T10:00:00Z', { cwd: 'S:\\Dev\\other', gitBranch: 'main' }),
  ];
  const cube = daysCube(createRecordIndex(records), 'UTC');

  it('holds one cell per local day, project, branch and model', () => {
    expect(cube.map(cell => [cell.day, cell.model, cell.calls])).toEqual([
      ['2026-10-01', 'claude-opus-5-5', 2],
      ['2026-10-01', 'claude-opus-5-5', 1],
      ['2026-10-01', 'claude-haiku-4-5', 1],
      ['2026-10-03', 'claude-opus-5-5', 1],
    ]);
    expect(daysCube(createRecordIndex(records), 'Europe/Paris').map(cell => cell.day)).toEqual(['2026-10-01', '2026-10-01', '2026-10-02', '2026-10-03']);
  });

  it('sums the cells of a day into one row', () => {
    expect(runDaysQuery(cube, ['calls', 'cacheRead', 'cacheWrite', 'input'])).toEqual([
      { bucket: '2026-10-01', cacheRead: 5, cacheWrite: 5, calls: 4, input: 7 },
      { bucket: '2026-10-03', cacheRead: 0, cacheWrite: 0, calls: 1, input: 0 },
    ]);
  });

  it('matches any value of one kind of filter, and combines the kinds', () => {
    const calls = (filter: Parameters<typeof runDaysQuery>[2]) => runDaysQuery(cube, ['calls'], filter).map(row => row.calls);
    expect(calls({ branches: [], models: [], projects: [] })).toEqual([4, 1]);
    expect(calls({ models: ['claude-haiku-4-5'] })).toEqual([1]);
    expect(calls({ projects: [textKey('s:\\Dev\\other')] })).toEqual([1]);
    expect(calls({ branches: [textKey('s:\\Dev\\app\0main')] })).toEqual([3]);
    expect(calls({ branches: [textKey('s:\\Dev\\app\0main')], models: ['claude-opus-5-5'] })).toEqual([2]);
    expect(calls({ projects: ['nothing'] })).toEqual([]);
  });

  it('holds after a write what a full build holds', () => {
    const first = records.slice();
    const before = daysCube(indexOf(first), 'UTC');
    const writes = [
      // Onto the last day, onto a new one, then over calls of the last day replaced by copies.
      [...first, rec('2026-10-03T11:00:00Z')],
      [...first, rec('2026-10-04T09:00:00Z', { model: 'claude-haiku-4-5' })],
      [...first.slice(0, 2), { ...first[2]!, output: 5 }, ...first.slice(3)],
    ];
    for (const next of writes) {
      indexOf(first);
      daysCube(indexOf(first), 'UTC');
      expect(daysCube(indexOf(next), 'UTC')).toEqual(daysCube(createRecordIndex(next), 'UTC'));
    }
    expect(before).toEqual(cube);
  });

  it('is kept as it is while no record changes', () => {
    const shared = records.slice();
    const index = indexOf(shared);
    const built = daysCube(index, 'UTC');
    expect(daysCube(index, 'UTC')).toBe(built);
    expect(daysCube(indexOf([...shared]), 'UTC')).toBe(built);
  });
});
