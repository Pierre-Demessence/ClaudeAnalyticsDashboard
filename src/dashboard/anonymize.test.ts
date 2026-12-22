import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { buildConversation } from '@/core/conversation';
import { buildRanged } from '@/core/ranged';
import { createRecordIndex } from '@/core/recordIndex';
import { buildSummary } from '@/core/summary';
import { projectKey } from '@/core/usageQuery';
import { anonymizeConversation, anonymizeRanged, anonymizeSummary, useAnonymize } from '@/dashboard/anonymize';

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
});

describe('anonymizeRanged', () => {
  const ranged = () => buildRanged(input, { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') });

  it('leaves no project, path, branch or title in the ranged views', () => {
    const json = JSON.stringify(anonymizeRanged(ranged()));
    for (const secret of ['secret-app', 'other-repo', 'secret-branch', 'secret parser', 'payroll', 'Dev'])
      expect(json).not.toContain(secret);
  });

  it('keeps the numbers, the range and the projects apart', () => {
    const real = ranged();
    const masked = anonymizeRanged(real);
    expect(masked.range).toEqual(real.range);
    expect(masked.breakdown.total).toEqual(real.breakdown.total);
    expect(masked.breakdown.conversations.flatMap(c => c.skills)).toEqual(['/commit']);
    const branches = (summary: typeof real) => summary.breakdown.projects.flatMap(p => p.branches);
    expect(branches(real)).toHaveLength(2);
    expect(branches(masked).map(b => [b.branch, b.cost])).toEqual(branches(real).map(b => [expect.stringMatching(/^branch \d+$/), b.cost]));
    expect(new Set(masked.breakdown.projects.map(p => p.name)).size).toBe(2);
    expect(masked.breakdown.conversations.map(c => c.title)).toEqual(expect.arrayContaining(['Conversation 1', 'Conversation 2']));
  });

  it('gives the same project the same label in every view', () => {
    const masked = anonymizeRanged(ranged());
    const labels = (names: { name: string }[]) => names.map(p => p.name);
    const fromBreakdown = masked.breakdown.projects;
    expect(labels(fromBreakdown)).toHaveLength(2);
    const others = masked.weekHistory.weeks.flatMap(w => labels(w.projects)).concat(masked.sessions.windows.flatMap(w => labels(w.projects)));
    expect(others.length).toBeGreaterThan(0);
    for (const label of others)
      expect(labels(fromBreakdown)).toContain(label);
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
      const [first, second] = real.breakdown.projects;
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

    it('masks the names a row carries as the breakdown does, and keeps a row without one without', () => {
      const { real } = withRows();
      const masked = anonymizeRanged(real, queries);
      const usage = masked.usage as unknown as ReturnType<typeof withRows>['usage'];
      const projects = masked.breakdown.projects.map(p => p.name);
      expect(usage.projectRows.map(row => [row.name, row.path, row.cost])).toEqual([[projects[0], projects[0], 1], [projects[1], projects[1], 2]]);
      expect(usage.branchRows.map(row => [row.name, row.projectName, row.projectPath])).toEqual([
        [expect.stringMatching(/^branch \d+$/), projects[0], projects[0]],
        [expect.stringMatching(/^branch \d+$/), projects[1], projects[1]],
      ]);
      const titles = masked.breakdown.conversations.map(c => c.title);
      expect(usage.conversationRows.map(row => row.name)).toEqual([titles[0] ?? 'Conversation 1', undefined]);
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

  it.each(['activity', 'conversations', 'projects', 'tokens'] as const)('masks the names in the usage answers of %s as in the breakdown', (view) => {
    const range = { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') };
    const real = buildRanged(input, range, undefined, { previous: range, view });
    expect(JSON.stringify(real.usage)).toContain('secret-branch');
    const masked = anonymizeRanged(real);
    expect(Object.keys(masked.usage)).toEqual(Object.keys(real.usage));
    const json = JSON.stringify(masked);
    for (const secret of ['secret-app', 'other-repo', 'secret-branch', 'secret parser', 'payroll', 'Dev'])
      expect(json).not.toContain(secret);
    // One project reads the same in the filter's options and in the breakdown; branches too.
    expect(masked.usage.projectOptions!.map(row => row.name)).toEqual(expect.arrayContaining(masked.breakdown.projects.map(p => p.name)));
    const branches = masked.breakdown.projects.flatMap(p => p.branches.map(b => `${p.name} ${b.branch}`));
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

  it('names a value the same whatever the filters keep', () => {
    // More branches in one project than the breakdown names, so the usage answers hand out the rest of the labels.
    const many = { ...input, records: Array.from({ length: 8 }, (_, i) => rec(`2026-10-01T1${i}:00:00Z`, { gitBranch: `secret-${i}`, output: (8 - i) * 1_000_000 })) };
    const range = { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-03T00:00:00Z') };
    const all = buildRanged(many, range, undefined, { view: 'tokens' });
    // The last option the breakdown leaves unnamed: the one a filtered chart would label first.
    const named = new Set(all.breakdown.projects.flatMap(p => p.branches.map(b => b.branch)));
    const last = all.usage.branchOptions!.filter(row => !named.has(row.name!)).at(-1)!.key!;
    const filtered = buildRanged(many, range, { branches: [last] }, { view: 'tokens' });
    const namesOf = (ranged: typeof all, query: 'branchOptions' | 'byBranch') => new Map(anonymizeRanged(ranged).usage[query]!.map(row => [row.key, row.name]));
    expect(namesOf(filtered, 'branchOptions')).toEqual(namesOf(all, 'branchOptions'));
    expect(namesOf(filtered, 'byBranch').get(last)).toBe(namesOf(all, 'branchOptions').get(last));
  });

  it('keeps a missing title missing and the projects\' numbers', () => {
    const real = ranged();
    real.breakdown.conversations[0]!.title = undefined;
    const masked = anonymizeRanged(real);
    expect(masked.breakdown.conversations[0]!.title).toBeUndefined();
    expect(masked.breakdown.projects.map(p => p.cost)).toEqual(real.breakdown.projects.map(p => p.cost));
  });

  it('does not change the original', () => {
    const real = ranged();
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
