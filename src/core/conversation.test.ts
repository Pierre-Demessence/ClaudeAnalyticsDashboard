import { describe, expect, it } from 'vitest';

import type { ApiEvent, UsageRecord } from './types.ts';

import { buildConversation, timesMedian } from './conversation.ts';
import { messageCost } from './pricing.ts';
import { createRecordIndex } from './recordIndex.ts';

function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 100, project: 'p', sessionId: 's', ts, ...extra };
}

const at = (ts: string) => Date.parse(ts);
const APP = { name: 'app', path: 's:\\Dev\\app' };

function compaction(ts: string, key = ts, sessionId = 's'): ApiEvent {
  return { key, kind: 'compaction', sessionId, ts };
}

describe('buildConversation', () => {
  const records = [
    rec('2026-10-01T10:00:00Z', { cacheRead: 30, cacheWrite1h: 7, cacheWrite5m: 3, format: 11, gitBranch: 'feat', input: 10, promptId: 'p1', skill: 'commit', tools: { Agent: 2, mcp__ctx__a: 1, mcp__ctx__b: 1 } }),
    rec('2026-10-01T10:01:00Z', { agentId: 'a1', agentType: 'Explore', format: 11, gitBranch: 'feat', model: 'claude-haiku-4-5', promptId: 'p1', sidechain: true, tools: { Read: 3 } }),
    rec('2026-10-01T10:02:00Z', { agentId: 'a2', agentType: 'Explore', format: 11, gitBranch: 'feat', model: 'claude-haiku-4-5', sidechain: true, tools: { Read: 1 } }),
    rec('2026-10-01T10:03:00Z', { agentId: 'a2', agentType: 'Explore', format: 11, gitBranch: 'main', model: 'claude-haiku-4-5', sidechain: true, tools: {} }),
    // 27 minutes later: a pause, not active time.
    rec('2026-10-01T10:30:00Z', { format: 11, gitBranch: 'feat', promptId: 'p2', tools: {} }),
    // Another conversation.
    rec('2026-10-01T10:31:00Z', { cwd: 'S:\\Dev\\other', sessionId: 'other', tools: { Bash: 9 } }),
  ];
  const own = records.slice(0, 5);
  const page = buildConversation(createRecordIndex(records), 's', [], 'Fix it')!;
  const costOf = (list: readonly UsageRecord[]) => list.reduce((sum, record) => sum + messageCost(record).cost, 0);

  it('names the conversation by its project, main branch and title', () => {
    expect(page).toMatchObject({ branch: 'feat', project: APP, sessionId: 's', title: 'Fix it' });
    expect(buildConversation(createRecordIndex(records), 'other', [])).not.toHaveProperty('title');
    expect(buildConversation(createRecordIndex(records), 'other', [])).not.toHaveProperty('branch');
  });

  it('sums every call of the conversation, pauses left out of the active time', () => {
    expect(page.totals).toMatchObject({
      activeMs: 3 * 60_000,
      cacheRead: 30,
      cacheWrite: 10,
      calls: 5,
      firstCall: at('2026-10-01T10:00:00Z'),
      input: 10,
      lastCall: at('2026-10-01T10:30:00Z'),
      output: 500,
      prompts: 2,
      uncovered: 0,
    });
    expect(page.totals.cost).toBeCloseTo(costOf(own), 12);
  });

  it('gives one row per call, with its agent and model', () => {
    expect(page.models).toEqual(['claude-opus-5-5', 'claude-haiku-4-5']);
    expect(page.calls.map(([ms, tokens, , agent, model]) => [ms, tokens, agent, model])).toEqual([
      [at('2026-10-01T10:00:00Z'), 150, 0, 0],
      [at('2026-10-01T10:01:00Z'), 100, 1, 1],
      [at('2026-10-01T10:02:00Z'), 100, 1, 1],
      [at('2026-10-01T10:03:00Z'), 100, 1, 1],
      [at('2026-10-01T10:30:00Z'), 100, 0, 0],
    ]);
    expect(page.calls.map(([, , cost]) => cost)).toEqual(own.map(record => messageCost(record).cost));
  });

  it('names the agents: the main one, and each subagent type with its number of subagents', () => {
    expect(page.agents).toEqual([{}, { runs: 2, subagent: true, type: 'Explore' }]);
  });

  it('gives a type with a call without an agent id no number of subagents, and keeps an unrecorded type apart', () => {
    const calls = [
      rec('2026-10-01T10:00:00Z'),
      rec('2026-10-01T10:01:00Z', { agentId: 'a1', agentType: 'reviewer', sidechain: true }),
      rec('2026-10-01T10:02:00Z', { agentType: 'reviewer', sidechain: true }),
      rec('2026-10-01T10:03:00Z', { agentId: 'a3', sidechain: true }),
    ];
    expect(buildConversation(createRecordIndex(calls), 's', [])!.agents).toEqual([{}, { subagent: true, type: 'reviewer' }, { runs: 1, subagent: true }]);
  });

  it('counts the calls per tool, an MCP server as one, subagents included', () => {
    expect(page.tools).toEqual([{ name: 'Read', calls: 4, errors: {} }, { name: 'Agent', calls: 2, errors: {} }, { name: 'MCP ctx', calls: 2, errors: {} }]);
  });

  it('counts the failed results per tool by reason, of calls with the quality fields only', () => {
    const result = { chars: 1, images: 0, results: 2 };
    const failing: Partial<UsageRecord> = { context: { Bash: result, mcp__ctx__a: result, mcp__ctx__b: result }, errors: { Bash: { failed: 1, timeout: 1 }, mcp__ctx__a: { failed: 1 }, mcp__ctx__b: { failed: 1 } }, tools: { Bash: 2, mcp__ctx__a: 2, mcp__ctx__b: 2 } };
    const calls = [
      rec('2026-10-01T10:00:00Z', { ...failing, format: 11 }),
      rec('2026-10-01T10:01:00Z', { ...failing, agentId: 'a1', errors: { Bash: { blocked: 1 } }, format: 11, sidechain: true }),
      // Read before failures were kept: its calls count, its errors say nothing.
      rec('2026-10-01T10:02:00Z', failing),
      // Its result has not arrived.
      rec('2026-10-01T10:03:00Z', { format: 11, tools: { Read: 1 } }),
      rec('2026-10-01T10:04:00Z', { ...failing, format: 11, sessionId: 'other' }),
    ];
    expect(buildConversation(createRecordIndex(calls), 's', [])!.tools).toEqual([
      { name: 'MCP ctx', calls: 12, errors: { failed: 2 } },
      { name: 'Bash', calls: 6, errors: { blocked: 1, failed: 1, timeout: 1 } },
      { name: 'Read', calls: 1, errors: {} },
    ]);
  });

  it('has no tool without a tool record', () => {
    expect(buildConversation(createRecordIndex([rec('2026-10-01T10:00:00Z')]), 's', [])!.tools).toEqual([]);
  });

  it('sums each skill, a subagent under the one its conversation ran then, most tokens first', () => {
    // The last call ran under none.
    expect(page.skills).toEqual([{ name: 'commit', cost: expect.closeTo(costOf(own.slice(0, 4)), 12), tokens: 450 }]);
    const two = [rec('2026-10-01T10:00:00Z', { skill: '/code-review' }), rec('2026-10-01T10:01:00Z', { output: 900, skill: 'commit' })];
    expect(buildConversation(createRecordIndex(two), 's', [])!.skills.map(skill => skill.name)).toEqual(['commit', '/code-review']);
  });

  it('counts the calls read without the fields prompts need', () => {
    const calls = [rec('2026-10-01T10:00:00Z'), rec('2026-10-01T10:01:00Z', { format: 11, promptId: 'p' })];
    expect(buildConversation(createRecordIndex(calls), 's', [])!.totals).toMatchObject({ calls: 2, prompts: 1, uncovered: 1 });
  });

  it('compares with the median of every stored conversation and the cache hit of every stored call', () => {
    const calls = [rec('2026-10-01T10:00:00Z', { output: 900 }), rec('2026-10-01T11:00:00Z', { sessionId: 'b' }), rec('2026-10-01T12:00:00Z', { cacheRead: 3, input: 1, output: 96, sessionId: 'c' })];
    expect(buildConversation(createRecordIndex(calls), 's', [])!.usual).toMatchObject({ cacheHit: 0.75, tokens: 100 });
  });

  it('counts the compactions of its own session\'s events only', () => {
    const calls = [rec('2026-10-01T10:00:00Z', { cacheRead: 900 }), rec('2026-10-01T10:02:00Z', { cacheRead: 100 })];
    const index = createRecordIndex(calls);
    expect(buildConversation(index, 's', [compaction('2026-10-01T10:01:00Z', 'a', 'other'), { key: 'h', kind: 'limit', sessionId: 's', ts: '2026-10-01T10:01:00Z' }])!.compactions).toEqual([]);
    expect(buildConversation(index, 's', [compaction('2026-10-01T10:01:00Z')])!.compactions).toEqual([1]);
  });

  describe('its cache grade', () => {
    // A pause outlives the 1-hour cache: the second call writes the same tokens again.
    const paused = (tokens: number) => createRecordIndex([
      rec('2026-10-01T10:00:00Z', { cacheWrite1h: tokens, output: 0 }),
      rec('2026-10-01T12:00:00Z', { cacheWrite1h: tokens, output: 0 }),
    ]);

    it('is the share of its whole cost that went to writing the cache again', () => {
      const { grade, totals } = buildConversation(paused(400_000), 's', [])!;
      // $8 a million tokens written for an hour, $0.20 read.
      expect(totals.cost).toBeCloseTo(6.4, 9);
      expect(grade!.lost).toBeCloseTo(400_000 * 7.8 / 1_000_000 / 6.4, 9);
      expect(grade!.letter).toBe('F');
    });

    it('is absent under $0.50', () => {
      expect(buildConversation(paused(20_000), 's', [])).not.toHaveProperty('grade');
    });

    it('takes a write after a compaction as no loss', () => {
      const calls = createRecordIndex([
        rec('2026-10-01T10:00:00Z', { cacheWrite1h: 400_000 }),
        rec('2026-10-01T10:02:00Z', { cacheWrite1h: 100_000 }),
      ]);
      expect(buildConversation(calls, 's', [compaction('2026-10-01T10:01:00Z')])!.grade).toEqual({ letter: 'A', lost: 0 });
    });
  });

  it('is nothing for a session without a stored call', () => {
    const index = createRecordIndex([...records, rec('2026-10-01T11:00:00Z', { sessionId: undefined })]);
    for (const id of ['nothing', '', '__proto__', 'constructor'])
      expect(buildConversation(index, id, []), id).toBeUndefined();
  });
});

describe('timesMedian', () => {
  it('says how many times the median a figure is, from twice it', () => {
    expect(timesMedian(199, 100)).toBeUndefined();
    expect(timesMedian(200, 100)).toBe(2);
    expect(timesMedian(650, 100)).toBe(6.5);
  });

  it('says nothing without a median to compare with', () => {
    expect(timesMedian(5, undefined)).toBeUndefined();
    expect(timesMedian(5, 0)).toBeUndefined();
  });
});
