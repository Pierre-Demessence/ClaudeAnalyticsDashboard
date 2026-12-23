import { describe, expect, it, vi } from 'vitest';

import type { UsageRecord } from './types.ts';
import type { Measure, UsageQueryRow } from './usageQuery.ts';

import { aggregate, dayKey } from './aggregate.ts';
import { DAY_MS } from './calibration.ts';
import { QUALITY_FORMAT } from './quality.ts';
import { createRecordIndex } from './recordIndex.ts';
import { matchingCalls, runQuery, textKey, UNKNOWN_AGENT } from './usageQuery.ts';
import { weekBucketer } from './weekWindows.ts';

// A pass-through, so a test can count the lookups `runQuery` makes in the bucketer it builds itself.
vi.mock('./weekWindows.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./weekWindows.ts')>();
  return { ...actual, weekBucketer: vi.fn(actual.weekBucketer) };
});

const ALL: Measure[] = ['activeMs', 'cacheRead', 'cacheWrite', 'calls', 'conversations', 'cost', 'input', 'output'];
const SUMS: Measure[] = ['cacheRead', 'cacheWrite', 'calls', 'cost', 'input', 'output'];
const EVERYTHING = { from: -Infinity, to: Infinity };
const ctx = { resets: [], timeZone: 'UTC', titles: {} };

/** $20 of Opus 5.5 output unless told otherwise. */
function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: ts + (extra.model ?? '') + (extra.sessionId ?? ''), model: 'claude-opus-5-5', output: 1_000_000, project: 'p', ts, ...extra };
}

const range = (from: string, to: string) => ({ from: Date.parse(from), to: Date.parse(to) });

describe('textKey', () => {
  it('is short, lowercase alphanumeric and never the text itself', () => {
    for (const text of ['', 'a', 's:\\dev\\app', `s:\\dev\\app\0main`, 'é'.repeat(500)]) {
      expect(textKey(text)).toMatch(/^[0-9a-z]{1,11}$/);
      expect(textKey(text)).not.toBe(text);
    }
  });

  // Pinned: a key lives on in bookmarked hash URLs, so a change of the hash must fail here.
  it('gives the same key in every build', () => {
    expect(textKey('')).toBe('wvjl67o803');
    expect(textKey('a')).toBe('262p94epp1d');
    expect(textKey('s:\\Dev\\app')).toBe('zbm892356w');
    expect(textKey('s:\\Dev\\app\0main')).toBe('z70fidmrgj');
  });

  it('tells a thousand paths apart', () => {
    const keys = new Set(Array.from({ length: 1000 }, (_, i) => {
      const key = textKey(`s:\\dev\\project-${i}`);
      expect(key).toMatch(/^[0-9a-z]{1,11}$/);
      return key;
    }));
    expect(keys.size).toBe(1000);
  });
});

