import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UsageRecord } from '@/core/types';
import type { UsageView } from '@/core/usageQueries';
import type { Summary } from '@/dashboard/api';

import { buildConversation } from '@/core/conversation';
import { QUALITY_FORMAT } from '@/core/quality';
import { buildRanged } from '@/core/ranged';
import { createRecordIndex } from '@/core/recordIndex';
import { buildSearch } from '@/core/search';
import { buildSummary } from '@/core/summary';
import { projectKey } from '@/core/usageQuery';
import { anonymizeConversation, anonymizeRanged, anonymizeSearch, anonymizeSummary, useAnonymize } from '@/dashboard/anonymize';

function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, cwd: 'S:\\Dev\\secret-app', gitBranch: 'feat/secret-branch', input: 0, key: ts + JSON.stringify(extra), model: 'claude-opus-5-5', output: 1_000_000, project: 'S--Dev-secret-app', sessionId: 's1', ts, ...extra };
}

const input = {
  endpointEnabled: false,
  now: Date.parse('2026-10-02T12:00:00Z'),
  planHistory: [],
  snapshots: [],
  timeZone: 'UTC',
  // A custom title and a first prompt as a title: both masked like an AI title.
  titles: { s1: { source: 'custom' as const, title: 'Fix the secret parser' }, s2: { source: 'prompt' as const, title: 'Rename the payroll module' } },
  records: [
    rec('2026-10-01T10:00:00Z', { skill: '/commit' }),
    rec('2026-10-01T11:00:00Z', { cwd: 'S:\\Dev\\other-repo', gitBranch: 'main', project: 'S--Dev-other-repo', sessionId: 's2' }),
  ],
};

function realSummary(): Summary {
  return { ...buildSummary(input), status: {} };
}

