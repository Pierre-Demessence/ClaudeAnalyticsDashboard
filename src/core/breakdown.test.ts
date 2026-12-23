import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';
import type { Dimension, Measure, QueryContext } from './usageQuery.ts';

import { buildBreakdown, projectOf, sessionSkills } from './breakdown.ts';
import { createRecordIndex } from './recordIndex.ts';
import { runQuery } from './usageQuery.ts';

/** $20 of Opus 5.5 output per record by default. */
function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 1_000_000, project: 'S--Dev-app', sessionId: 's1', ts, ...extra };
}

const ctx: QueryContext = { resets: [], timeZone: 'UTC', titles: {} };

/** A usage query's rows over the records from `from`: what a list shows of each project, branch or conversation. */
function rows(records: UsageRecord[], by: Dimension, measures: Measure[], from = -Infinity, titles: QueryContext['titles'] = {}) {
  return runQuery(createRecordIndex(records), { from, to: Infinity }, { by, measures }, undefined, { ...ctx, titles });
}

describe('projectOf', () => {
  it('names a directory by its last segment and lower-cases the drive letter', () => {
    expect(projectOf('S:\\Dev\\Web\\app\\', 'x')).toEqual({ name: 'app', path: 's:\\Dev\\Web\\app' });
    expect(projectOf('/home/me/app', 'x')).toEqual({ name: 'app', path: '/home/me/app' });
  });

  it('falls back to the transcript folder without a directory', () => {
    expect(projectOf(undefined, 'S--Dev-app')).toEqual({ name: 'S--Dev-app', path: 'S--Dev-app' });
  });

  it('counts a Claude Code worktree as its repository', () => {
    expect(projectOf('S:\\Dev\\Web\\My App\\.claude\\worktrees\\delete-account', 'x')).toEqual({ name: 'My App', path: 's:\\Dev\\Web\\My App' });
    expect(projectOf('/home/me/app/.claude/worktrees/fix/', 'x')).toEqual({ name: 'app', path: '/home/me/app' });
    expect(projectOf('/home/me/app/.claude/worktrees/fix/src', 'x')).toEqual({ name: 'app', path: '/home/me/app' });
  });

  it('groups every folder under the temp directory into one project', () => {
    const windows = { name: 'Temporary folders', path: 'c:\\Users\\me\\AppData\\Local\\Temp' };
    expect(projectOf('C:\\Users\\me\\AppData\\Local\\Temp\\split-sim-1mfd2w', 'x')).toEqual(windows);
    expect(projectOf('c:\\Users\\me\\AppData\\Local\\Temp\\claude\\proj\\scratchpad\\lc', 'x')).toEqual(windows);
    expect(projectOf('/tmp/run-abc', 'x')).toEqual({ name: 'Temporary folders', path: '/tmp' });
    expect(projectOf('/var/folders/zz/abc123/T/run-abc', 'x')).toEqual({ name: 'Temporary folders', path: '/var/folders/zz/abc123/T' });
    expect(projectOf('/private/tmp/run-abc', 'x')).toEqual({ name: 'Temporary folders', path: '/private/tmp' });
    expect(projectOf('/home/me/tmpl', 'x')).toEqual({ name: 'tmpl', path: '/home/me/tmpl' });
  });
});