describe('runQuery against aggregate()', () => {
  const records = [
    rec('2026-10-01T10:00:00Z', { cacheRead: 5, cacheWrite1h: 3, cacheWrite5m: 2, input: 7 }),
    rec('2026-10-01T11:00:00Z', { model: 'claude-haiku-4-5' }),
    rec('2026-10-01T12:00:00Z'),
    rec('2026-10-02T10:00:00Z'),
    rec('2026-10-08T10:00:00Z', { model: 'claude-haiku-4-5' }),
    rec('2026-10-12T23:59:59Z'),
    rec('2026-10-13T00:00:00Z'),
    rec('2026-10-20T09:00:00Z'),
  ];
  const index = createRecordIndex(records);
  const modelRows = (rows: ReturnType<typeof aggregate>): UsageQueryRow[] => rows.map(row => ({ bucket: row.bucket, cacheRead: row.cacheRead, cacheWrite: row.cacheWrite, calls: row.messages, cost: row.cost, input: row.input, key: row.model, output: row.output }));
  const query = (grain: 'day' | 'week', from: string, to: string, resets: number[] = []) =>
    runQuery(index, range(from, to), { by: 'model', grain, measures: SUMS }, undefined, { ...ctx, resets });

  it('gives the model x day rows over a sub-range', () => {
    const bucketOf = (ms: number) => dayKey(ms, 'UTC');
    expect(query('day', '2026-10-01T11:00:00Z', '2026-10-13T00:00:00Z')).toEqual(modelRows(aggregate(records.slice(1, 6), bucketOf)));
    expect(runQuery(index, EVERYTHING, { by: 'model', grain: 'day', measures: SUMS }, undefined, ctx)).toEqual(modelRows(aggregate(records, bucketOf)));
  });

  it('gives the model x week rows, with and without readings, over a week run that ends mid-range', () => {
    const resets = [Date.parse('2026-10-15T07:00:00Z')];
    for (const known of [[], resets]) {
      const bucketOf = weekBucketer(known, 'UTC');
      expect(query('week', '2026-10-01T00:00:00Z', '2026-10-21T00:00:00Z', known)).toEqual(modelRows(aggregate(records, bucketOf)));
      expect(query('week', '2026-10-02T00:00:00Z', '2026-10-13T00:00:00Z', known)).toEqual(modelRows(aggregate(records.slice(3, 6), bucketOf)));
    }
  });

  it('looks a week up once per weekly window, not per call, with the same rows', async () => {
    const { weekBucketer: actualBucketer } = await vi.importActual<typeof import('./weekWindows.ts')>('./weekWindows.ts');
    const resets = [Date.parse('2026-10-15T07:00:00Z')];
    const inWindows = [
      rec('2026-10-15T08:00:00Z'),
      rec('2026-10-16T08:00:00Z'),
      rec('2026-10-18T08:00:00Z'),
      rec('2026-10-21T08:00:00Z'),
      rec('2026-10-22T08:00:00Z'),
      rec('2026-10-25T08:00:00Z'),
    ];
    const calls: number[] = [];
    vi.mocked(weekBucketer).mockImplementationOnce((known, timeZone) => {
      const lookup = actualBucketer(known, timeZone);
      return (ms) => {
        calls.push(ms);
        return lookup(ms);
      };
    });
    const rows = runQuery(createRecordIndex(inWindows), EVERYTHING, { by: 'model', grain: 'week', measures: SUMS }, undefined, { ...ctx, resets });
    expect(calls).toHaveLength(2);
    expect(rows).toEqual(modelRows(aggregate(inWindows, actualBucketer(resets, 'UTC'))));
  });

  it('has no rows for an empty range', () => {
    expect(runQuery(index, { from: 5, to: 5 }, { by: 'model', grain: 'day', measures: SUMS }, undefined, ctx)).toEqual([]);
    expect(runQuery(index, { from: 9, to: 3 }, { by: 'model', measures: SUMS }, undefined, ctx)).toEqual([]);
    expect(query('day', '2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z')).toEqual([]);
  });
});

describe('runQuery measures and shapes', () => {
  const records = [
    rec('2026-10-01T10:00:00Z', { cacheRead: 5, cacheWrite1h: 3, cacheWrite5m: 2, input: 7, output: 11 }),
    rec('2026-10-01T10:30:00Z', { cacheRead: 1, cacheWrite1h: 1, cacheWrite5m: 1, input: 1, output: 1 }),
  ];
  const index = createRecordIndex(records);

  it('sums each measure, the cache writes of both lifetimes together', () => {
    const [row] = runQuery(index, EVERYTHING, { measures: SUMS }, undefined, ctx);
    expect(row).toEqual({ cacheRead: 6, cacheWrite: 7, calls: 2, cost: index.costs[0]! + index.costs[1]!, input: 8, output: 12 });
  });

  it('holds only the measures asked, and no bucket or key without a grain or a dimension', () => {
    expect(runQuery(index, EVERYTHING, { measures: ['calls'] }, undefined, ctx)).toEqual([{ calls: 2 }]);
    expect(runQuery(index, EVERYTHING, { grain: 'day', measures: ['calls'] }, undefined, ctx)).toEqual([{ bucket: '2026-10-01', calls: 2 }]);
    expect(runQuery(index, EVERYTHING, { by: 'model', measures: ['calls'] }, undefined, ctx)).toEqual([{ calls: 2, key: 'claude-opus-5-5' }]);
  });

  it('sorts by bucket, then key', () => {
    const mixed = createRecordIndex([
      rec('2026-10-02T10:00:00Z', { model: 'b' }),
      rec('2026-10-02T11:00:00Z', { model: 'a' }),
      rec('2026-10-01T11:00:00Z', { model: 'b' }),
      rec('2026-10-01T12:00:00Z', { model: 'a' }),
    ]);
    const rows = runQuery(mixed, EVERYTHING, { by: 'model', grain: 'day', measures: ['calls'] }, undefined, ctx);
    expect(rows.map(row => `${row.bucket} ${row.key}`)).toEqual(['2026-10-01 a', '2026-10-01 b', '2026-10-02 a', '2026-10-02 b']);
  });

  it('buckets a day of the local time zone, a DST day of 23 hours included', () => {
    const dst = createRecordIndex([
      rec('2026-03-28T22:59:00Z'),
      rec('2026-03-28T23:30:00Z'),
      rec('2026-03-29T21:30:00Z'),
      rec('2026-03-29T22:30:00Z'),
    ]);
    const rows = runQuery(dst, EVERYTHING, { grain: 'day', measures: ['calls'] }, undefined, { ...ctx, timeZone: 'Europe/Paris' });
    expect(rows).toEqual([
      { bucket: '2026-03-28', calls: 1 },
      { bucket: '2026-03-29', calls: 2 },
      { bucket: '2026-03-30', calls: 1 },
    ]);
  });
});

