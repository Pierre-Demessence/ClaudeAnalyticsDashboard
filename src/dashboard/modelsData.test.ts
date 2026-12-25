import { describe, expect, it } from 'vitest';

import type { ModelUsage } from '@/core/modelUse';

import { daysUsed, modelRows, shareText, typeRows } from '@/dashboard/modelsData';

const DAY = Date.parse('2026-12-02T12:00:00Z');

function usage(model: string, extra: Partial<ModelUsage> = {}): ModelUsage {
  return { calls: 10, cost: 1, firstCall: DAY, lastCall: DAY, model, prompts: 1, subagentCalls: 0, subagents: 1, tokens: 100, uncovered: 0, ...extra };
}

describe('modelRows', () => {
  const models = [
    usage('claude-fable-5-2'),
    usage('claude-haiku-4-5', { firstCall: DAY + 1000, subagentCalls: 3, tokens: 50 }),
    usage('claude-haiku-4-5-20251001', { lastCall: DAY + 5000, subagentCalls: 4, tokens: 50 }),
    usage('claude-sonnet-5-5', { prompts: 5, tokens: 600 }),
    usage('claude-sonnet-10-1', { tokens: 100 }),
    usage('claude-opus-5-5', { prompts: 2 }),
    usage('something-else'),
  ];
  const { families, versions } = modelRows(models);

  it('lists the families in their fixed order, their versions summed', () => {
    expect(families.map(row => row.name)).toEqual(['Opus', 'Sonnet', 'Haiku', 'Fable', 'Other']);
    expect(families[2]).toMatchObject({ calls: 20, cost: 2, prompts: 2, subagentCalls: 7, subagents: 2, tokens: 100 });
  });

  it('lists the versions in the families\' order, the newest first, a dated id with its version', () => {
    expect(versions.map(row => row.name)).toEqual(['Opus 5.5', 'Sonnet 10.1', 'Sonnet 5.5', 'Haiku 4.5', 'Fable 5.2', 'something-else']);
    expect(versions[3]).toMatchObject({ firstCall: DAY, lastCall: DAY + 5000, tokens: 100 });
  });

  it('gives each column shares that add up to the whole, and marks the largest among the rows listed', () => {
    for (const column of ['prompts', 'subagents', 'tokens', 'cost'] as const)
      expect(families.reduce((sum, row) => sum + row.shares[column]!, 0)).toBeCloseTo(1);
    expect(families.filter(row => row.largest.has('tokens')).map(row => row.name)).toEqual(['Sonnet']);
    expect(versions.filter(row => row.largest.has('tokens')).map(row => row.name)).toEqual(['Sonnet 5.5']);
    // Haiku's two ids make its cost the largest of the families, not of the versions.
    expect(families.filter(row => row.largest.has('cost')).map(row => row.name)).toEqual(['Sonnet', 'Haiku']);
  });

  it('has no prompt share once too many calls were read without the fields prompts need', () => {
    expect(modelRows([usage('claude-opus-5-5', { calls: 100, uncovered: 0 })]).promptsKnown).toBe(true);
    const unknown = modelRows([usage('claude-opus-5-5', { calls: 100, uncovered: 1 })]);
    expect(unknown.promptsKnown).toBe(false);
    expect(unknown.families[0]!.shares).not.toHaveProperty('prompts');
    expect(unknown.versions[0]!.shares).toHaveProperty('tokens', 1);
    // Whichever model they ran on.
    expect(modelRows([usage('claude-opus-5-5'), usage('claude-sonnet-5-5', { uncovered: 5 })]).promptsKnown).toBe(false);
  });

  it('has no share of a column with nothing in it', () => {
    const [row] = modelRows([usage('claude-opus-5-5', { cost: 0, subagents: 0 })]).families;
    expect(Object.keys(row!.shares).sort()).toEqual(['prompts', 'tokens']);
    expect(row!.largest.has('subagents')).toBe(false);
  });
});

describe('shareText', () => {
  it('never rounds a part to nothing or to the whole', () => {
    expect([0, 0.003, 0.01, 0.5, 0.994, 0.997, 1].map(shareText)).toEqual(['0%', '<1%', '1%', '50%', '99%', '>99%', '100%']);
    expect(shareText(undefined)).toBe('—');
  });
});

describe('daysUsed', () => {
  const written = (first: string, last: string) => daysUsed(Date.parse(`${first}T12:00:00Z`), Date.parse(`${last}T12:00:00Z`), 'UTC');

  it('writes the month once within a month, and the years only when they differ', () => {
    expect(written('2026-12-02', '2026-12-20')).toBe('2 – 20 Dec');
    expect(written('2026-12-21', '2026-12-21')).toBe('21 Dec');
    expect(written('2026-11-28', '2026-12-03')).toBe('28 Nov – 3 Dec');
  });

  it('writes two years on two lines, too long for one', () => {
    expect(written('2025-12-28', '2026-01-03')).toBe('28 Dec 2025 –\n3 Jan 2026');
  });

  it('takes the local day', () => {
    const late = Date.parse('2026-12-02T23:30:00Z');
    expect(daysUsed(late, late, 'Europe/Paris')).toBe('3 Dec');
  });
});

describe('typeRows', () => {
  const type = (name: string, sonnet: number, haiku = 0) => ({ families: { sonnet, ...haiku > 0 && { haiku } }, type: name });

  it('lists the six largest types, then the others as one row, each split by family', () => {
    const rows = typeRows([type('a', 90, 10), type('b', 80), type('c', 70), type('?', 60), type('e', 50), type('f', 40), type('g', 3, 1), type('h', 2)]);
    expect(rows.map(row => [row.name, row.total])).toEqual([['a', 100], ['b', 80], ['c', 70], ['Unknown', 60], ['e', 50], ['f', 40], ['2 more types', 6]]);
    expect(rows[0]!.parts.map(part => [part.series.label, part.value])).toEqual([['Sonnet', 90], ['Haiku', 10]]);
    expect(rows[6]).toMatchObject({ more: true });
    expect(rows[6]!.parts.map(part => [part.series.label, part.value])).toEqual([['Sonnet', 5], ['Haiku', 1]]);
  });

  it('has no row for the others with six types, and says "type" for one', () => {
    const six = Array.from({ length: 6 }, (_, i) => type(`t${i}`, 6 - i));
    expect(typeRows(six)).toHaveLength(6);
    expect(typeRows([...six, type('last', 1)]).at(-1)!.name).toBe('1 more type');
  });
});
