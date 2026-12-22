import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { createRecordIndex } from './recordIndex.ts';
import { buildSearch } from './search.ts';
import { projectKey } from './usageQuery.ts';

function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 1, cacheWrite1h: 2, cacheWrite5m: 3, cwd: 'S:\\Dev\\app', input: 4, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 90, project: 'p', ts, ...extra };
}

const at = (ts: string) => Date.parse(ts);

describe('buildSearch', () => {
  const records = [
    // Older than any range the dashboard offers by default.
    rec('2020-01-01T10:00:00Z', { cwd: 'S:\\Dev\\old', sessionId: 'old' }),
    rec('2026-10-01T10:00:00Z', { gitBranch: 'main', sessionId: 's1' }),
    rec('2026-10-01T11:00:00Z', { sessionId: 's2' }),
    rec('2026-10-01T12:00:00Z', { sessionId: 's1' }),
    // Without a session: in its project's figures, in no conversation.
    rec('2026-10-01T13:00:00Z', { cwd: 'S:\\Dev\\lone' }),
  ];
  const answer = buildSearch(createRecordIndex(records), { s1: { title: 'Fix it' } });

  it('names every project of all time, latest first, with its conversations, last call and tokens', () => {
    expect(answer.projects).toEqual([
      { name: 'lone', conversations: 0, key: projectKey('s:\\Dev\\lone'), last: at('2026-10-01T13:00:00Z'), path: 's:\\Dev\\lone', tokens: 100 },
      { name: 'app', conversations: 2, key: projectKey('s:\\Dev\\app'), last: at('2026-10-01T12:00:00Z'), path: 's:\\Dev\\app', tokens: 300 },
      { name: 'old', conversations: 1, key: projectKey('s:\\Dev\\old'), last: at('2020-01-01T10:00:00Z'), path: 's:\\Dev\\old', tokens: 100 },
    ]);
  });

  it('names every conversation of all time, latest first, its title joined by session id', () => {
    expect(answer.conversations.map(conversation => conversation.sessionId)).toEqual(['s1', 's2', 'old']);
    expect(answer.conversations[0]).toEqual({ branch: 'main', last: at('2026-10-01T12:00:00Z'), project: { name: 'app', path: 's:\\Dev\\app' }, sessionId: 's1', title: 'Fix it', tokens: 200 });
    expect(answer.conversations[1]).not.toHaveProperty('title');
  });

  it('orders conversations of one last call by session id, whatever the records came in', () => {
    const tied = [rec('2026-10-01T10:00:00Z', { sessionId: 'b' }), rec('2026-10-01T10:00:00Z', { sessionId: 'a' })];
    expect(buildSearch(createRecordIndex(tied), {}).conversations.map(conversation => conversation.sessionId)).toEqual(['a', 'b']);
  });

  it('is empty without a call', () => {
    expect(buildSearch(createRecordIndex([]), {})).toEqual({ conversations: [], projects: [] });
  });
});