describe('buildBreakdown', () => {
  it('counts a conversation under the directory it started in', () => {
    const projects = rows([
      rec('2026-10-01T10:00:00Z', { cwd: 's:\\Dev\\app' }),
      rec('2026-10-01T10:05:00Z', { cwd: 'S:\\Dev\\app\\node_modules\\x' }),
      rec('2026-10-01T10:10:00Z', { cwd: 'S:\\Dev\\app\\docs', sidechain: true }),
      rec('2026-10-01T11:00:00Z', { cwd: 'S:\\Dev\\other', sessionId: 's2' }),
      rec('2026-10-01T12:00:00Z', { cwd: undefined, project: 'old-folder', sessionId: undefined }),
    ], 'project', ['cost']);
    expect(Object.fromEntries(projects.map(p => [p.path, p.cost]))).toEqual({ 'old-folder': 20, 's:\\Dev\\app': 60, 's:\\Dev\\other': 20 });
  });

  it('adds up conversations in different temp folders and worktrees as one project each', () => {
    const projects = rows([
      rec('2026-10-01T10:00:00Z', { cwd: 'C:\\Users\\me\\AppData\\Local\\Temp\\run-a' }),
      rec('2026-10-01T11:00:00Z', { cwd: 'C:\\Users\\me\\AppData\\Local\\Temp\\run-b', sessionId: 's2' }),
      rec('2026-10-01T12:00:00Z', { cwd: 'S:\\Dev\\app', sessionId: 's3' }),
      rec('2026-10-01T13:00:00Z', { cwd: 'S:\\Dev\\app\\.claude\\worktrees\\fix', sessionId: 's4' }),
    ], 'project', ['cost']);
    expect(Object.fromEntries(projects.map(p => [p.name, p.cost]))).toEqual({ 'app': 40, 'Temporary folders': 40 });
    expect(projects).toHaveLength(2);
  });

  it('keeps a conversation in its start directory when the period starts later', () => {
    const records = [
      rec('2026-09-20T10:00:00Z', { cwd: 'S:\\Dev\\app' }),
      rec('2026-10-01T10:00:00Z', { cwd: 'S:\\Dev\\app\\src' }),
    ];
    const from = Date.parse('2026-09-28T00:00:00Z');
    expect(rows(records, 'project', ['cost'], from).map(p => p.name)).toEqual(['app']);
    expect(buildBreakdown(records, from).total).toEqual({ conversations: 1, cost: 20, messages: 1 });
  });

  it('splits a project\'s cost by model, with the input it read from the cache', () => {
    const records = [
      rec('2026-10-01T10:00:00Z', { cacheRead: 300, input: 100 }),
      rec('2026-10-01T10:01:00Z', { cacheWrite1h: 50, cacheWrite5m: 50, model: 'claude-haiku-4-5' }),
    ];
    const split = runQuery(createRecordIndex(records), { from: -Infinity, to: Infinity }, { by: 'project', measures: ['cost'], split: 'model' }, undefined, ctx);
    const byModel = Object.fromEntries(split.map(row => [row.splitKey, row.cost]));
    expect(byModel['claude-opus-5-5']).toBeCloseTo(20.00046);
    expect(byModel['claude-haiku-4-5']).toBeCloseTo(5.0001625);
    expect(rows(records, 'project', ['cacheRead', 'cacheWrite', 'input'])).toMatchObject([{ cacheRead: 300, cacheWrite: 100, input: 100 }]);
    expect(buildBreakdown(records).total.messages).toBe(2);
  });

  it('gives each conversation its cost of the period, with its title and majority branch', () => {
    const records = [
      rec('2026-09-27T10:00:00Z', { sessionId: 'a' }),
      rec('2026-10-01T10:00:00Z', { gitBranch: 'main', sessionId: 'a' }),
      rec('2026-10-01T11:00:00Z', { gitBranch: 'feat', sessionId: 'b' }),
      rec('2026-10-01T11:30:00Z', { gitBranch: 'feat', sessionId: 'b', sidechain: true }),
      rec('2026-10-01T12:00:00Z', { gitBranch: 'main', sessionId: 'b' }),
    ];
    const conversations = rows(records, 'conversation', ['calls', 'cost', 'firstCall', 'subagentCost'], Date.parse('2026-09-28T00:00:00Z'), { b: { title: 'Fix the parser' } });
    expect(conversations).toMatchObject([
      { branch: 'main', calls: 1, cost: 20, firstCall: Date.parse('2026-10-01T10:00:00Z'), key: 'a', projectName: 'app', subagentCost: 0 },
      { name: 'Fix the parser', branch: 'feat', calls: 3, cost: 60, firstCall: Date.parse('2026-10-01T11:00:00Z'), key: 'b', projectName: 'app', subagentCost: 20 },
    ]);
    expect(conversations[0]).not.toHaveProperty('name');
  });

  it('measures the active time of each project and conversation on its own timeline, leaving out pauses over 15 minutes', () => {
    const records = [
      rec('2026-10-01T09:00:00Z'),
      rec('2026-10-01T10:00:00Z'),
      rec('2026-10-01T10:05:00Z', { sessionId: 's2' }),
      rec('2026-10-01T10:10:00Z', { sidechain: true }),
      rec('2026-10-01T10:12:00Z', { sessionId: 's2' }),
      rec('2026-10-01T10:30:00Z'),
      // A gap of exactly 15 minutes still counts.
      rec('2026-10-01T10:45:00Z'),
      rec('2026-10-01T10:50:00Z', { cwd: 'S:\\Dev\\other', sessionId: 's3' }),
    ];
    const from = Date.parse('2026-10-01T09:30:00Z');
    const minutes = (ms = 0) => ms / 60_000;
    expect(Object.fromEntries(rows(records, 'conversation', ['activeMs'], from).map(c => [c.key, minutes(c.activeMs)]))).toEqual({ s1: 25, s2: 7, s3: 0 });
    // Messages of s1 and s2 interleave, so the project counts their shared minutes once.
    expect(Object.fromEntries(rows(records, 'project', ['activeMs'], from).map(p => [p.name, minutes(p.activeMs)]))).toEqual({ app: 27, other: 0 });
  });

  it('adds up the cost of each branch within its project, by message, subagents included', () => {
    const branches = rows([
      rec('2026-10-01T10:00:00Z', { gitBranch: 'main' }),
      rec('2026-10-01T10:05:00Z', { gitBranch: 'feat', output: 3_000_000 }),
      rec('2026-10-01T10:06:00Z', { gitBranch: 'feat', sidechain: true }),
      rec('2026-10-01T10:10:00Z', { gitBranch: 'main' }),
      rec('2026-10-01T11:00:00Z', { cwd: 'S:\\Dev\\other', gitBranch: 'main', sessionId: 's2' }),
      rec('2026-10-01T12:00:00Z', { sessionId: 's3' }),
    ], 'branch', ['cost']);
    expect(Object.fromEntries(branches.map(b => [b.key ? `${b.projectName} ${b.name}` : 'No branch', b.cost]))).toEqual({ 'app feat': 80, 'app main': 40, 'No branch': 20, 'other main': 20 });
  });

  it('counts the conversations with a message in the period, one for several messages, none without a session', () => {
    const { total } = buildBreakdown([
      rec('2026-09-20T10:00:00Z', { sessionId: 'old' }),
      rec('2026-10-01T10:00:00Z', { sessionId: 'a' }),
      rec('2026-10-01T10:05:00Z', { sessionId: 'a' }),
      rec('2026-10-02T10:00:00Z', { sessionId: 'b' }),
      rec('2026-10-02T11:00:00Z', { sessionId: undefined }),
    ], Date.parse('2026-10-01T00:00:00Z'));
    expect(total).toMatchObject({ conversations: 2, messages: 4 });
  });

  it('is empty without usage in the period', () => {
    const breakdown = buildBreakdown([rec('2026-09-01T10:00:00Z')], Date.parse('2026-10-01T00:00:00Z'));
    expect(breakdown).toEqual({ total: { conversations: 0, cost: 0, messages: 0 } });
  });
});

