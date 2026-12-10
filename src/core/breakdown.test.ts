import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { buildBreakdown, projectOf } from './breakdown.ts';
import { createRecordIndex } from './recordIndex.ts';

/** $20 of Opus 5.5 output per record by default. */
function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\app', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 1_000_000, project: 'S--Dev-app', sessionId: 's1', ts, ...extra };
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
    const breakdown = buildBreakdown([
      rec('2026-10-01T10:00:00Z', { cwd: 's:\\Dev\\app' }),
      rec('2026-10-01T10:05:00Z', { cwd: 'S:\\Dev\\app\\node_modules\\x' }),
      rec('2026-10-01T10:10:00Z', { cwd: 'S:\\Dev\\app\\docs', sidechain: true }),
      rec('2026-10-01T11:00:00Z', { cwd: 'S:\\Dev\\other', sessionId: 's2' }),
      rec('2026-10-01T12:00:00Z', { cwd: undefined, project: 'old-folder', sessionId: undefined }),
    ], {});
    expect(breakdown.projects.map(p => [p.path, p.cost])).toEqual([
      ['s:\\Dev\\app', 60],
      ['old-folder', 20],
      ['s:\\Dev\\other', 20],
    ]);
  });

  it('adds up conversations in different temp folders and worktrees as one project each', () => {
    const breakdown = buildBreakdown([
      rec('2026-10-01T10:00:00Z', { cwd: 'C:\\Users\\me\\AppData\\Local\\Temp\\run-a' }),
      rec('2026-10-01T11:00:00Z', { cwd: 'C:\\Users\\me\\AppData\\Local\\Temp\\run-b', sessionId: 's2' }),
      rec('2026-10-01T12:00:00Z', { cwd: 'S:\\Dev\\app', sessionId: 's3' }),
      rec('2026-10-01T13:00:00Z', { cwd: 'S:\\Dev\\app\\.claude\\worktrees\\fix', sessionId: 's4' }),
    ], {});
    expect(breakdown.projects.map(p => [p.name, p.cost])).toEqual([
      ['Temporary folders', 40],
      ['app', 40],
    ]);
  });

  it('keeps a conversation in its start directory when the period starts later', () => {
    const breakdown = buildBreakdown([
      rec('2026-09-20T10:00:00Z', { cwd: 'S:\\Dev\\app' }),
      rec('2026-10-01T10:00:00Z', { cwd: 'S:\\Dev\\app\\src' }),
    ], {}, Date.parse('2026-09-28T00:00:00Z'));
    expect(breakdown.projects.map(p => p.name)).toEqual(['app']);
    expect(breakdown.total).toEqual({ conversations: 1, cost: 20, messages: 1 });
  });

  it('splits cost by model, share of input from cache, and totals', () => {
    const breakdown = buildBreakdown([
      rec('2026-10-01T10:00:00Z', { cacheRead: 300, input: 100 }),
      rec('2026-10-01T10:01:00Z', { cacheWrite1h: 50, cacheWrite5m: 50, model: 'claude-haiku-4-5' }),
    ], {});
    const [project] = breakdown.projects;
    expect(project!.byModel['claude-opus-5-5']).toBeCloseTo(20.00046);
    expect(project!.byModel['claude-haiku-4-5']).toBeCloseTo(5.0001625);
    expect(project!.cacheShare).toBeCloseTo(300 / 500);
    expect(breakdown.total.messages).toBe(2);
  });

  it('splits main agent and subagents, effort for the main agent only, and thinking', () => {
    const breakdown = buildBreakdown([
      rec('2026-10-01T10:00:00Z', { effort: 'max', thinking: 500_000 }),
      rec('2026-10-01T10:01:00Z', { effort: 'medium' }),
      rec('2026-10-01T10:02:00Z', { effort: 'xhigh' }),
      rec('2026-10-01T10:03:00Z', { effort: 'medium' }),
      rec('2026-10-01T10:04:00Z', { sidechain: true }),
    ], {});
    expect(breakdown.agents).toEqual({ main: 80, subagents: 20 });
    expect(breakdown.effort).toEqual([
      { cost: 40, level: 'medium' },
      { cost: 20, level: 'xhigh' },
      { cost: 20, level: 'max' },
    ]);
    expect(breakdown.thinkingShare).toBeCloseTo(0.1);
  });

  it('groups surfaces by cost, a missing one included', () => {
    const breakdown = buildBreakdown([
      rec('2026-10-01T10:00:00Z', { entrypoint: 'cli' }),
      rec('2026-10-01T10:01:00Z', { entrypoint: 'claude-vscode' }),
      rec('2026-10-01T10:02:00Z', { entrypoint: 'claude-vscode' }),
      rec('2026-10-01T10:03:00Z'),
    ], {});
    expect(breakdown.surfaces).toEqual([
      { cost: 40, entrypoint: 'claude-vscode' },
      { cost: 20, entrypoint: 'cli' },
      { cost: 20, entrypoint: undefined },
    ]);
  });

  it('ranks conversations by in-period cost, with title and majority branch', () => {
    const records = [
      rec('2026-09-27T10:00:00Z', { sessionId: 'a' }),
      rec('2026-10-01T10:00:00Z', { gitBranch: 'main', sessionId: 'a' }),
      rec('2026-10-01T11:00:00Z', { gitBranch: 'feat', sessionId: 'b' }),
      rec('2026-10-01T11:30:00Z', { gitBranch: 'feat', sessionId: 'b', sidechain: true }),
      rec('2026-10-01T12:00:00Z', { gitBranch: 'main', sessionId: 'b' }),
    ];
    const breakdown = buildBreakdown(records, { b: { title: 'Fix the parser' } }, Date.parse('2026-09-28T00:00:00Z'));
    expect(breakdown.conversations).toEqual([
      {
        name: 'app',
        activeMs: 0,
        branch: 'feat',
        byModel: { 'claude-opus-5-5': 60 },
        cost: 60,
        messages: 3,
        path: 's:\\Dev\\app',
        sessionId: 'b',
        skills: [],
        start: '2026-10-01T11:00:00Z',
        subagentCost: 20,
        title: 'Fix the parser',
      },
      {
        name: 'app',
        activeMs: 0,
        branch: 'main',
        byModel: { 'claude-opus-5-5': 20 },
        cost: 20,
        messages: 1,
        path: 's:\\Dev\\app',
        sessionId: 'a',
        skills: [],
        start: '2026-10-01T10:00:00Z',
        subagentCost: 0,
        title: undefined,
      },
    ]);
  });

  it('measures the active time of each project and conversation on its own timeline, leaving out pauses over 15 minutes', () => {
    const { conversations, projects } = buildBreakdown([
      rec('2026-10-01T09:00:00Z'),
      rec('2026-10-01T10:00:00Z'),
      rec('2026-10-01T10:05:00Z', { sessionId: 's2' }),
      rec('2026-10-01T10:10:00Z', { sidechain: true }),
      rec('2026-10-01T10:12:00Z', { sessionId: 's2' }),
      rec('2026-10-01T10:30:00Z'),
      // A gap of exactly 15 minutes still counts.
      rec('2026-10-01T10:45:00Z'),
      rec('2026-10-01T10:50:00Z', { cwd: 'S:\\Dev\\other', sessionId: 's3' }),
    ], {}, Date.parse('2026-10-01T09:30:00Z'));
    const minutes = (ms: number) => ms / 60_000;
    expect(Object.fromEntries(conversations.map(c => [c.sessionId, minutes(c.activeMs)]))).toEqual({ s1: 25, s2: 7, s3: 0 });
    // Messages of s1 and s2 interleave, so the project counts their shared minutes once.
    expect(Object.fromEntries(projects.map(p => [p.name, minutes(p.activeMs)]))).toEqual({ app: 27, other: 0 });
  });

  it('lists the skills each conversation ran, costliest first, subagents under their conversation skill', () => {
    const { conversations } = buildBreakdown([
      rec('2026-10-01T10:00:00Z', { sessionId: 'a', skill: '/commit' }),
      rec('2026-10-01T10:05:00Z', { output: 3_000_000, sessionId: 'a', skill: '/review' }),
      rec('2026-10-01T10:06:00Z', { output: 3_000_000, sessionId: 'a', sidechain: true }),
      rec('2026-10-01T10:10:00Z', { sessionId: 'a' }),
      rec('2026-10-01T11:00:00Z', { sessionId: 'b' }),
      rec('2026-10-01T12:00:00Z', { sessionId: 'c', skill: '…' }),
    ], {});
    expect(Object.fromEntries(conversations.map(c => [c.sessionId, c.skills]))).toEqual({ a: ['/review', '/commit'], b: [], c: [] });
  });

  it('adds up the cost of each branch within its project, by message, subagents included', () => {
    const { projects } = buildBreakdown([
      rec('2026-10-01T10:00:00Z', { gitBranch: 'main' }),
      rec('2026-10-01T10:05:00Z', { gitBranch: 'feat', output: 3_000_000 }),
      rec('2026-10-01T10:06:00Z', { gitBranch: 'feat', sidechain: true }),
      rec('2026-10-01T10:10:00Z', { gitBranch: 'main' }),
      rec('2026-10-01T11:00:00Z', { cwd: 'S:\\Dev\\other', gitBranch: 'main', sessionId: 's2' }),
      rec('2026-10-01T12:00:00Z', { sessionId: 's3' }),
    ], {});
    const [app, other] = projects;
    expect(app!.branches).toEqual([
      { branch: 'feat', byModel: { 'claude-opus-5-5': 80 }, cost: 80 },
      { branch: 'main', byModel: { 'claude-opus-5-5': 40 }, cost: 40 },
    ]);
    expect(app!.noBranch).toEqual({ cost: 20 });
    expect(app!.otherBranches).toEqual({ cost: 0, count: 0 });
    expect(other!.branches.map(b => [b.branch, b.cost])).toEqual([['main', 20]]);
    expect(other!.noBranch).toEqual({ cost: 0 });
  });

  it('lists the 5 costliest branches of a project and groups the rest', () => {
    const records = Array.from({ length: 7 }, (_, i) => rec(`2026-10-01T${String(i).padStart(2, '0')}:00:00Z`, { gitBranch: `b${i}`, output: (i + 1) * 1_000_000 }));
    const [project] = buildBreakdown(records, {}).projects;
    expect(project!.branches.map(b => b.branch)).toEqual(['b6', 'b5', 'b4', 'b3', 'b2']);
    expect(project!.otherBranches).toEqual({ cost: 60, count: 2 });
  });

  it('keeps the 20 most expensive conversations and counts them all', () => {
    const records = Array.from({ length: 22 }, (_, i) => rec(`2026-10-01T${String(i).padStart(2, '0')}:00:00Z`, { output: (i + 1) * 1_000_000, sessionId: `s${i}` }));
    const { conversations, total } = buildBreakdown(records, {});
    const ids = conversations.map(c => c.sessionId);
    expect(ids).toHaveLength(20);
    expect(ids[0]).toBe('s21');
    expect(ids.at(-1)).toBe('s2');
    expect(total.conversations).toBe(22);
  });

  it('counts the conversations with a message in the period, one for several messages, none without a session', () => {
    const { total } = buildBreakdown([
      rec('2026-09-20T10:00:00Z', { sessionId: 'old' }),
      rec('2026-10-01T10:00:00Z', { sessionId: 'a' }),
      rec('2026-10-01T10:05:00Z', { sessionId: 'a' }),
      rec('2026-10-02T10:00:00Z', { sessionId: 'b' }),
      rec('2026-10-02T11:00:00Z', { sessionId: undefined }),
    ], {}, Date.parse('2026-10-01T00:00:00Z'));
    expect(total).toMatchObject({ conversations: 2, messages: 4 });
  });

  it('splits the output tokens by thinking, reply, tool and untracked, summing to the period total', () => {
    const breakdown = buildBreakdown([
      rec('2026-10-01T10:00:00Z', { output: 1000, thinking: 400, tools: { Bash: 1, Read: 1 } }),
      rec('2026-10-01T10:01:00Z', { output: 500, thinking: 100, tools: { mcp__plugin_playwright_playwright__browser_click: 1, mcp__plugin_playwright_playwright__browser_navigate: 1 } }),
      rec('2026-10-01T10:02:00Z', { output: 200, tools: {} }),
      rec('2026-10-01T10:03:00Z', { output: 300, thinking: 50 }),
      rec('2026-09-01T10:03:00Z', { output: 9999, tools: { Edit: 1 } }),
    ], {}, Date.parse('2026-09-28T00:00:00Z'));
    const { output } = breakdown;
    expect(output).toMatchObject({ otherTools: { count: 0, tokens: 0 }, reply: 200, thinking: 550, total: 2000, untracked: 250 });
    expect(output.tools).toEqual([
      { name: 'MCP playwright', tokens: 400 },
      { name: 'Bash', tokens: 300 },
      { name: 'Read', tokens: 300 },
    ]);
    const sum = output.reply + output.thinking + output.untracked + output.otherTools.tokens + output.tools.reduce((s, t) => s + t.tokens, 0);
    expect(sum).toBe(output.total);
  });

  it('keeps the largest tools and groups the rest', () => {
    const tools = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`Tool${String(i).padStart(2, '0')}`, 1]));
    const { output } = buildBreakdown([rec('2026-10-01T10:00:00Z', { output: 1200, tools })], {});
    expect(output.tools).toHaveLength(8);
    expect(output.otherTools).toEqual({ count: 4, tokens: 400 });
  });

  it('estimates the context each tool added by its message\'s tokenizer, an MCP server as one, within the period', () => {
    const { context } = buildBreakdown([
      rec('2026-10-01T10:00:00Z', { context: { Read: { chars: 4800, images: 0, results: 2 } } }),
      rec('2026-10-01T10:00:30Z', { context: { Read: { chars: 3000, images: 0, results: 1 } }, model: 'claude-haiku-4-5-20251001' }),
      rec('2026-10-01T10:01:00Z', { context: { mcp__plugin_playwright_playwright__browser_click: { chars: 48, images: 0, results: 1 }, mcp__plugin_playwright_playwright__browser_take_screenshot: { chars: 72, images: 2, results: 2 }, Read: { chars: 480, images: 0, results: 1 } } }),
      rec('2026-10-01T10:02:00Z', {}),
      rec('2026-09-01T10:03:00Z', { context: { Edit: { chars: 99_999, images: 9, results: 1 } } }),
    ], {}, Date.parse('2026-09-28T00:00:00Z'));
    expect(context.tools).toEqual([
      { name: 'MCP playwright', images: 2, tokens: 3250 },
      { name: 'Read', images: 0, tokens: 3200 },
    ]);
    expect(context).toMatchObject({ images: 2, otherTools: { count: 0, images: 0, tokens: 0 }, tokens: 6450 });
  });

  it('rounds a tool\'s context once, after adding up its messages', () => {
    const { context } = buildBreakdown(['10:00', '10:01', '10:02'].map(time => rec(`2026-10-01T${time}:00Z`, { context: { Read: { chars: 4, images: 0, results: 1 } } })), {});
    expect(context.tools).toEqual([{ name: 'Read', images: 0, tokens: 5 }]);
  });

  it('keeps the largest context tools and groups the rest', () => {
    const context = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`Tool${String(i).padStart(2, '0')}`, { chars: 240 * (i + 1), images: i === 0 ? 1 : 0, results: 1 }]));
    const split = buildBreakdown([rec('2026-10-01T10:00:00Z', { context })], {}).context;
    expect(split.tools).toHaveLength(8);
    expect(split.otherTools).toEqual({ count: 2, images: 0, tokens: 500 });
    expect(split.tokens).toBe(5500 + 1600);
  });

  it('splits cost and output tokens by skill, with the rest under no skill', () => {
    const breakdown = buildBreakdown([
      rec('2026-10-01T10:00:00Z', { output: 1_000_000, skill: '/commit' }),
      rec('2026-10-01T10:01:00Z', { output: 500_000, skill: '/commit' }),
      rec('2026-10-01T10:02:00Z', { output: 200_000, skill: 'superpowers:brainstorming' }),
      rec('2026-10-01T10:03:00Z', { output: 100_000 }),
      rec('2026-10-01T10:04:00Z', { output: 300_000, sidechain: true }),
    ], {});
    expect(breakdown.skills).toEqual([
      { name: '/commit', cost: 30, output: 1_500_000 },
      { name: 'superpowers:brainstorming', cost: 4, output: 200_000 },
    ]);
    expect(breakdown.noSkill).toEqual({ cost: 8, output: 400_000 });
    expect(breakdown.otherSkills).toEqual({ cost: 0, count: 0, output: 0 });
    expect(breakdown.total.cost).toBe(42);
  });

  it('gives a subagent the skill its conversation was under when it ran', () => {
    const breakdown = buildBreakdown([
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
    ], {});
    expect(breakdown.skills).toEqual([
      { name: '/commit', cost: 60, output: 3_000_000 },
      { name: 'other', cost: 20, output: 1_000_000 },
    ]);
    expect(breakdown.noSkill).toEqual({ cost: 80, output: 4_000_000 });
  });

  it('uses a main-agent message from before the period as the context of a subagent inside it', () => {
    const breakdown = buildBreakdown([
      rec('2026-09-20T10:00:00Z', { skill: '/commit' }),
      rec('2026-10-01T10:00:00Z', { sidechain: true }),
    ], {}, Date.parse('2026-09-28T00:00:00Z'));
    expect(breakdown.skills).toEqual([{ name: '/commit', cost: 20, output: 1_000_000 }]);
  });

  it('counts names no skill or command can have as no skill', () => {
    // Stored before the parser told a prompt quoting the command markup from a command.
    const breakdown = buildBreakdown([
      // eslint-disable-next-line no-template-curly-in-string -- the literal name found in stored data
      rec('2026-10-01T10:00:00Z', { skill: '${name}' }),
      rec('2026-10-01T10:01:00Z', { sidechain: true }),
      rec('2026-10-01T10:02:00Z', { skill: '…' }),
      rec('2026-10-01T10:03:00Z', { skill: '/impeccable:impeccable' }),
      rec('2026-10-01T10:04:00Z', { skill: 'apps/web:déployer' }),
    ], {});
    expect(breakdown.skills.map(skill => skill.name)).toEqual(['/impeccable:impeccable', 'apps/web:déployer']);
    expect(breakdown.noSkill.cost).toBe(60);
  });

  it('keeps the costliest skills and groups the rest', () => {
    const records = Array.from({ length: 11 }, (_, i) => rec(`2026-10-01T10:${String(i).padStart(2, '0')}:00Z`, { output: (i + 1) * 100_000, skill: `skill-${i}` }));
    const { otherSkills, skills } = buildBreakdown(records, {});
    expect(skills.map(s => s.name)).toEqual(['skill-10', 'skill-9', 'skill-8', 'skill-7', 'skill-6', 'skill-5', 'skill-4', 'skill-3']);
    expect(otherSkills).toEqual({ cost: 12, count: 3, output: 600_000 });
  });

  it('splits subagent cost by type, costliest first, with unrecorded types apart', () => {
    const { subagentTypes } = buildBreakdown([
      rec('2026-10-01T10:00:00Z'),
      rec('2026-10-01T10:01:00Z', { agentType: 'Explore', sidechain: true }),
      rec('2026-10-01T10:02:00Z', { agentType: 'general-purpose', output: 3_000_000, sidechain: true }),
      rec('2026-10-01T10:03:00Z', { agentType: 'Explore', sidechain: true }),
      rec('2026-10-01T10:04:00Z', { sidechain: true }),
    ], {});
    expect(subagentTypes).toEqual([
      { cost: 60, messages: 1, type: 'general-purpose' },
      { cost: 40, messages: 2, type: 'Explore' },
      { cost: 20, messages: 1, type: undefined },
    ]);
  });

  it('is empty without usage in the period', () => {
    const breakdown = buildBreakdown([rec('2026-09-01T10:00:00Z')], {}, Date.parse('2026-10-01T00:00:00Z'));
    expect(breakdown).toEqual({
      agents: { main: 0, subagents: 0 },
      context: { images: 0, otherTools: { count: 0, images: 0, tokens: 0 }, tokens: 0, tools: [] },
      conversations: [],
      effort: [],
      noSkill: { cost: 0, output: 0 },
      otherSkills: { cost: 0, count: 0, output: 0 },
      output: { otherTools: { count: 0, tokens: 0 }, reply: 0, thinking: 0, tools: [], total: 0, untracked: 0 },
      projects: [],
      skills: [],
      subagentTypes: [],
      surfaces: [],
      thinkingShare: 0,
      total: { conversations: 0, cost: 0, messages: 0 },
    });
  });
});