describe('runQuery dimensions', () => {
  const app = 'S:\\Dev\\app';
  const other = 'S:\\Dev\\other';
  const records = [
    // A conversation that started in app and moved into a subfolder.
    rec('2026-10-01T23:00:00Z', { cwd: app, entrypoint: 'cli', gitBranch: 'main', sessionId: 's1', version: '2.0.0' }),
    rec('2026-10-02T01:00:00Z', { cwd: `${app}\\src`, entrypoint: 'cli', gitBranch: 'feature', sessionId: 's1', version: '2.0.0' }),
    rec('2026-10-02T02:00:00Z', { cwd: other, gitBranch: 'main', sessionId: 's2' }),
    // No session, branch, entrypoint or version.
    rec('2026-10-02T03:00:00Z', { cwd: other }),
  ];
  const index = createRecordIndex(records);
  const titles = { s1: { title: 'Fix the chart' } };
  const run = (by: Parameters<typeof runQuery>[2]['by'], from = '2026-10-01T00:00:00Z') =>
    runQuery(index, range(from, '2026-10-03T00:00:00Z'), { by, measures: ['calls'] }, undefined, { ...ctx, titles });
  const appKey = textKey('s:\\Dev\\app');
  const otherKey = textKey('s:\\Dev\\other');

  it('counts a call under the project its conversation started in, with the name and path', () => {
    expect(run('project')).toEqual([
      { name: 'app', calls: 2, key: appKey, path: 's:\\Dev\\app' },
      { name: 'other', calls: 2, key: otherKey, path: 's:\\Dev\\other' },
    ].sort((a, b) => a.key.localeCompare(b.key)));
    expect(run('project').map(row => row.key)).not.toContain('app');
  });

  it('keys a branch by its project, so one name in two projects is two rows, and holds the project\'s names', () => {
    const rows = run('branch');
    expect(rows.find(row => row.key === textKey('s:\\Dev\\app\0main'))).toEqual({ name: 'main', calls: 1, key: textKey('s:\\Dev\\app\0main'), projectName: 'app', projectPath: 's:\\Dev\\app' });
    expect(rows.find(row => row.key === textKey('s:\\Dev\\other\0main'))).toEqual({ name: 'main', calls: 1, key: textKey('s:\\Dev\\other\0main'), projectName: 'other', projectPath: 's:\\Dev\\other' });
    expect(rows).toContainEqual({ name: 'feature', calls: 1, key: textKey('s:\\Dev\\app\0feature'), projectName: 'app', projectPath: 's:\\Dev\\app' });
  });

  it('attributes a call to the project its conversation started in, though the range starts after that call', () => {
    const rows = run('project', '2026-10-02T00:00:00Z');
    expect(rows.find(row => row.key === appKey)).toEqual({ name: 'app', calls: 1, key: appKey, path: 's:\\Dev\\app' });
    expect(rows.find(row => row.key === otherKey)).toEqual({ name: 'other', calls: 2, key: otherKey, path: 's:\\Dev\\other' });
    expect(rows).toHaveLength(2);
    expect(run('branch', '2026-10-02T00:00:00Z')).toContainEqual({ name: 'feature', calls: 1, key: textKey('s:\\Dev\\app\0feature'), projectName: 'app', projectPath: 's:\\Dev\\app' });
  });

  it('gives a call without a branch the key \'\' and no name', () => {
    expect(run('branch').find(row => row.key === '')).toEqual({ calls: 1, key: '' });
  });

  it('keys a conversation by its session id, named by its title when it has one', () => {
    const rows = run('conversation');
    const models = ['claude-opus-5-5'];
    expect(rows.find(row => row.key === 's1')).toEqual({ name: 'Fix the chart', branch: 'main', calls: 2, key: 's1', models, projectName: 'app', projectPath: 's:\\Dev\\app' });
    expect(rows.find(row => row.key === 's2')).toEqual({ branch: 'main', calls: 1, key: 's2', models, projectName: 'other', projectPath: 's:\\Dev\\other' });
    expect(rows.find(row => row.key === '')).toEqual({ calls: 1, key: '' });
  });

  it('keys entrypoint and version by their value, \'\' when a call has none', () => {
    expect(run('entrypoint')).toEqual([{ calls: 2, key: '' }, { calls: 2, key: 'cli' }]);
    expect(run('version')).toEqual([{ calls: 2, key: '' }, { calls: 2, key: '2.0.0' }]);
  });

  it('keys an agent by its subagent type, the main agent as \'\' and a subagent without a type apart, split by effort', () => {
    const calls = createRecordIndex([
      rec('2026-10-01T10:00:00Z', { effort: 'high' }),
      rec('2026-10-01T11:00:00Z', { effort: 'high' }),
      rec('2026-10-01T12:00:00Z', { effort: 'max' }),
      rec('2026-10-01T13:00:00Z'),
      rec('2026-10-01T14:00:00Z', { agentType: 'reviewer', sidechain: true }),
      rec('2026-10-01T15:00:00Z', { sidechain: true }),
    ]);
    const rows = runQuery(calls, EVERYTHING, { by: 'agent', measures: ['calls'], split: 'effort' }, undefined, ctx);
    expect(rows.map(row => [row.key, row.splitKey, row.calls])).toEqual(expect.arrayContaining([['', 'high', 2], ['', 'max', 1], ['', '', 1], ['reviewer', '', 1], [UNKNOWN_AGENT, '', 1]]));
    expect(rows).toHaveLength(5);
    // Neither dimension names a row.
    expect(rows.every(row => !('name' in row))).toBe(true);
  });
});

