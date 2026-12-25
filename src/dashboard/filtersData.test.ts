import { describe, expect, it, vi } from 'vitest';

import type { UsageAnswers } from '@/core/usageQueries';
import type { SeenName } from '@/dashboard/filtersData';

import { clearFilters, filterKinds, filterOptions, firstOf, pickedCount, pickedText, rememberNames } from '@/dashboard/filtersData';

const counts = (output: number) => ({ cacheRead: 0, cacheWrite: 0, input: 0, output });

const usage: UsageAnswers = {
  modelOptions: [{ ...counts(1), key: 'claude-haiku-4-5-20251001' }, { ...counts(2), key: 'claude-opus-5-5' }],
  projectOptions: [{ name: 'other', ...counts(1), key: 'p-other', path: 'S:\\Dev\\other' }, { name: 'app', ...counts(2), key: 'p-app', path: 'S:\\Dev\\app' }],
  branchOptions: [
    { name: 'main', ...counts(3), key: 'b-main', projectName: 'app' },
    { ...counts(9), key: '' },
    { name: 'fix', ...counts(5), key: 'b-fix', projectName: 'other' },
  ],
};

describe('filter options', () => {
  it('are the range\'s values by tokens, a branch with its project, and none for calls without a branch', () => {
    expect(filterOptions('branches', usage, [])!.map(o => [o.key, o.name, o.project, o.tokens])).toEqual([['b-fix', 'fix', 'other', 5], ['b-main', 'main', 'app', 3]]);
    expect(filterOptions('projects', usage, [])!.map(o => [o.key, o.name, o.path])).toEqual([['p-app', 'app', 'S:\\Dev\\app'], ['p-other', 'other', 'S:\\Dev\\other']]);
    expect(filterOptions('models', usage, [])!.map(o => o.name)).toEqual(['Opus 5.5', 'Haiku 4.5']);
  });

  it('are unknown until the range\'s values arrive', () => {
    expect(filterOptions('projects', undefined, ['p-app'])).toBeUndefined();
    expect(filterOptions('projects', {}, [])).toBeUndefined();
  });

  it('keep a picked value the range lacks, under the name an earlier range showed', () => {
    const seen = new Map<string, SeenName>();
    rememberNames(seen, usage);
    const later: UsageAnswers = { branchOptions: [], modelOptions: [], projectOptions: [] };
    expect(filterOptions('projects', later, ['p-app'], seen)).toEqual([{ name: 'app', key: 'p-app', path: 'S:\\Dev\\app' }]);
    expect(filterOptions('branches', later, ['b-fix'], seen)).toEqual([{ name: 'fix', key: 'b-fix', project: 'other' }]);
    // A model's id says its name, seen or not.
    expect(filterOptions('models', later, ['claude-sonnet-5-5'])).toEqual([{ name: 'Sonnet 5.5', key: 'claude-sonnet-5-5' }]);
    expect(filterOptions('projects', later, ['p-app'])).toEqual([{ key: 'p-app' }]);
    expect([...seen.keys()]).not.toContain('');
  });

  it('can be listed with some values on top, each part keeping its order', () => {
    const options = filterOptions('branches', usage, [])!;
    expect(firstOf(options, ['b-main']).map(o => o.key)).toEqual(['b-main', 'b-fix']);
    expect(firstOf(options, []).map(o => o.key)).toEqual(['b-fix', 'b-main']);
  });
});

describe('what a filter holds', () => {
  const options = filterOptions('projects', usage, [])!;

  it('reads All, the largest value picked, or that and, apart from the name, how many more', () => {
    expect(pickedText(options, [])).toEqual({ name: 'All' });
    expect(pickedText(options, ['p-other'])).toEqual({ name: 'other' });
    expect(pickedText(options, ['p-other', 'p-app'])).toEqual({ name: 'app', more: '+1' });
  });

  it('waits for the names, and says so for a value nobody saw', () => {
    expect(pickedText(undefined, ['p-app'])).toEqual({ name: '…' });
    expect(pickedText(filterOptions('projects', { projectOptions: [] }, ['p-gone']), ['p-gone'])).toEqual({ name: 'Not in this range' });
  });

  it('counts the values picked over all the filters', () => {
    expect(pickedCount(undefined)).toBe(0);
    expect(pickedCount({ branches: ['b'], models: ['m', 'n'], unit: 'usd' })).toBe(3);
  });
});

describe('the filters of Models', () => {
  it('are those but Model, one picked on another tab neither counted nor cleared', () => {
    expect(filterKinds(false, true).map(({ kind }) => kind)).toEqual(['projects', 'branches']);
    const filters = { branches: ['b'], models: ['m'], projects: ['p'], unit: 'usd' as const };
    expect(pickedCount(filters, false, true)).toBe(2);
    const onFilter = vi.fn();
    clearFilters({ filters, modelsPage: true, onFilter });
    expect(onFilter).toHaveBeenCalledWith({ models: ['m'], unit: 'usd' });
  });
});

describe('the filters of a project page', () => {
  it('are those but Project, a branch without the project it would repeat', () => {
    expect(filterKinds(true).map(({ kind }) => kind)).toEqual(['models', 'branches']);
    expect(filterOptions('branches', usage, [], undefined, true)!.map(o => [o.name, o.project])).toEqual([['fix', undefined], ['main', undefined]]);
  });

  it('neither count nor clear a project carried from another tab', () => {
    const filters = { models: ['m'], projects: ['p'], unit: 'usd' as const };
    expect(pickedCount(filters, true)).toBe(1);
    const onFilter = vi.fn();
    clearFilters({ filters, onFilter, projectPage: true });
    expect(onFilter).toHaveBeenCalledWith({ projects: ['p'], unit: 'usd' });
  });
});