describe('sessionSkills', () => {
  const skillsOf = (records: UsageRecord[]) => records.map(sessionSkills(createRecordIndex(records)));

  it('gives a subagent the skill its conversation was under when it ran', () => {
    expect(skillsOf([
      rec('2026-10-01T10:00:00Z', { skill: '/commit' }),
      rec('2026-10-01T10:01:00Z', { sidechain: true }),
      rec('2026-10-01T10:01:30Z', { sidechain: true }),
      // The next prompt ran without a skill: its subagents are not the skill's.
      rec('2026-10-01T10:05:00Z'),
      rec('2026-10-01T10:06:00Z', { sidechain: true }),
      // Another conversation's skill does not leak, and neither does a subagent before any main message.
      rec('2026-10-01T10:02:00Z', { sessionId: 's2', skill: 'other' }),
      rec('2026-10-01T09:00:00Z', { sidechain: true }),
      rec('2026-10-01T10:03:00Z', { sessionId: undefined, sidechain: true }),
    ])).toEqual(['/commit', '/commit', '/commit', undefined, undefined, 'other', undefined, undefined]);
  });

  it('counts names no skill or command can have as no skill', () => {
    // Stored before the parser told a prompt quoting the command markup from a command.
    expect(skillsOf([
      // eslint-disable-next-line no-template-curly-in-string -- the literal name found in stored data
      rec('2026-10-01T10:00:00Z', { skill: '${name}' }),
      rec('2026-10-01T10:01:00Z', { sidechain: true }),
      rec('2026-10-01T10:02:00Z', { skill: '…' }),
      rec('2026-10-01T10:03:00Z', { skill: '/impeccable:impeccable' }),
      rec('2026-10-01T10:04:00Z', { skill: 'apps/web:déployer' }),
    ])).toEqual([undefined, undefined, undefined, '/impeccable:impeccable', 'apps/web:déployer']);
  });
});