describe('runQuery conversations', () => {
  const records = [
    rec('2026-10-01T23:00:00Z', { sessionId: 's1' }),
    rec('2026-10-02T01:00:00Z', { sessionId: 's1' }),
    rec('2026-10-02T02:00:00Z', { sessionId: 's1' }),
    rec('2026-10-02T03:00:00Z', { sessionId: 's2' }),
    rec('2026-10-02T04:00:00Z'),
    rec('2026-10-03T01:00:00Z', { sessionId: 's1' }),
  ];
  const index = createRecordIndex(records);

  it('counts the distinct sessions with a call in the range, one that began before it included', () => {
    const [row] = runQuery(index, range('2026-10-02T00:00:00Z', '2026-10-03T00:00:00Z'), { measures: ['calls', 'conversations'] }, undefined, ctx);
    expect(row).toEqual({ calls: 4, conversations: 2 });
  });

  it('counts a session once per bucket it has a call in, and none for a call without one', () => {
    const rows = runQuery(index, EVERYTHING, { grain: 'day', measures: ['conversations'] }, undefined, ctx);
    expect(rows).toEqual([
      { bucket: '2026-10-01', conversations: 1 },
      { bucket: '2026-10-02', conversations: 2 },
      { bucket: '2026-10-03', conversations: 1 },
    ]);
    const lone = createRecordIndex([rec('2026-10-02T04:00:00Z')]);
    expect(runQuery(lone, EVERYTHING, { measures: ['calls', 'conversations'] }, undefined, ctx)).toEqual([{ calls: 1, conversations: 0 }]);
  });
});

describe('runQuery list measures', () => {
  const app = 'S:\\Dev\\app';
  const records = [
    rec('2026-10-01T10:00:00Z', { cwd: app, gitBranch: 'main', sessionId: 's1' }),
    rec('2026-10-02T23:30:00Z', { cwd: app, gitBranch: 'feature', sessionId: 's1' }),
    rec('2026-10-02T23:40:00Z', { cacheRead: 5, cacheWrite1h: 1, cacheWrite5m: 2, cwd: app, gitBranch: 'feature', input: 3, model: 'claude-sonnet-5-5', output: 4, sessionId: 's1', sidechain: true }),
    rec('2026-10-04T10:00:00Z', { cwd: app, gitBranch: 'feature', sessionId: 's1' }),
  ];
  const index = createRecordIndex(records);
  const measures: Measure[] = ['activeDays', 'firstCall', 'lastCall', 'subagentCost', 'subagentTokens'];

  it('gives the first and last calls, the days with one and the subagents\' part of the calls of the range', () => {
    const [row] = runQuery(index, range('2026-10-02T00:00:00Z', '2026-10-03T00:00:00Z'), { measures }, undefined, ctx);
    expect(row).toEqual({
      activeDays: 1,
      firstCall: Date.parse('2026-10-02T23:30:00Z'),
      lastCall: Date.parse('2026-10-02T23:40:00Z'),
      subagentCost: index.costs[2],
      subagentTokens: 15,
    });
  });

  it('counts the active days in the time zone', () => {
    const paris = runQuery(index, EVERYTHING, { measures: ['activeDays'] }, undefined, { ...ctx, timeZone: 'Europe/Paris' });
    // 23:30 UTC on the 2nd is the 3rd in Paris.
    expect(paris).toEqual([{ activeDays: 3 }]);
    expect(runQuery(index, EVERYTHING, { by: 'model', measures: ['activeDays'] }, undefined, ctx).map(row => row.activeDays)).toEqual([3, 1]);
  });

  it('gives a conversation its models and the branch most of all its calls ran on, whatever the range and the filter', () => {
    const [row] = runQuery(index, range('2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z'), { by: 'conversation', measures: ['calls'] }, undefined, ctx);
    expect(row).toMatchObject({ branch: 'feature', calls: 1, key: 's1', models: ['claude-opus-5-5'] });
    const [all] = runQuery(index, EVERYTHING, { by: 'conversation', measures: ['calls'] }, undefined, ctx);
    expect(all!.models).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5']);
  });
});