describe('anonymizeSummary', () => {
  it('leaves no project, path, branch or title in the summary', () => {
    const json = JSON.stringify(anonymizeSummary(realSummary()));
    for (const secret of ['secret-app', 'other-repo', 'secret-branch', 'secret parser', 'payroll', 'Dev'])
      expect(json).not.toContain(secret);
  });

  it('masks the projects of the week history and keeps its numbers', () => {
    const summary = realSummary();
    const masked = anonymizeSummary(summary);
    const projects = masked.weekHistory.weeks.flatMap(w => w.projects);
    expect(projects.length).toBeGreaterThan(0);
    expect(projects.every(p => /^Project \d+$/.test(p.name) && p.path === p.name)).toBe(true);
    expect(masked.weekHistory.weeks.map(w => w.projects.map(p => p.cost))).toEqual(summary.weekHistory.weeks.map(w => w.projects.map(p => p.cost)));
  });

  it('drops the last collector error, which can hold file paths', () => {
    const summary = realSummary();
    summary.status = { lastError: String.raw`ENOENT: no such file C:\Users\someone\.claude\projects\x` };
    const masked = anonymizeSummary(summary);
    expect(masked.status.lastError).toBeUndefined();
    expect(JSON.stringify(masked)).not.toContain('someone');
  });

  it('does not change the original', () => {
    const summary = realSummary();
    const before = JSON.stringify(summary);
    anonymizeSummary(summary);
    expect(JSON.stringify(summary)).toBe(before);
  });

  it('masks the conversation and the project of the week\'s biggest lever', () => {
    const real = realSummary();
    const project = { name: 'secret-app', key: 'k', path: 's:\\Dev\\secret-app' };
    const conversation = { branch: 'feat/secret-branch', project, sessionId: 's1', title: 'Fix the secret parser' };
    const [first] = anonymizeSummary(real).usage.recent.filter(row => row.sessionId === 's1');
    const levered = (lever: Summary['usage']['lever']) => anonymizeSummary({ ...real, usage: { ...real.usage, lever } }).usage.lever;

    const switches = levered({ amount: 2, conversation, count: 1, kind: 'switches' });
    expect(switches).toMatchObject({ amount: 2, conversation: { branch: first!.branch, project: first!.project, title: first!.title } });
    const gap = levered({ amount: 2, hit: 0.9, kind: 'project', project, usual: 0.97 });
    expect(gap).toMatchObject({ amount: 2, project: { key: 'k', ...first!.project } });
    for (const lever of [switches, gap]) {
      for (const secret of ['secret-app', 'secret-branch', 'secret parser', 'Dev'])
        expect(JSON.stringify(lever)).not.toContain(secret);
    }
    expect(anonymizeSummary(real).usage).not.toHaveProperty('lever');
  });

  it('masks the recent conversations, which read as their rows of the list do', () => {
    const real = realSummary();
    expect(real.usage.recent.map(conversation => conversation.title)).toEqual(['Rename the payroll module', 'Fix the secret parser']);
    const { recent } = anonymizeSummary(real).usage;
    const rows = anonymizeRanged(buildRanged(input, { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') }, undefined, { view: 'conversations' })).usage.conversationList!;
    for (const conversation of recent) {
      const row = rows.find(r => r.key === conversation.sessionId)!;
      expect([conversation.title, conversation.project.name, conversation.project.path, conversation.branch]).toEqual([row.name, row.projectName, row.projectPath, row.branch]);
    }
    expect(recent.map(conversation => conversation.tokens)).toEqual(real.usage.recent.map(conversation => conversation.tokens));
  });
});

describe('anonymizeRanged on the year in review', () => {
  it('names its projects as Projects does', () => {
    const range = { from: Date.parse('2026-01-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') };
    const named = (view: 'projects' | 'year') => anonymizeRanged(buildRanged(input, range, undefined, { view })).usage.projectList!.map(row => [row.key, row.name, row.path]);
    expect(named('year')).toEqual(named('projects'));
    expect(JSON.stringify(anonymizeRanged(buildRanged(input, range, undefined, { view: 'year' })))).not.toMatch(/secret|other-repo/);
  });
});

describe('anonymizeSearch', () => {
  const real = () => buildSearch(createRecordIndex(input.records), input.titles);

  it('leaves no project, path, branch or title in what the search names', () => {
    const json = JSON.stringify(anonymizeSearch(real()));
    for (const secret of ['secret-app', 'other-repo', 'secret-branch', 'secret parser', 'payroll', 'Dev'])
      expect(json).not.toContain(secret);
  });

  it('names a project and a conversation as the summary does, keys and figures kept', () => {
    const masked = anonymizeSearch(real());
    const { recent } = anonymizeSummary(realSummary()).usage;
    expect(masked.conversations).toEqual(recent);
    expect(masked.projects.map(project => project.name)).toEqual(recent.map(conversation => conversation.project.name));
    expect(masked.projects.map(({ name: _name, path: _path, ...rest }) => rest)).toEqual(real().projects.map(({ name: _name, path: _path, ...rest }) => rest));
  });

  it('keeps a missing title missing', () => {
    expect(anonymizeSearch(buildSearch(createRecordIndex(input.records), {})).conversations[0]).not.toHaveProperty('title');
  });
});

describe('anonymizeRanged', () => {
  const ranged = (view?: UsageView) => buildRanged(input, { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') }, undefined, { view });

  it('leaves no project, path, branch or title in the ranged views', () => {
    const json = JSON.stringify(anonymizeRanged(ranged()));
    for (const secret of ['secret-app', 'other-repo', 'secret-branch', 'secret parser', 'payroll', 'Dev'])
      expect(json).not.toContain(secret);
  });

  it('keeps the numbers, the range, the skills and the projects apart', () => {
    const real = ranged('tokens');
    const masked = anonymizeRanged(real);
    expect(masked.range).toEqual(real.range);
    expect(masked.breakdown.total).toEqual(real.breakdown.total);
    expect(anonymizeRanged(ranged('tools')).usage.bySkill!.map(row => row.key)).toContain('/commit');
    expect(real.usage.byBranch).toHaveLength(2);
    expect(masked.usage.byBranch!.map(b => [b.name, b.cost])).toEqual(real.usage.byBranch!.map(b => [expect.stringMatching(/^branch \d+$/), b.cost]));
    expect(new Set(masked.usage.byProject!.map(p => p.name)).size).toBe(2);
    expect(anonymizeRanged(ranged('conversations')).usage.conversationList!.map(c => c.name)).toEqual(expect.arrayContaining(['Conversation 1', 'Conversation 2']));
  });

  it('gives the same project the same label in every view', () => {
    const masked = anonymizeRanged(ranged('projects'));
    const fromList = masked.usage.projectList!.map(p => p.name);
    expect(fromList).toHaveLength(2);
    const others = [...masked.weekHistory.weeks, ...masked.sessions.windows].flatMap(w => w.projects.map(p => p.name));
    expect(others.length).toBeGreaterThan(0);
    for (const label of others)
      expect(fromList).toContain(label);
  });

  describe('usage rows', () => {
    // Queries by project, branch and conversation under names no card has.
    const queries = {
      branchRows: { query: { by: 'branch' } },
      conversationRows: { query: { by: 'conversation' } },
      projectRows: { query: { by: 'project' } },
    } as const;
    const withRows = () => {
      const real = ranged();
      const [first, second] = ranged('projects').usage.projectList!;
      const usage = {
        branchRows: [
          { name: 'feat/secret-branch', key: 'k1', projectName: first!.name, projectPath: first!.path },
          { name: 'main', key: 'k2', projectName: second!.name, projectPath: second!.path },
        ],
        conversationRows: [
          { name: 'Fix the secret parser', key: 's1', projectName: first!.name, projectPath: first!.path },
          { key: 's2', projectName: second!.name, projectPath: second!.path },
        ],
        projectRows: [
          { name: first!.name, cost: 1, key: 'p1', path: first!.path },
          { name: second!.name, cost: 2, key: 'p2', path: second!.path },
        ],
      };
      return { real: { ...real, usage: { ...real.usage, ...usage } }, usage };
    };

    it('masks the names a row carries as the lists do, and keeps a row without one without', () => {
      const { real } = withRows();
      const masked = anonymizeRanged(real, queries);
      const usage = masked.usage as unknown as ReturnType<typeof withRows>['usage'];
      const projects = anonymizeRanged(ranged('projects')).usage.projectList!.map(p => p.name);
      expect(usage.projectRows.map(row => [row.name, row.path, row.cost])).toEqual([[projects[0], projects[0], 1], [projects[1], projects[1], 2]]);
      expect(usage.branchRows.map(row => [row.name, row.projectName, row.projectPath])).toEqual([
        [expect.stringMatching(/^branch \d+$/), projects[0], projects[0]],
        [expect.stringMatching(/^branch \d+$/), projects[1], projects[1]],
      ]);
      const title = anonymizeRanged(ranged('conversations')).usage.conversationList!.find(row => row.key === 's1')!.name;
      expect(usage.conversationRows.map(row => row.name)).toEqual([title, undefined]);
      expect(usage.conversationRows[1]).not.toHaveProperty('name');
      expect(usage.conversationRows.map(row => row.projectName)).toEqual(projects);
      expect(usage.projectRows.map(row => row.key)).toEqual(['p1', 'p2']);
    });

    it('leaves none of them in the masked ranged views', () => {
      const json = JSON.stringify(anonymizeRanged(withRows().real, queries));
      for (const secret of ['secret-app', 'other-repo', 'secret-branch', 'secret parser', 'payroll', 'Dev'])
        expect(json).not.toContain(secret);
    });

    it('drops the rows of a query this client does not know instead of failing or showing them', () => {
      const { real } = withRows();
      const masked = anonymizeRanged(real);
      expect(masked.usage).not.toHaveProperty('projectRows');
      expect(JSON.stringify(masked)).not.toContain('secret-app');
    });
  });

  it('leaves no project, path, branch or title in the tools view, tool and skill names kept', () => {
    const range = { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') };
    // Every part of the section has something to show.
    const records = input.records.map(record => ({ ...record, commands: { git: 1 }, context: { Bash: { chars: 1, images: 0, results: 1 } }, errors: { Bash: { failed: 1 } }, format: QUALITY_FORMAT, promptId: record.key, tools: { Bash: 1 } }));
    const real = buildRanged({ ...input, records }, range, undefined, { previous: range, view: 'tools' });
    expect(JSON.stringify(real)).toContain('secret-branch');
    const masked = anonymizeRanged(real);
    const json = JSON.stringify(masked);
    for (const secret of ['secret-app', 'other-repo', 'secret-branch', 'secret parser', 'payroll', 'Dev'])
      expect(json).not.toContain(secret);
    expect(masked.tools).toEqual(real.tools);
    expect(masked.tools!.tools.map(tool => tool.name)).toEqual(['Bash']);
    expect(masked.usage.bySkill!.map(row => row.key)).toContain('/commit');
    expect(Object.keys(masked.usage)).toEqual(Object.keys(real.usage));
  });

  it.each(['activity', 'conversations', 'projects', 'tokens', 'tools'] as const)('masks the names in the usage answers of %s as in the lists', (view) => {
    const range = { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') };
    const real = buildRanged(input, range, undefined, { previous: range, view });
    expect(JSON.stringify(real.usage)).toContain('secret-branch');
    const masked = anonymizeRanged(real);
    expect(Object.keys(masked.usage)).toEqual(Object.keys(real.usage));
    const json = JSON.stringify(masked);
    for (const secret of ['secret-app', 'other-repo', 'secret-branch', 'secret parser', 'payroll', 'Dev'])
      expect(json).not.toContain(secret);
    // One project reads the same in the filter's options and in the list; branches too.
    expect(masked.usage.projectOptions!.map(row => row.name)).toEqual(expect.arrayContaining(anonymizeRanged(ranged('projects')).usage.projectList!.map(p => p.name)));
    const branches = anonymizeRanged(ranged('tokens')).usage.byBranch!.map(b => `${b.projectName} ${b.name}`);
    expect(masked.usage.branchOptions!.map(row => `${row.projectName} ${row.name}`).sort()).toEqual(branches.sort());
  });

  describe('a conversation page', () => {
    const range = { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') };
    const page = () => buildConversation(createRecordIndex(input.records), 's1', [], 'Fix the secret parser')!;

    it('masks its project, path, branch and title', () => {
      const real = page();
      expect(real).toMatchObject({ branch: 'feat/secret-branch', project: { name: 'secret-app' }, title: 'Fix the secret parser' });
      const masked = anonymizeConversation(real);
      const json = JSON.stringify(masked);
      for (const secret of ['secret-app', 'secret-branch', 'secret parser', 'Dev'])
        expect(json).not.toContain(secret);
      expect(masked.project.name).toMatch(/^Project \d+$/);
      expect(masked.totals).toEqual(real.totals);
      expect(real.title).toBe('Fix the secret parser');
    });

    it('reads as its row of the list does', () => {
      const [row] = anonymizeRanged(buildRanged(input, range, undefined, { view: 'conversations' })).usage.conversationList!.filter(r => r.key === 's1');
      const masked = anonymizeConversation(page());
      expect(masked.title).toBe(row!.name);
      expect(masked.project.name).toBe(row!.projectName);
      expect(masked.branch).toBe(row!.branch);
    });

    it('keeps a missing title and branch missing', () => {
      const masked = anonymizeConversation({ ...page(), branch: undefined, title: undefined });
      expect(masked.branch).toBeUndefined();
      expect(masked.title).toBeUndefined();
    });
  });

  describe('a project page', () => {
    const range = { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') };
    const paged = () => buildRanged(input, range, undefined, { page: projectKey('s:\\Dev\\secret-app'), previous: range, view: 'project' });

    it('masks the page\'s project, its conversations and its branches', () => {
      const real = paged();
      expect(real.project).toMatchObject({ name: 'secret-app' });
      expect(real.usage.conversationList![0]).toMatchObject({ branch: 'feat/secret-branch' });
      const masked = anonymizeRanged(real);
      const json = JSON.stringify(masked);
      for (const secret of ['secret-app', 'other-repo', 'secret-branch', 'secret parser', 'payroll', 'Dev'])
        expect(json).not.toContain(secret);
      expect(masked.project!.name).toMatch(/^Project \d+$/);
      expect(masked.project!.path).toBe(masked.project!.name);
      expect(masked.project!.usualCacheHit).toBe(real.project!.usualCacheHit);
      // The branch a conversation is under reads as its option does.
      expect(masked.usage.branchOptions!.map(row => row.name)).toContain(masked.usage.conversationList![0]!.branch);
    });

    it('reads a project and a conversation as every other answer does, whichever is masked first', () => {
      const [conversationsOfOther, projectsFirst] = [
        anonymizeRanged(buildRanged(input, range, { projects: [projectKey('s:\\Dev\\other-repo')] }, { view: 'conversations' })),
        anonymizeRanged(buildRanged(input, range, undefined, { view: 'projects' })),
      ];
      const page = anonymizeRanged(paged());
      const all = anonymizeRanged(buildRanged(input, range, undefined, { view: 'conversations' }));
      const nameOfKey = (rows: { key?: string; name?: string }[], key: string) => rows.find(row => row.key === key)!.name;
      const app = projectKey('s:\\Dev\\secret-app');
      expect(nameOfKey(projectsFirst.usage.projectList!, app)).toBe(page.project!.name);
      expect(nameOfKey(projectsFirst.usage.projectList!, app)).not.toBe(nameOfKey(projectsFirst.usage.projectList!, projectKey('s:\\Dev\\other-repo')));
      expect(nameOfKey(all.usage.conversationList!, 's2')).toBe(nameOfKey(conversationsOfOther.usage.conversationList!, 's2'));
      expect(nameOfKey(all.usage.conversationList!, 's1')).toBe(nameOfKey(page.usage.conversationList!, 's1'));
      // A range or a summary holding one call alone would number its names from 1, so labels handed out per answer
      // would differ from those of the whole range.
      for (const [i, key] of [app, projectKey('s:\\Dev\\other-repo')].entries()) {
        const record = input.records[i]!;
        const at = Date.parse(record.ts);
        const alone = anonymizeRanged(buildRanged(input, { from: at, to: at + 60_000 }, undefined, { view: 'conversations' }));
        expect(alone.usage.conversationList).toEqual([all.usage.conversationList!.find(row => row.key === record.sessionId)]);
        const summary = anonymizeSummary({ ...buildSummary({ ...input, records: [record] }), status: {} });
        const weeks = summary.weekHistory.weeks.flatMap(w => w.projects.map(p => p.name));
        expect(weeks).toEqual([nameOfKey(projectsFirst.usage.projectList!, key)]);
      }
    });
  });

  describe('the insights section', () => {
    const range = { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') };
    // A rewrite after a pause in a conversation far above the usual, in a project that reads less from the cache than
    // the other one does; then a call of no conversation, costly enough for the feed.
    const calls = [
      rec('2026-09-10T08:00:00Z', { cacheWrite1h: 1_000_000 }),
      rec('2026-09-10T11:00:00Z', { cacheWrite1h: 1_000_000 }),
      ...Array.from({ length: 100 }, (_, i) => rec(`2026-09-11T10:00:00.${String(i).padStart(3, '0')}Z`, { input: 100_000, output: 0, sessionId: 's1' })),
      ...Array.from({ length: 4 }, (_, i) => rec(`2026-09-12T0${i}:00:00Z`, { cacheRead: 20_000_000, cwd: 'S:\\Dev\\other-repo', gitBranch: 'main', output: 0, project: 'S--Dev-other-repo', sessionId: `cheap-${i}` })),
      rec('2026-09-13T08:00:00Z', { sessionId: undefined }),
    ];
    const real = () => buildRanged({ ...input, records: calls }, range, undefined, { view: 'insights' });

    it('leaves no project, path, branch or title in the tips and the feed, figures and keys kept', () => {
      const shown = real();
      const { feed, tips } = shown.insights!;
      expect(tips.map(tip => tip.kind)).toEqual(expect.arrayContaining(['pauses', 'project']));
      expect(feed.conversations.map(row => row.title)).toContain('Fix the secret parser');
      expect(feed.calls.some(row => row.sessionId === undefined)).toBe(true);
      expect(JSON.stringify(shown.insights)).toContain('secret-branch');

      const masked = anonymizeRanged(shown);
      const json = JSON.stringify(masked);
      for (const secret of ['secret-app', 'other-repo', 'secret-branch', 'secret parser', 'payroll', 'Dev'])
        expect(json).not.toContain(secret);
      expect(masked.insights!.feed.calls.map(row => [row.cost, row.sessionId, row.reason])).toEqual(feed.calls.map(row => [row.cost, row.sessionId, row.reason]));
      expect(masked.insights!.tips.map(tip => [tip.kind, tip.amount])).toEqual(tips.map(tip => [tip.kind, tip.amount]));
      expect(shown.insights!.feed).toEqual(feed);
    });

    it('names a project and a conversation as the other answers do', () => {
      const masked = anonymizeRanged(real());
      const rows = anonymizeRanged(buildRanged({ ...input, records: calls }, range, undefined, { view: 'conversations' })).usage.conversationList!;
      const row = rows.find(r => r.key === 's1')!;
      const names = { branch: row.branch, project: { name: row.projectName, path: row.projectPath }, title: row.name };
      expect(masked.insights!.feed.conversations.find(item => item.sessionId === 's1')).toMatchObject(names);
      expect(masked.insights!.feed.calls.find(item => item.sessionId === 's1')).toMatchObject(names);
      expect(masked.insights!.tips.find(tip => tip.kind === 'pauses')).toMatchObject({ conversation: names });
      expect(masked.insights!.tips.find(tip => tip.kind === 'project')).toMatchObject({ project: { name: row.projectName, key: projectKey('s:\\Dev\\secret-app'), path: row.projectPath } });
    });
  });

  it('names a value the same whatever the filters keep', () => {
    const many = { ...input, records: Array.from({ length: 8 }, (_, i) => rec(`2026-10-01T1${i}:00:00Z`, { gitBranch: `secret-${i}`, output: (8 - i) * 1_000_000 })) };
    const range = { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') };
    const all = buildRanged(many, range, undefined, { view: 'tokens' });
    // The last option: the one a filtered chart would label first, were labels handed out per answer.
    const last = all.usage.branchOptions!.at(-1)!.key!;
    const filtered = buildRanged(many, range, { branches: [last] }, { view: 'tokens' });
    const namesOf = (ranged: typeof all, query: 'branchOptions' | 'byBranch') => new Map(anonymizeRanged(ranged).usage[query]!.map(row => [row.key, row.name]));
    expect(namesOf(filtered, 'branchOptions')).toEqual(namesOf(all, 'branchOptions'));
    expect(namesOf(filtered, 'byBranch').get(last)).toBe(namesOf(all, 'branchOptions').get(last));
  });

  it('keeps a missing title missing and the projects\' numbers', () => {
    const real = ranged('conversations');
    delete real.usage.conversationList![0]!.name;
    expect(anonymizeRanged(real).usage.conversationList![0]).not.toHaveProperty('name');
    const projects = ranged('projects');
    expect(anonymizeRanged(projects).usage.projectList!.map(p => p.cost)).toEqual(projects.usage.projectList!.map(p => p.cost));
  });

  it('does not change the original', () => {
    const real = ranged('tokens');
    const before = JSON.stringify(real);
    anonymizeRanged(real);
    expect(JSON.stringify(real)).toBe(before);
  });
});

describe('useAnonymize', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('is off by default, toggles and remembers the choice', () => {
    const { result } = renderHook(() => useAnonymize());
    expect(result.current.anonymous).toBe(false);
    act(() => result.current.toggle());
    expect(result.current.anonymous).toBe(true);
    expect(renderHook(() => useAnonymize()).result.current.anonymous).toBe(true);
    act(() => result.current.toggle());
    expect(result.current.anonymous).toBe(false);
    expect(localStorage.getItem('cca-anonymize')).toBeNull();
  });

  it('still toggles for the page when storage throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const { result } = renderHook(() => useAnonymize());
    act(() => result.current.toggle());
    expect(result.current.anonymous).toBe(true);
  });
});
