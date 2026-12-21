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
    expect(kept.costBetween(-Infinity, Infinity)).toBe(built.costBetween(-Infinity, Infinity));
    expect(kept.sessionsTouching(-Infinity, Infinity)).toEqual(built.sessionsTouching(-Infinity, Infinity));
    for (const id of new Set(built.records.map(r => r.sessionId)))
      expect(kept.sessionRecords(id ?? '')).toEqual(built.sessionRecords(id ?? ''));
    for (let i = 0; i < built.records.length; i++) {
      expect(kept.origin(i)).toBe(built.origin(i));
      expect(kept.costBetween(built.times[i]!, built.times[built.records.length - 1]!)).toBe(built.costBetween(built.times[i]!, built.times[built.records.length - 1]!));
      expect(kept.lowerBound(built.times[i]!)).toBe(built.lowerBound(built.times[i]!));
    }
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
    expect(indexOf([])).not.toBe(indexOf(none));
    same(indexOf([rec('2026-10-01T10:00:00Z')]), createRecordIndex([rec('2026-10-01T10:00:00Z')]));
    same(indexOf([]), createRecordIndex([]));
  });

  describe('after a write', () => {
    it('hands a derived value on with the time it still holds up to', () => {
      const first = [rec('2026-10-01T10:00:00Z'), rec('2026-10-02T10:00:00Z'), rec('2026-10-03T10:00:00Z')];
      const handed: ({ since: number; value: string } | undefined)[] = [];
      const read = (records: readonly UsageRecord[], value: string) => indexOf(records).derived<string>('v', (previous) => {
        handed.push(previous);
        return value;
      });
      expect(read(first, 'a')).toBe('a');
      expect(read(first, 'b')).toBe('a');
      // Unread across a write that replaces the last record, then one that only adds: the first change counts.
      const second = [first[0]!, first[1]!, { ...first[2]! }];
      indexOf(second);
      read([...second, rec('2026-10-04T10:00:00Z')], 'c');
      // A write that shares every record, and an index built from scratch.
      const third = [...second, rec('2026-10-04T10:00:00Z')];
      read(third, 'd');
      read([...third], 'e');
      read([rec('2026-10-09T10:00:00Z')], 'f');
      expect(handed).toEqual([
        undefined,
        { since: at('2026-10-03T10:00:00Z'), value: 'a' },
        { since: at('2026-10-04T10:00:00Z'), value: 'c' },
        { since: Infinity, value: 'd' },
        undefined,
      ]);
    });

    const day = (d: number, hour = 10) => `2026-10-${String(d).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00Z`;
    const base = () => [
      rec(day(1), { sessionId: 'a' }),
      rec(day(2), { model: 'claude-haiku-4-5', sessionId: 'b' }),
      rec(day(3), { sessionId: 'a' }),
      rec(day(4), { model: 'mystery-1' }),
      rec(day(5), { sessionId: 'b' }),
    ];
    /** What a collector run hands over: the older records are the same objects, the newest ones new copies. */
    const written = (records: readonly UsageRecord[], keep: number, more: readonly UsageRecord[]) => [
      ...records.slice(0, keep),
      ...records.slice(keep).map(r => ({ ...r })),
      ...more,
    ];
    /** The members of an index that must not change when a later one is built from it. */
    const snapshot = (index: ReturnType<typeof indexOf>) => ({
      costs: Array.from(index.costs),
      models: [...index.models],
      sessions: ['a', 'b', 'c'].map(id => index.sessionRecords(id).map(r => r.key)),
      times: Array.from(index.times),
    });

    it('indexes only what follows the shared records, as a full build would', () => {
      const first = base();
      const previous = indexOf(first);
      previous.sessionRecords('a');
      const before = snapshot(previous);
      const second = written(first, 3, [rec(day(6), { model: 'claude-sonnet-5-5', sessionId: 'c' }), rec(day(6, 12), { sessionId: 'a' })]);
      const next = indexOf(second);
      expect(next).not.toBe(previous);
      expect(next.records).toBe(second);
      same(next, createRecordIndex(second));
      expect([...next.models]).toEqual(['claude-opus-5-5', 'claude-haiku-4-5', 'mystery-1', 'claude-sonnet-5-5']);
      expect(snapshot(previous)).toEqual(before);
      expect(previous.records).toBe(first);
    });

    it('carries the session lists over, cutting those of replaced records and sharing none it changes', () => {
      const first = base();
      const previous = indexOf(first);
      const listA = previous.sessionRecords('a');
      previous.sessionRecords('b');
      const second = written(first, 2, [rec(day(7), { sessionId: 'a' })]);
      const next = indexOf(second);
      same(next, createRecordIndex(second));
      expect(next.sessionRecords('a').map(r => r.ts)).toEqual([day(1), day(3), day(7)]);
      expect(next.sessionRecords('b').map(r => r.ts)).toEqual([day(2), day(5)]);
      expect(listA.map(r => r.ts)).toEqual([day(1), day(3)]);
      expect(previous.sessionRecords('a').map(r => r.ts)).toEqual([day(1), day(3)]);
    });

    it('builds the session map on first use when the previous index never made one', () => {
      const first = base();
      indexOf(first);
      const second = written(first, 4, [rec(day(6), { sessionId: 'c' })]);
      same(indexOf(second), createRecordIndex(second));
    });

    it('drops the models of the records it leaves behind and keeps the order the models first appear in', () => {
      const first = base();
      indexOf(first);
      const second = [first[0]!, { ...first[1]!, model: 'claude-sonnet-5-5' }, rec(day(6), { model: 'claude-haiku-4-5' })];
      const next = indexOf(second);
      expect([...next.models]).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5']);
      same(next, createRecordIndex(second));
    });

    it('extends an index that was itself extended, and one built from a pushed array', () => {
      const first = base();
      const a = indexOf(first);
      first.push(rec(day(6), { sessionId: 'c' }));
      const b = indexOf(first);
      expect(b).not.toBe(a);
      same(b, createRecordIndex(first));
      const second = [...first, rec(day(7), { sessionId: 'a' })];
      const c = indexOf(second);
      expect(c.records).toBe(second);
      same(c, createRecordIndex(second));
      const third = written(second, 6, [rec(day(8))]);
      same(indexOf(third), createRecordIndex(third));
      expect(a.times).toHaveLength(5);
      expect(b.times).toHaveLength(6);
    });

    it('keeps a shorter array that is a prefix, and one that shares only a prefix', () => {
      const first = base();
      indexOf(first);
      const prefix = first.slice(0, 3);
      same(indexOf(prefix), createRecordIndex(prefix));
      const shared = [first[0]!, first[1]!, { ...first[2]! }, rec(day(9))];
      same(indexOf(shared), createRecordIndex(shared));
    });

    it('takes records at the time of the last shared one', () => {
      const first = base();
      indexOf(first);
      const second = [...first, rec(day(5), { key: 'tie-a' }), rec(day(5), { key: 'tie-b', sessionId: 'a' })];
      const next = indexOf(second);
      same(next, createRecordIndex(second));
      expect(next.records).toBe(second);
    });

    it('indexes from scratch when the new records start before the shared ones end, or are unsorted', () => {
      const first = base();
      indexOf(first);
      const earlier = [...first, rec(day(2, 12), { key: 'early', sessionId: 'a' })];
      const a = indexOf(earlier);
      same(a, createRecordIndex(earlier));
      expect(a.records).not.toBe(earlier);
      const unsorted = [...earlier, rec(day(9)), rec(day(8))];
      same(indexOf(unsorted), createRecordIndex(unsorted));
    });

    it('indexes from scratch after an index built from an unsorted array', () => {
      const first = [rec(day(3)), rec(day(1)), rec(day(2))];
      indexOf(first);
      const second = [...first, rec(day(4))];
      same(indexOf(second), createRecordIndex(second));
    });

    it('indexes from scratch when nothing is shared, and when a key that sits in two files replaced the first record', () => {
      const first = base();
      indexOf(first);
      const other = base();
      same(indexOf(other), createRecordIndex(other));
      const replaced = [{ ...other[0]! }, ...other.slice(1), rec(day(6))];
      same(indexOf(replaced), createRecordIndex(replaced));
    });

    it('treats a record with an invalid time as in order, as a full build does', () => {
      const first = [...base(), rec('not a date', { key: 'bad-1' })];
      indexOf(first);
      const second = [...first, rec(day(7), { key: 'late' }), rec('also bad', { key: 'bad-2' })];
      const next = indexOf(second);
      expect(Array.from(next.times).map(Number.isNaN)).toEqual(Array.from(createRecordIndex(second).times).map(Number.isNaN));
      same(next, createRecordIndex(second));
      const third = [...second.slice(0, 5), { ...second[5]! }, ...second.slice(6)];
      same(indexOf(third), createRecordIndex(third));
    });
  });
});