describe('runQuery active time', () => {
  const MIN = 60_000;
  const t = (minutes: number) => new Date(Date.parse('2026-10-01T10:00:00Z') + minutes * MIN).toISOString();
  const records = [
    rec(t(0), { cwd: 'S:\\Dev\\app', sessionId: 'a' }),
    rec(t(10), { cwd: 'S:\\Dev\\app', sessionId: 'b' }),
    rec(t(40), { cwd: 'S:\\Dev\\app', sessionId: 'a' }),
    rec(t(45), { cwd: 'S:\\Dev\\app', sessionId: 'a' }),
    rec(t(60), { cwd: 'S:\\Dev\\other', sessionId: 'c' }),
    rec(t(70), { cwd: 'S:\\Dev\\other', sessionId: 'c' }),
  ];
  const index = createRecordIndex(records);

  it('adds the gaps up to the idle limit between consecutive calls of one value', () => {
    const rows = runQuery(index, EVERYTHING, { by: 'project', measures: ['activeMs'] }, undefined, ctx);
    expect(rows.map(row => row.activeMs).sort()).toEqual([10 * MIN, 15 * MIN].sort());
  });

  it('counts a gap in the bucket of the later call, and never from a call outside the range', () => {
    const wide = createRecordIndex([
      rec('2026-10-01T23:55:00Z', { sessionId: 'a' }),
      rec('2026-10-02T00:05:00Z', { sessionId: 'a' }),
      rec('2026-10-02T00:10:00Z', { sessionId: 'a' }),
    ]);
    expect(runQuery(wide, EVERYTHING, { grain: 'day', measures: ['activeMs'] }, undefined, ctx)).toEqual([
      { activeMs: 0, bucket: '2026-10-01' },
      { activeMs: 15 * MIN, bucket: '2026-10-02' },
    ]);
    expect(runQuery(wide, range('2026-10-02T00:00:00Z', '2026-10-03T00:00:00Z'), { measures: ['activeMs'] }, undefined, ctx)).toEqual([{ activeMs: 5 * MIN }]);
  });

  it('keeps the gaps between the calls that match the filter, not between all', () => {
    const rows = runQuery(index, EVERYTHING, { measures: ['activeMs'] }, { models: ['claude-opus-5-5'] }, ctx);
    expect(rows).toEqual([{ activeMs: 40 * MIN }]);
    const mixed = createRecordIndex([
      rec(t(0)),
      rec(t(5), { model: 'claude-haiku-4-5' }),
      rec(t(10)),
    ]);
    expect(runQuery(mixed, EVERYTHING, { measures: ['activeMs'] }, { models: ['claude-opus-5-5'] }, ctx)).toEqual([{ activeMs: 10 * MIN }]);
  });
});

