import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { messageCost, saving } from './pricing.ts';
import { createRecordIndex, indexOf } from './recordIndex.ts';

const at = (ts: string) => Date.parse(ts);

function rec(ts: string, extra: Partial<UsageRecord> = {}): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: ts + (extra.sessionId ?? ''), model: 'claude-opus-5-5', output: 1_000_000, project: 'p', ts, ...extra };
}

const stamps = (records: readonly UsageRecord[]) => records.map(r => r.ts.slice(11, 16));

describe('createRecordIndex', () => {
  const records = [rec('2026-10-01T10:00:00Z'), rec('2026-10-01T12:00:00Z'), rec('2026-10-01T14:00:00Z'), rec('2026-10-02T10:00:00Z')];

  it('keeps records that come in time order as they are', () => {
    const index = createRecordIndex(records);
    expect(index.records).toBe(records);
    expect(index.origin(2)).toBe(2);
  });

  it('sorts others by time, ties in input order, and remembers where each stood', () => {
    const input = [rec('2026-10-01T12:00:00Z', { key: 'late' }), rec('2026-10-01T10:00:00Z', { key: 'tie-a' }), rec('2026-10-01T10:00:00Z', { key: 'tie-b' })];
    const index = createRecordIndex(input);
    expect(index.records.map(r => r.key)).toEqual(['tie-a', 'tie-b', 'late']);
    expect([0, 1, 2].map(i => index.origin(i))).toEqual([1, 2, 0]);
    expect(Array.from(index.times)).toEqual([at('2026-10-01T10:00:00Z'), at('2026-10-01T10:00:00Z'), at('2026-10-01T12:00:00Z')]);
    expect(input[0]!.key).toBe('late');
  });

  it('prices each record once, with the cost the pricing table gives', () => {
    const index = createRecordIndex([rec('2026-10-01T10:00:00Z', { model: 'claude-haiku-4-5' }), rec('2026-10-01T11:00:00Z', { model: 'mystery-1' })]);
    expect(Array.from(index.costs)).toEqual(index.records.map(r => messageCost(r).cost));
    expect(index.costs[1]).toBe(0);
    expect([...index.models].sort()).toEqual(['claude-haiku-4-5', 'mystery-1']);
  });

  it('has nothing for no records', () => {
    const index = createRecordIndex([]);
    expect(index.between(0, Infinity)).toEqual([]);
    expect(index.costBetween(0, Infinity)).toBe(0);
    expect(index.sessionsTouching(0, Infinity)).toEqual([]);
  });

  describe('between', () => {
    it('holds the records from the start up to, not including, the end', () => {
      const index = createRecordIndex(records);
      expect(stamps(index.between(at('2026-10-01T10:00:00Z'), at('2026-10-01T14:00:00Z')))).toEqual(['10:00', '12:00']);
      expect(stamps(index.between(at('2026-10-01T10:00:01Z'), at('2026-10-01T14:00:01Z')))).toEqual(['12:00', '14:00']);
    });

    it('is open on the sides given as infinite', () => {
      const index = createRecordIndex(records);
      expect(index.between(-Infinity, Infinity)).toHaveLength(4);
      expect(stamps(index.between(at('2026-10-01T13:00:00Z'), Infinity))).toEqual(['14:00', '10:00']);
    });

    it('is empty for a span that ends where it starts or before', () => {
      const index = createRecordIndex(records);
      expect(index.between(at('2026-10-01T12:00:00Z'), at('2026-10-01T12:00:00Z'))).toEqual([]);
      expect(index.between(at('2026-10-02T00:00:00Z'), at('2026-10-01T00:00:00Z'))).toEqual([]);
    });
  });

  describe('costBetween', () => {
    it('sums the costs of the span, edges as `between`', () => {
      const index = createRecordIndex(records);
      expect(index.costBetween(at('2026-10-01T10:00:00Z'), at('2026-10-01T14:00:00Z'))).toBe(40);
      expect(index.costBetween(at('2026-10-01T14:00:00Z'), at('2026-10-01T14:00:00Z'))).toBe(0);
      expect(index.costBetween(at('2026-10-03T00:00:00Z'), Infinity)).toBe(0);
    });

    it('adds the costs in time order, as one running total', () => {
      const costs = Array.from({ length: 200 }, (_, i) => rec(new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString(), { input: 33 * i, output: 1234 + i * 7 }));
      const index = createRecordIndex(costs);
      let total = 0;
      for (const cost of index.costs)
        total += cost;
      expect(index.costBetween(-Infinity, Infinity)).toBe(total);
    });
  });

  it('gives the saving of a record per target, as `saving` does', () => {
    const index = createRecordIndex([rec('2026-10-01T10:00:00Z', { input: 5000 }), rec('2026-10-01T11:00:00Z', { model: 'claude-sonnet-5-5' })]);
    const first = index.records[0]!;
    expect(index.savings(0)).toEqual({ fable: saving(first, 'fable'), haiku: saving(first, 'haiku'), opus: saving(first, 'opus'), sonnet: saving(first, 'sonnet') });
    expect(index.savings(0).sonnet).toBeGreaterThan(0);
    expect(index.savings(0).fable).toBeLessThan(0);
    expect(index.savings(1).opus).toBeLessThan(0);
  });

  it('gives the savings of the record at a sorted position', () => {
    const earlier = rec('2026-10-01T10:00:00Z', { input: 5000 });
    const later = rec('2026-10-02T10:00:00Z', { model: 'claude-sonnet-5-5' });
    const index = createRecordIndex([later, earlier]);
    expect(index.savings(0).sonnet).toBe(saving(earlier, 'sonnet'));
    expect(index.savings(1).opus).toBe(saving(later, 'opus'));
  });

  it('keeps the savings of a record across builds, and gives a copy of it savings of its own', () => {
    const first = rec('2026-10-01T10:00:00Z', { input: 5000 });
    const worked = createRecordIndex([first]).savings(0).sonnet;
    expect(worked).toBe(saving(first, 'sonnet'));

    // A record is never changed in the app; changing this one shows a second build reads the kept value, not the tokens.
    const copy = { ...first, input: 500_000 };
    (first as { input: number }).input = 500_000;
    expect(saving(copy, 'sonnet')).not.toBe(worked);
    expect(createRecordIndex([first]).savings(0).sonnet).toBe(worked);
    expect(createRecordIndex([copy]).savings(0).sonnet).toBe(saving(copy, 'sonnet'));
    expect(createRecordIndex([first, copy]).savings(1).sonnet).toBe(saving(copy, 'sonnet'));
  });

  describe('sessions', () => {
    const conversation = [
      rec('2026-09-01T10:00:00Z', { cwd: 'a', sessionId: 'old' }),
      rec('2026-10-01T10:00:00Z', { cwd: 'b', sessionId: 'long' }),
      rec('2026-10-05T10:00:00Z', { sessionId: 'quiet' }),
      rec('2026-10-10T09:00:00Z', { sessionId: 'long' }),
      rec('2026-10-10T10:00:00Z', {}),
      rec('2026-10-10T11:00:00Z', { sessionId: 'long' }),
    ];

    it('lists the records of one session, oldest first', () => {
      const index = createRecordIndex(conversation);
      expect(stamps(index.sessionRecords('long'))).toEqual(['10:00', '09:00', '11:00']);
      expect(index.sessionRecords('nobody')).toEqual([]);
    });

    it('lists whole sessions that have a record in the span, even from before it', () => {
      const index = createRecordIndex(conversation);
      const touching = index.sessionsTouching(at('2026-10-10T00:00:00Z'), at('2026-10-11T00:00:00Z'));
      expect(touching.map(r => `${r.sessionId}@${r.ts.slice(5, 10)}`)).toEqual(['long@10-01', 'long@10-10', 'long@10-10']);
    });

    it('counts a record on the start of the span, not one on its end', () => {
      const index = createRecordIndex(conversation);
      expect(index.sessionsTouching(at('2026-10-10T09:00:00Z'), at('2026-10-10T10:00:00Z')).map(r => r.sessionId)).toEqual(['long', 'long', 'long']);
      expect(index.sessionsTouching(at('2026-10-10T09:00:01Z'), at('2026-10-10T11:00:00Z'))).toEqual([]);
    });

    it('leaves out records without a session', () => {
      const index = createRecordIndex(conversation);
      expect(index.sessionsTouching(-Infinity, Infinity).every(r => r.sessionId)).toBe(true);
    });
  });
});

