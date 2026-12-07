import { describe, expect, it } from 'vitest';

import { DAY_MS } from '@/core/calibration';
import { branchRows, isUniform, ratioText, skillRows, usageDays } from '@/dashboard/costsData';

describe('isUniform', () => {
  it('is true when every row reads the same', () => {
    expect(isUniform(['0%', '0%', '0%'])).toBe(true);
  });

  it('is false when one row differs', () => {
    expect(isUniform(['0%', '1%', '0%'])).toBe(false);
  });

  it('is false for one row or none, which have nothing to compare', () => {
    expect(isUniform(['0%'])).toBe(false);
    expect(isUniform([])).toBe(false);
  });
});

describe('ratioText', () => {
  it('keeps a decimal under 10 and rounds from 10', () => {
    expect(ratioText(4.26)).toBe('4.3×');
    expect(ratioText(21.6)).toBe('22×');
  });
});

describe('usageDays', () => {
  const ctx = { firstMessage: 100 * DAY_MS, now: 110 * DAY_MS };

  it('counts from the first message to now, inside the range', () => {
    expect(usageDays({ from: 0, to: 200 * DAY_MS }, ctx)).toBe(10);
    expect(usageDays({ from: 105 * DAY_MS, to: 108 * DAY_MS }, ctx)).toBe(3);
  });

  it('is 0 before the first message and after now', () => {
    expect(usageDays({ from: 0, to: 50 * DAY_MS }, ctx)).toBe(0);
    expect(usageDays({ from: 120 * DAY_MS, to: 130 * DAY_MS }, ctx)).toBe(0);
  });

  it('counts the whole range without a first message', () => {
    expect(usageDays({ from: 105 * DAY_MS, to: 108 * DAY_MS }, { now: 110 * DAY_MS })).toBe(3);
  });
});

describe('branchRows', () => {
  const branch = (name: string, cost: number) => ({ branch: name, byModel: { 'claude-opus-5-5': cost }, cost });

  it('puts the cost under no branch last, after the grouped rest', () => {
    const rows = branchRows({ branches: [branch('feat', 5)], noBranch: { cost: 20 }, otherBranches: { cost: 2, count: 3 } });
    expect(rows.map(row => [row.name, row.muted, row.byModel !== undefined])).toEqual([
      ['feat', false, true],
      ['Other branches (3)', true, false],
      ['No branch', true, false],
    ]);
  });

  it('has no grouped or no-branch row without a rest', () => {
    const rows = branchRows({ branches: [branch('feat', 5)], noBranch: { cost: 0 }, otherBranches: { cost: 0, count: 0 } });
    expect(rows.map(row => row.name)).toEqual(['feat']);
  });
});

describe('skillRows', () => {
  const skills = [{ name: '/commit', cost: 5, output: 50 }];
  const noSkill = { cost: 20, output: 200 };

  it('puts the cost under no skill last, after the grouped rest', () => {
    const rows = skillRows({ noSkill, otherSkills: { cost: 2, count: 3, output: 20 }, skills });
    expect(rows.map(row => [row.name, row.muted, row.scaled])).toEqual([
      ['/commit', false, true],
      ['Other skills (3)', true, true],
      ['No skill', true, false],
    ]);
  });

  it('has no grouped row without a rest', () => {
    const rows = skillRows({ noSkill, otherSkills: { cost: 0, count: 0, output: 0 }, skills });
    expect(rows.map(row => row.name)).toEqual(['/commit', 'No skill']);
  });
});