describe('runQuery filter', () => {
  const app = 'S:\\Dev\\app';
  const other = 'S:\\Dev\\other';
  const third = 'S:\\Dev\\third';
  const records = [
    rec('2026-10-01T10:00:00Z', { cwd: app, gitBranch: 'main', sessionId: 's1' }),
    rec('2026-10-01T11:00:00Z', { cwd: app, gitBranch: 'feature', model: 'claude-haiku-4-5', sessionId: 's1' }),
    rec('2026-10-01T12:00:00Z', { cwd: other, gitBranch: 'main', sessionId: 's2' }),
    rec('2026-10-01T13:00:00Z', { cwd: third, model: 'claude-haiku-4-5', sessionId: 's3' }),
  ];
  const index = createRecordIndex(records);
  const calls = (filter: Parameters<typeof runQuery>[3]) => runQuery(index, EVERYTHING, { measures: ['calls'] }, filter, ctx)[0]?.calls ?? 0;
  const project = (path: string) => textKey(path);

  it('keeps everything without a filter, or with a kind that has no value', () => {
    expect(calls(undefined)).toBe(4);
    expect(calls({})).toBe(4);
    expect(calls({ branches: [], models: [], projects: [] })).toBe(4);
  });

  it('matches any value of one kind', () => {
    expect(calls({ projects: [project('s:\\Dev\\app'), project('s:\\Dev\\other')] })).toBe(3);
    expect(calls({ models: ['claude-opus-5-5', 'claude-haiku-4-5'] })).toBe(4);
  });

  it('combines the kinds', () => {
    expect(calls({ models: ['claude-haiku-4-5'], projects: [project('s:\\Dev\\app')] })).toBe(1);
    expect(calls({ models: ['claude-opus-5-5'], projects: [project('s:\\Dev\\third')] })).toBe(0);
  });

  it('names a branch of one project', () => {
    expect(calls({ branches: [textKey('s:\\Dev\\app\0main')] })).toBe(1);
    expect(calls({ branches: [textKey('s:\\Dev\\app\0main'), textKey('s:\\Dev\\other\0main')] })).toBe(2);
    expect(calls({ branches: [textKey('s:\\Dev\\app\0main')], projects: [project('s:\\Dev\\other')] })).toBe(0);
  });

  it('filters by the project a conversation started in', () => {
    const moved = createRecordIndex([
      rec('2026-10-01T10:00:00Z', { cwd: app, sessionId: 's1' }),
      rec('2026-10-01T11:00:00Z', { cwd: other, sessionId: 's1' }),
    ]);
    expect(runQuery(moved, EVERYTHING, { measures: ['calls'] }, { projects: [project('s:\\Dev\\app')] }, ctx)).toEqual([{ calls: 2 }]);
    expect(runQuery(moved, EVERYTHING, { measures: ['calls'] }, { projects: [project('s:\\Dev\\other')] }, ctx)).toEqual([]);
  });

  it('answers a value that matches nothing with no rows, not an error', () => {
    expect(runQuery(index, EVERYTHING, { by: 'model', grain: 'day', measures: ALL }, { models: ['no-such-model'] }, ctx)).toEqual([]);
    expect(runQuery(index, EVERYTHING, { measures: ['calls'] }, { projects: ['zzzz'] }, ctx)).toEqual([]);
    expect(runQuery(index, EVERYTHING, { measures: ['calls'] }, { branches: ['zzzz'] }, ctx)).toEqual([]);
  });

  it('filters before it buckets and groups', () => {
    const rows = runQuery(index, EVERYTHING, { by: 'model', grain: 'day', measures: ['calls', 'conversations'] }, { projects: [project('s:\\Dev\\app')] }, ctx);
    expect(rows).toEqual([
      { bucket: '2026-10-01', calls: 1, conversations: 1, key: 'claude-haiku-4-5' },
      { bucket: '2026-10-01', calls: 1, conversations: 1, key: 'claude-opus-5-5' },
    ]);
  });
});

describe('runQuery prompts', () => {
  /** A call read with the quality fields. */
  const read = (ts: string, extra: Partial<UsageRecord> = {}) => rec(ts, { format: QUALITY_FORMAT, ...extra });
  const records = [
    read('2026-10-01T10:00:00Z', { promptId: 'typed' }),
    read('2026-10-01T10:01:00Z', { promptId: 'typed' }),
    read('2026-10-01T10:02:00Z', { auto: true, promptId: 'notice' }),
    read('2026-10-01T10:03:00Z', { promptId: 'agent-only', sidechain: true }),
    read('2026-10-01T10:04:00Z', { model: 'claude-haiku-4-5', promptId: 'typed' }),
    read('2026-10-02T10:00:00Z', { promptId: 'second' }),
    rec('2026-10-02T11:00:00Z', { promptId: 'old' }),
    rec('2026-10-02T12:00:00Z'),
  ];
  const index = createRecordIndex(records);
  const measures: Measure[] = ['calls', 'prompts', 'uncovered'];

  it('counts the distinct turns of main-thread calls without auto', () => {
    expect(runQuery(index, range('2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z'), { measures }, undefined, ctx)).toEqual([{ calls: 5, prompts: 1, uncovered: 0 }]);
  });

  it('counts the calls read without the quality fields, whose turns are unknown', () => {
    expect(runQuery(index, EVERYTHING, { grain: 'day', measures }, undefined, ctx)).toEqual([
      { bucket: '2026-10-01', calls: 5, prompts: 1, uncovered: 0 },
      { bucket: '2026-10-02', calls: 3, prompts: 2, uncovered: 2 },
    ]);
  });

  it('counts a turn under a filter when one of its main-thread calls matches', () => {
    const rows = (model: string) => runQuery(index, EVERYTHING, { measures: ['prompts'] }, { models: [model] }, ctx);
    expect(rows('claude-haiku-4-5')).toEqual([{ prompts: 1 }]);
    expect(rows('claude-opus-5-5')).toEqual([{ prompts: 3 }]);
  });
});

