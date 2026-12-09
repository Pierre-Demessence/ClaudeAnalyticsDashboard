import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { UsageRecord } from '@/core/types';
import type { Summary } from '@/dashboard/api';

import { buildRanged } from '@/core/ranged';
import { buildSummary } from '@/core/summary';
import { anonymizeRanged, anonymizeSummary, useAnonymize } from '@/dashboard/anonymize';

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
