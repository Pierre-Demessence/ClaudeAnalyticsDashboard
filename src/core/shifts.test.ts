// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { createRecordIndex } from './recordIndex.ts';
import { addSavings, shiftsOf } from './shifts.ts';

/** $20 of Opus 5.5 output by default. */
function rec(model: string): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: model, model, output: 1_000_000, project: 'p', ts: '2026-10-01T10:00:00Z' };
}

function savingsOf(models: string[]) {
  const index = createRecordIndex(models.map(rec));
  const sums = {};
  for (let i = 0; i < models.length; i++)
    addSavings(sums, index, i);
  return sums;
}

describe('addSavings', () => {
  it('adds the saving of a record to each pair leaving its family', () => {
    const sums = savingsOf(['claude-opus-5-5', 'claude-opus-5-5']);
    expect(Object.keys(sums).toSorted()).toEqual(['opus>fable', 'opus>haiku', 'opus>sonnet']);
    expect(sums).toMatchObject({ 'opus>fable': expect.closeTo(-60), 'opus>sonnet': expect.closeTo(20) });
  });

  it('leaves out a record of no named family, or without a price', () => {
    expect(savingsOf(['claude-mystery-1'])).toEqual({});
    expect(savingsOf(['claude-opus-9'])).toMatchObject({ 'opus>sonnet': 0 });
  });
});

describe('shiftsOf', () => {
  it('divides each saving by the cost and drops the pairs that save nothing', () => {
    expect(shiftsOf({ 'opus>haiku': 0, 'opus>sonnet': 10, 'sonnet>opus': -5 }, 40)).toEqual({ 'opus>sonnet': 0.25, 'sonnet>opus': -0.125 });
  });

  it('is empty without cost', () => {
    expect(shiftsOf({ 'opus>sonnet': 10 }, 0)).toEqual({});
  });
});