describe('runQuery tool calls, lines and interruptions', () => {
  const measures: Measure[] = ['interrupted', 'linesAdded', 'linesRemoved', 'toolCalls', 'toolErrors', 'toolResults'];
  const sizes = (results: number) => ({ chars: 10, images: 0, results });
  /** A call read with the quality fields. */
  const read = (ts: string, extra: Partial<UsageRecord> = {}) => rec(ts, { format: QUALITY_FORMAT, ...extra });
  const records = [
    read('2026-10-01T10:00:00Z', { context: { Bash: sizes(2), Edit: sizes(1) }, errors: { Bash: { blocked: 1, failed: 1 } }, linesAdded: 10, linesRemoved: 4, tools: { Bash: 2, Edit: 1 } }),
    // Its result has not arrived: a call, but neither a result nor a failure.
    read('2026-10-01T10:01:00Z', { interrupted: true, tools: { Read: 1 } }),
    read('2026-10-02T10:00:00Z', { context: { Read: sizes(3) }, errors: { Read: { missing: 1 } }, linesAdded: 5, model: 'claude-haiku-4-5', tools: { Read: 3 } }),
    // Read before failures were kept: its results say nothing of failing.
    rec('2026-10-02T11:00:00Z', { context: { Bash: sizes(5) }, tools: { Bash: 5 } }),
    // Imported before tool calls were kept.
    rec('2026-10-02T12:00:00Z'),
  ];
  const index = createRecordIndex(records);

  it('counts every tool call, and the results and failures of the calls with the quality fields only', () => {
    expect(runQuery(index, EVERYTHING, { measures }, undefined, ctx)).toEqual([
      { interrupted: 1, linesAdded: 15, linesRemoved: 4, toolCalls: 12, toolErrors: 3, toolResults: 6 },
    ]);
  });

  it('sums the calls of the range that match the filter, per bucket', () => {
    expect(runQuery(index, EVERYTHING, { grain: 'day', measures }, undefined, ctx)).toEqual([
      { bucket: '2026-10-01', interrupted: 1, linesAdded: 10, linesRemoved: 4, toolCalls: 4, toolErrors: 2, toolResults: 3 },
      { bucket: '2026-10-02', interrupted: 0, linesAdded: 5, linesRemoved: 0, toolCalls: 8, toolErrors: 1, toolResults: 3 },
    ]);
    expect(runQuery(index, range('2026-10-01T10:01:00Z', '2026-10-03T00:00:00Z'), { measures }, { models: ['claude-opus-5-5'] }, ctx)).toEqual([
      { interrupted: 1, linesAdded: 0, linesRemoved: 0, toolCalls: 6, toolErrors: 0, toolResults: 0 },
    ]);
  });

  it('holds the failures or the results alone when only one is asked', () => {
    expect(runQuery(index, EVERYTHING, { measures: ['toolErrors'] }, undefined, ctx)).toEqual([{ toolErrors: 3 }]);
    expect(runQuery(index, EVERYTHING, { measures: ['toolResults'] }, undefined, ctx)).toEqual([{ toolResults: 6 }]);
  });
});