describe('buildBreakdown over a range', () => {
  it('stops before `to`, so two ranges that meet count each message once', () => {
    const records = [
      rec('2026-09-30T23:59:59Z'),
      rec('2026-10-01T00:00:00Z'),
      rec('2026-10-02T10:00:00Z'),
    ];
    const first = buildBreakdown(records, {}, Date.parse('2026-09-01T00:00:00Z'), Date.parse('2026-10-01T00:00:00Z'));
    const second = buildBreakdown(records, {}, Date.parse('2026-10-01T00:00:00Z'), Date.parse('2026-11-01T00:00:00Z'));
    expect(first.total.messages).toBe(1);
    expect(second.total.messages).toBe(2);
  });

  it('keeps a conversation under the directory it started in before the range', () => {
    const records = [
      rec('2026-08-01T10:00:00Z', { cwd: 'S:\Dev\app' }),
      rec('2026-10-01T10:00:00Z', { cwd: 'S:\Dev\app\docs' }),
    ];
    const { projects } = buildBreakdown(records, {}, Date.parse('2026-09-01T00:00:00Z'), Date.parse('2026-11-01T00:00:00Z'));
    expect(projects.map(p => p.path)).toEqual(['s:\Dev\app']);
  });

  it('takes a subagent skill from the conversation message before the range', () => {
    const records = [
      rec('2026-08-31T10:00:00Z', { skill: '/commit' }),
      rec('2026-10-01T10:00:00Z', { sidechain: true }),
    ];
    const { skills } = buildBreakdown(records, {}, Date.parse('2026-09-01T00:00:00Z'), Date.parse('2026-11-01T00:00:00Z'));
    expect(skills).toEqual([{ name: '/commit', cost: 20, output: 1_000_000 }]);
  });

  it('counts a message on the first instant of the range, and its conversation once', () => {
    const records = [
      rec('2026-08-31T23:59:59Z'),
      rec('2026-09-01T00:00:00Z'),
      rec('2026-10-01T00:00:00Z'),
    ];
    const { conversations, total } = buildBreakdown(records, {}, Date.parse('2026-09-01T00:00:00Z'), Date.parse('2026-10-01T00:00:00Z'));
    expect(total.messages).toBe(1);
    expect(conversations).toHaveLength(1);
    expect(conversations[0]!.start).toBe('2026-09-01T00:00:00Z');
  });

  it('gives the same numbers from an index built once as from the records', () => {
    const records = [rec('2026-08-01T10:00:00Z', { cwd: 'S:\Dev\app' }), rec('2026-10-01T10:00:00Z', { cwd: 'S:\Dev\app\docs', skill: '/x' }), rec('2026-10-01T10:01:00Z', { sidechain: true })];
    const range = [Date.parse('2026-09-01T00:00:00Z'), Date.parse('2026-11-01T00:00:00Z')] as const;
    expect(buildBreakdown(records, {}, ...range, createRecordIndex(records))).toEqual(buildBreakdown(records, {}, ...range));
  });
});