describe('indexOf', () => {
  const same = (kept: ReturnType<typeof indexOf>, built: ReturnType<typeof createRecordIndex>) => {
    expect(Array.from(kept.times)).toEqual(Array.from(built.times));
    expect(Array.from(kept.costs)).toEqual(Array.from(built.costs));
    expect(kept.records).toEqual(built.records);
    expect([...kept.models]).toEqual([...built.models]);
  };

  it('gives the kept index for the same array of the same length', () => {
    const records = [rec('2026-10-01T10:00:00Z'), rec('2026-10-01T12:00:00Z')];
    const first = indexOf(records);
    expect(indexOf(records)).toBe(first);
    same(first, createRecordIndex(records));
  });

  it('keeps the index of an array that comes unsorted', () => {
    const records = [rec('2026-10-01T12:00:00Z'), rec('2026-10-01T10:00:00Z')];
    const first = indexOf(records);
    expect(indexOf(records)).toBe(first);
    same(first, createRecordIndex(records));
  });

  it('builds again when records are pushed onto the array, leaving the previous index as it was', () => {
    const records = [rec('2026-10-01T10:00:00Z'), rec('2026-10-01T12:00:00Z')];
    const first = indexOf(records);
    const before = Array.from(first.times);
    records.push(rec('2026-10-02T10:00:00Z', { model: 'claude-haiku-4-5' }));
    const second = indexOf(records);
    expect(second).not.toBe(first);
    same(second, createRecordIndex(records));
    expect(second.times).toHaveLength(3);
    expect(Array.from(first.times)).toEqual(before);
    expect(indexOf(records)).toBe(second);
  });

  it('builds from scratch for another array, equal or shorter', () => {
    const records = [rec('2026-10-01T10:00:00Z'), rec('2026-10-01T12:00:00Z'), rec('2026-10-01T14:00:00Z')];
    const first = indexOf(records);
    const copy = [...records];
    const second = indexOf(copy);
    expect(second).not.toBe(first);
    same(second, createRecordIndex(copy));
    const shorter = records.slice(0, 2);
    const third = indexOf(shorter);
    expect(third).not.toBe(second);
    same(third, createRecordIndex(shorter));
    expect(third.times).toHaveLength(2);
  });

  it('indexes no records', () => {
    const none: UsageRecord[] = [];
    expect(indexOf(none).costBetween(0, Infinity)).toBe(0);
    expect(indexOf(none)).toBe(indexOf(none));
  });
});