describe('runQuery skills', () => {
  const records = [
    rec('2026-10-01T10:00:00Z', { promptId: 'one', sessionId: 's1', skill: 'commit' }),
    rec('2026-10-01T10:01:00Z', { promptId: 'one', sessionId: 's1', skill: 'commit' }),
    // A subagent's own call knows no skill: it takes its conversation's at the time.
    rec('2026-10-01T10:02:00Z', { agentType: 'reviewer', promptId: 'one', sessionId: 's1', sidechain: true }),
    rec('2026-10-01T10:03:00Z', { promptId: 'one', sessionId: 's1', skill: '/run-plan' }),
    rec('2026-10-01T10:04:00Z', { promptId: 'two', sessionId: 's1' }),
    // Command markup quoted in a prompt is no skill.
    rec('2026-10-01T10:05:00Z', { promptId: 'three', sessionId: 's2', skill: '$' + '{name}' }),
  ];
  const index = createRecordIndex(records);

  it('keys a call by the skill or command it ran under, \'\' for none, with the prompts that ran in each', () => {
    const rows = runQuery(index, EVERYTHING, { by: 'skill', measures: ['calls', 'output', 'prompts'] }, undefined, ctx);
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(expect.arrayContaining([
      { calls: 2, key: '', output: 2_000_000, prompts: 2 },
      // One prompt ran under both, so it counts in each row.
      { calls: 1, key: '/run-plan', output: 1_000_000, prompts: 1 },
      { calls: 3, key: 'commit', output: 3_000_000, prompts: 1 },
    ]));
  });
});

describe('runQuery cost kinds, split and weekday hours', () => {
  const records = [
    rec('2026-10-01T10:05:00Z', { cacheRead: 1_000_000, cacheWrite1h: 500_000, cacheWrite5m: 500_000, cwd: 'S:\\Dev\\app', input: 1_000_000 }),
    rec('2026-10-01T10:45:00Z', { cwd: 'S:\\Dev\\app', model: 'claude-haiku-4-5' }),
    rec('2026-10-08T10:30:00Z', { cwd: 'S:\\Dev\\app' }),
    rec('2026-10-08T11:00:00Z', { cwd: 'S:\\Dev\\other', model: 'mystery-1' }),
  ];
  const index = createRecordIndex(records);

  it('splits the cost by token kind, nothing for a model without a price', () => {
    const measures: Measure[] = ['cost', 'costCacheRead', 'costCacheWrite', 'costInput', 'costOutput'];
    const [row] = runQuery(index, EVERYTHING, { measures }, undefined, ctx);
    expect(row!.costCacheRead).toBeGreaterThan(0);
    expect(row!.costCacheWrite).toBeGreaterThan(0);
    expect(row!.costInput).toBeGreaterThan(0);
    expect(row!.costCacheRead! + row!.costCacheWrite! + row!.costInput! + row!.costOutput!).toBeCloseTo(row!.cost!, 10);
  });

  it('gives a row per pair of dimension and split, named by the dimension', () => {
    const rows = runQuery(index, EVERYTHING, { by: 'project', measures: ['calls'], split: 'model' }, undefined, ctx);
    expect(rows.map(row => [row.name, row.splitKey, row.calls])).toEqual(expect.arrayContaining([['app', 'claude-haiku-4-5', 1], ['app', 'claude-opus-5-5', 2], ['other', 'mystery-1', 1]]));
    expect(rows).toHaveLength(3);
    for (const row of rows)
      expect(row.key).toBe(textKey(`s:\\Dev\\${row.name}`));
  });

  it('adds up one local weekday and hour over every week of the range', () => {
    // Thursday is weekday 3.
    expect(runQuery(index, EVERYTHING, { grain: 'hour', measures: ['calls'] }, undefined, ctx)).toEqual([
      { bucket: '3-10', calls: 3 },
      { bucket: '3-11', calls: 1 },
    ]);
    expect(runQuery(index, EVERYTHING, { grain: 'hour', measures: ['calls'] }, undefined, { ...ctx, timeZone: 'Asia/Kolkata' }).map(row => row.bucket)).toEqual(['3-15', '3-16']);
  });

  it('reads the calls already matched for the same span and filter', () => {
    const filter = { models: ['claude-opus-5-5'] };
    expect(matchingCalls(index, EVERYTHING, undefined)).toBeUndefined();
    expect(matchingCalls(index, EVERYTHING, filter)).toEqual([0, 2]);
    expect(matchingCalls(index, { from: 9, to: 3 }, filter)).toEqual([]);
    expect(runQuery(index, EVERYTHING, { measures: ['calls'] }, filter, ctx, [0])).toEqual([{ calls: 1 }]);
  });
});

describe('runQuery over a long history', () => {
  it('reads only the calls of the range', () => {
    const records = Array.from({ length: 60 }, (_, i) => rec(new Date(Date.parse('2026-08-01T12:00:00Z') + i * DAY_MS).toISOString()));
    const index = createRecordIndex(records);
    const rows = runQuery(index, range('2026-09-01T00:00:00Z', '2026-09-08T00:00:00Z'), { grain: 'day', measures: ['calls'] }, undefined, ctx);
    expect(rows).toHaveLength(7);
    expect(rows.every(row => row.calls === 1)).toBe(true);
  });
});