describe('buildBreakdown over a range', () => {
  it('stops before `to`, so two ranges that meet count each message once', () => {
    const records = [
      rec('2026-09-30T23:59:59Z'),
      rec('2026-10-01T00:00:00Z'),
      rec('2026-10-02T10:00:00Z'),
    ];
    const first = buildBreakdown(records, Date.parse('2026-09-01T00:00:00Z'), Date.parse('2026-10-01T00:00:00Z'));
    const second = buildBreakdown(records, Date.parse('2026-10-01T00:00:00Z'), Date.parse('2026-11-01T00:00:00Z'));
    expect(first.total.messages).toBe(1);
    expect(second.total.messages).toBe(2);
  });

  it('keeps a conversation under the directory it started in before the range', () => {
    const records = [
      rec('2026-08-01T10:00:00Z', { cwd: 'S:\Dev\app' }),
      rec('2026-10-01T10:00:00Z', { cwd: 'S:\Dev\app\docs' }),
    ];
    expect(rows(records, 'project', ['cost'], Date.parse('2026-09-01T00:00:00Z')).map(p => p.path)).toEqual(['s:\Dev\app']);
  });

  it('takes a subagent skill from the conversation message before the range', () => {
    const records = [
      rec('2026-08-31T10:00:00Z', { skill: '/commit' }),
      rec('2026-10-01T10:00:00Z', { sidechain: true }),
    ];
    expect(rows(records, 'skill', ['cost'], Date.parse('2026-09-01T00:00:00Z'))).toMatchObject([{ cost: 20, key: '/commit' }]);
  });

  it('counts a message on the first instant of the range, and its conversation once', () => {
    const records = [
      rec('2026-08-31T23:59:59Z'),
      rec('2026-09-01T00:00:00Z'),
      rec('2026-10-01T00:00:00Z'),
    ];
    const { total } = buildBreakdown(records, Date.parse('2026-09-01T00:00:00Z'), Date.parse('2026-10-01T00:00:00Z'));
    expect(total).toEqual({ conversations: 1, cost: 20, messages: 1 });
  });

  it('gives the same numbers from an index built once as from the records', () => {
    const records = [rec('2026-08-01T10:00:00Z', { cwd: 'S:\Dev\app' }), rec('2026-10-01T10:00:00Z', { cwd: 'S:\Dev\app\docs', skill: '/x' }), rec('2026-10-01T10:01:00Z', { sidechain: true })];
    const range = [Date.parse('2026-09-01T00:00:00Z'), Date.parse('2026-11-01T00:00:00Z')] as const;
    expect(buildBreakdown(records, ...range, createRecordIndex(records))).toEqual(buildBreakdown(records, ...range));
  });
});
