import { describe, expect, it } from 'vitest';

import type { RecordIndex } from './recordIndex.ts';
import type { UsageRecord } from './types.ts';

import { conversationTable, latestConversations, usualFigures } from './conversations.ts';
import { messageCost } from './pricing.ts';
import { createRecordIndex, indexOf } from './recordIndex.ts';

function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 100, project: 'p', ts, ...extra };
}

const APP = { name: 'app', path: 's:\\Dev\\app' };
const OTHER = { name: 'other', path: 's:\\Dev\\other' };
const at = (ts: string) => Date.parse(ts);

describe('conversationTable', () => {
  const records = [
    rec('2026-10-01T10:00:00Z', { gitBranch: 'main', sessionId: 's1' }),
    rec('2026-10-01T11:00:00Z', { cwd: 'S:\\Dev\\app\\src', gitBranch: 'feature', sessionId: 's1' }),
    rec('2026-10-01T12:00:00Z', { cacheRead: 30, cacheWrite1h: 7, cacheWrite5m: 3, cwd: 'S:\\Dev\\other', gitBranch: 'feature', input: 10, sessionId: 's1', sidechain: true }),
    rec('2026-10-01T13:00:00Z', { cwd: 'S:\\Dev\\other', sessionId: 's2' }),
    rec('2026-10-01T14:00:00Z', { cwd: 'S:\\Dev\\lone' }),
  ];
  const table = conversationTable(createRecordIndex(records));

  it('sums each session over all its calls, under the directory it started in and its most used branch', () => {
    expect(table.sessions.get('s1')).toEqual({
      branch: 'feature',
      cost: records.slice(0, 3).reduce((sum, record) => sum + messageCost(record).cost, 0),
      first: at('2026-10-01T10:00:00Z'),
      last: at('2026-10-01T12:00:00Z'),
      project: APP,
      sessionId: 's1',
      tokens: 350,
    });
    expect(table.sessions.get('s2')).toMatchObject({ project: OTHER });
    expect(table.sessions.get('s2')).not.toHaveProperty('branch');
  });

  it('takes the branch first reached when two ran as many calls', () => {
    const tie = createRecordIndex([rec('2026-10-01T10:00:00Z', { gitBranch: 'b', sessionId: 's' }), rec('2026-10-01T11:00:00Z', { gitBranch: 'a', sessionId: 's' })]);
    expect(conversationTable(tie).sessions.get('s')!.branch).toBe('b');
  });

  it('gives a call without a session no conversation, and keeps its project', () => {
    expect([...table.sessions.keys()]).toEqual(['s1', 's2']);
    expect([...table.projects.values()].map(project => project.name).sort()).toEqual(['app', 'lone', 'other']);
  });

  const sorted = (index: RecordIndex) => {
    const { projects, sessions } = conversationTable(index);
    return {
      projects: [...projects].sort(([a], [b]) => a.localeCompare(b)),
      sessions: [...sessions].sort(([a], [b]) => a.localeCompare(b)),
    };
  };

  it.each([
    ['new calls are added', (stored: UsageRecord[]) => [...stored, rec('2026-10-01T15:00:00Z', { gitBranch: 'main', sessionId: 's1' }), rec('2026-10-01T16:00:00Z', { cwd: 'S:\\Dev\\new', sessionId: 's3' }), rec('2026-10-01T17:00:00Z', { cwd: 'S:\\Dev\\more' })]],
    ['the newest calls are replaced', (stored: UsageRecord[]) => [...stored.slice(0, 2), ...stored.slice(2).map(record => ({ ...record, output: record.output * 2 }))]],
    ['the newest calls are gone', (stored: UsageRecord[]) => [...stored.slice(0, 3), rec('2026-10-01T15:00:00Z', { sessionId: 's3' })]],
  ])('redoes what changed when %s, as a build from scratch would', (_, change) => {
    const stored = records.slice(0, 4);
    conversationTable(indexOf(stored));
    const next = change(stored);
    const extended = indexOf(next);
    expect(sorted(extended).sessions).toEqual(sorted(createRecordIndex(next)).sessions);
    // A project whose calls are gone may stay: its page then has no call in any range.
    expect(sorted(extended).projects).toEqual(expect.arrayContaining(sorted(createRecordIndex(next)).projects));
  });
});

describe('latestConversations', () => {
  const records = [
    rec('2026-10-01T10:00:00Z', { gitBranch: 'main', sessionId: 'a' }),
    rec('2026-10-01T11:00:00Z', { gitBranch: 'main', sessionId: 'b' }),
    rec('2026-10-01T12:00:00Z', { cwd: 'S:\\Dev\\other', sessionId: 'c' }),
    rec('2026-10-01T13:00:00Z', { cwd: 'S:\\Dev\\other', sessionId: 'd' }),
    rec('2026-10-01T14:00:00Z', { gitBranch: 'feature', sessionId: 'b' }),
    rec('2026-10-01T15:00:00Z'),
  ];
  const titles = { b: { title: 'Fix it' } };

  it('gives those whose last call is latest, latest first, a call without a session being of none', () => {
    const latest = latestConversations(createRecordIndex(records), 3, titles);
    expect(latest.map(conversation => conversation.sessionId)).toEqual(['b', 'd', 'c']);
  });

  it('sums each over all its calls, as the table does', () => {
    const index = createRecordIndex(records);
    const [b, d] = latestConversations(index, 2, titles);
    expect(b).toEqual({ branch: 'main', last: at('2026-10-01T14:00:00Z'), project: APP, sessionId: 'b', title: 'Fix it', tokens: 200 });
    expect(d).toEqual({ last: at('2026-10-01T13:00:00Z'), project: OTHER, sessionId: 'd', tokens: 100 });
    const table = conversationTable(index).sessions;
    for (const { title: _title, ...conversation } of [b!, d!])
      expect(table.get(conversation.sessionId)).toMatchObject(conversation);
  });

  it('gives fewer when fewer are stored', () => {
    expect(latestConversations(createRecordIndex([]), 3, {})).toEqual([]);
    expect(latestConversations(createRecordIndex(records.slice(0, 1)), 3, {})).toHaveLength(1);
  });
});

describe('usualFigures', () => {
  const session = (sessionId: string, output: number, hour: number) => rec(`2026-10-01T1${hour}:00:00Z`, { output, sessionId });

  it('takes the median tokens and cost of every stored conversation, not of its calls', () => {
    const records = [session('a', 100, 0), session('b', 200, 1), session('b', 200, 2), session('c', 9000, 3)];
    const usual = usualFigures(createRecordIndex(records));
    expect(usual.tokens).toBe(400);
    expect(usual.cost).toBeCloseTo(messageCost(records[1]!).cost * 2, 12);
  });

  it('takes the cache hit over every stored call, those without a session included', () => {
    const records = [rec('2026-10-01T10:00:00Z', { cacheRead: 60, input: 20, sessionId: 'a' }), rec('2026-10-01T11:00:00Z', { cacheRead: 30, cacheWrite1h: 40, cacheWrite5m: 50 })];
    expect(usualFigures(createRecordIndex(records)).cacheHit).toBe(90 / 200);
  });

  it('has no figure without a call', () => {
    expect(usualFigures(createRecordIndex([]))).toEqual({ cacheHit: undefined, cost: undefined, tokens: undefined });
  });
});
