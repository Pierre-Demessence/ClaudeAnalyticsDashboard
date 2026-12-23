import { describe, expect, it } from 'vitest';

import type { CacheWrites } from './cacheWrites.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { ApiEvent, UsageRecord } from './types.ts';

import { cacheGrade, cacheWrites, compactedCalls } from './cacheWrites.ts';
import { createRecordIndex, indexOf } from './recordIndex.ts';

const START = Date.parse('2026-10-02T08:00:00Z');

interface Call {
  agentId?: string;
  input?: number;
  model?: string;
  read?: number;
  sessionId?: string;
  sidechain?: true;
  speed?: 'fast';
  write1h?: number;
  write5m?: number;
}

/** A call `seconds` after the start; cache numbers in tokens. */
function call(seconds: number, { agentId, input = 0, model = 'claude-opus-5-5', read = 0, sessionId = 's1', sidechain, speed, write1h = 0, write5m = 0 }: Call = {}): UsageRecord {
  const record: UsageRecord = {
    cacheRead: read,
    cacheWrite1h: write1h,
    cacheWrite5m: write5m,
    input,
    key: `${sessionId}-${agentId ?? (sidechain ? 'side' : 'main')}-${seconds}`,
    model,
    output: 100,
    project: 'proj',
    sessionId,
    ts: new Date(START + seconds * 1000).toISOString(),
  };
  if (agentId)
    record.agentId = agentId;
  if (agentId || sidechain)
    record.sidechain = true;
  if (speed)
    record.speed = speed;
  return record;
}

/** A first call with a 10,000-token prompt, 8,000 of them written. */
const opening = (extra: Call = {}) => call(0, { read: 2000, write5m: 8000, ...extra });

const compaction = (seconds: number, sessionId = 's1'): ApiEvent => ({ key: `c${sessionId}-${seconds}`, kind: 'compaction', sessionId, ts: new Date(START + seconds * 1000).toISOString() });

const worked = (records: readonly UsageRecord[], events: readonly ApiEvent[] = []) => cacheWrites(createRecordIndex(records), events);

/** The causes of the calls, in time order. */
const causes = (records: readonly UsageRecord[], events: readonly ApiEvent[] = []) => [...worked(records, events).causes];

/** The cause of the second call of a chain that opened with a 10,000-token prompt. */
const second = (next: UsageRecord, first: UsageRecord = opening()) => causes([first, next])[1];

/** USD of reading one token of an Opus 5.5 call. */
const READ = 0.2 / 1_000_000;

describe('compactedCalls', () => {
  const call = (minute: number, context: number, extra: Partial<UsageRecord> = {}): UsageRecord => ({ cacheRead: context, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: `m${minute}`, model: 'claude-opus-5-5', output: 100, project: 'proj', sessionId: 's', ts: `2026-10-01T10:${String(minute).padStart(2, '0')}:00Z`, ...extra });
  const times = (...minutes: number[]) => minutes.map(minute => Date.parse(`2026-10-01T10:${String(minute).padStart(2, '0')}:30Z`));

  it('counts one compaction for its two events, at the main call after it', () => {
    expect(compactedCalls([call(0, 100), call(1, 900), call(3, 200), call(4, 300)], [...times(1), ...times(2)])).toEqual([2]);
  });

  it('counts none for a subagent\'s compaction: the main context did not shrink', () => {
    const calls = [call(0, 100), call(1, 900, { sidechain: true }), call(2, 200, { sidechain: true }), call(3, 150)];
    expect(compactedCalls(calls, times(1))).toEqual([]);
  });

  it('reads the main calls across a subagent\'s', () => {
    const calls = [call(0, 900), call(2, 950, { sidechain: true }), call(3, 200)];
    expect(compactedCalls(calls, times(1))).toEqual([2]);
  });

  it('counts each compaction, a context made smaller by input and cache alike', () => {
    const calls = [call(0, 0, { input: 500 }), call(2, 100), call(4, 0, { cacheWrite1h: 800 }), call(6, 0, { cacheWrite5m: 50 })];
    expect(compactedCalls(calls, times(1, 5))).toEqual([1, 3]);
  });

  it('needs both an event between two main calls and a smaller context', () => {
    // A smaller context without an event, an event with a larger context, and an event after the last main call.
    expect(compactedCalls([call(0, 900), call(2, 200), call(4, 300)], times(3, 5))).toEqual([]);
  });
});

describe('cause of a cache write', () => {
  it('is `first` on a chain\'s first call, and `growth` while the previous prompt is read', () => {
    expect(causes([opening(), call(30, { read: 10_000, write5m: 500 })])).toEqual(['first', 'growth']);
  });

  it('is absent on a call that wrote nothing to the cache', () => {
    expect(causes([call(0, { input: 500 }), call(30, { read: 500 })])).toEqual([undefined, undefined]);
  });

  it('is `compaction` on the first main call after one, whatever else would explain the write', () => {
    const records = [opening(), call(900, { model: 'claude-sonnet-5-6', write5m: 6000 })];
    expect(causes(records, [compaction(100)])).toEqual(['first', 'compaction']);
    expect(causes(records, [compaction(100, 'other')])).toEqual(['first', 'model']);
  });

  it('is `model` when the prompt was written again for another model, after a pause or not', () => {
    expect(second(call(30, { model: 'claude-sonnet-5-6', write5m: 10_000 }))).toBe('model');
    expect(second(call(900, { model: 'claude-sonnet-5-6', write5m: 10_000 }))).toBe('model');
    // Another model that still read the prompt lost nothing.
    expect(second(call(30, { model: 'claude-sonnet-5-6', read: 10_000, write5m: 500 }))).toBe('growth');
  });

  it('is `idle` after a pause longer than the 5-minute cache, and `unexplained` within it', () => {
    expect(second(call(300, { write5m: 10_000 }))).toBe('unexplained');
    expect(second(call(301, { write5m: 10_000 }))).toBe('idle');
  });

  it('counts the pause against the 1-hour cache once the chain wrote one', () => {
    const hourly = opening({ write1h: 8000, write5m: 0 });
    expect(second(call(3600, { write5m: 10_000 }), hourly)).toBe('unexplained');
    expect(second(call(3601, { write5m: 10_000 }), hourly)).toBe('idle');
    // The call's own 1-hour write does not count: the prompt it lost was in the 5-minute cache.
    expect(second(call(301, { write1h: 10_000 }))).toBe('idle');
    // A later 5-minute write leaves the hour.
    expect(causes([hourly, call(30, { read: 10_000, write5m: 100 }), call(2000, { write5m: 10_100 })])[2]).toBe('unexplained');
  });

  it('is a rewrite only when the call read under half of the previous prompt', () => {
    expect(second(call(900, { read: 5000, write5m: 5000 }))).toBe('growth');
    expect(second(call(900, { read: 4999, write5m: 5000 }))).toBe('idle');
  });

  it('is a rewrite only when at least half of what was no longer read was written back', () => {
    expect(second(call(900, { write5m: 4999 }))).toBe('growth');
    expect(second(call(900, { write5m: 5000 }))).toBe('idle');
    expect(second(call(900, { write1h: 2500, write5m: 2500 }))).toBe('idle');
  });

  it('follows each subagent apart from the main conversation and from the others', () => {
    const records = [
      opening(),
      call(10, { agentId: 'a', write5m: 3000 }),
      call(20, { agentId: 'b', model: 'claude-sonnet-5-6', write5m: 3000 }),
      call(30, { read: 10_000, write5m: 100 }),
      call(40, { agentId: 'a', read: 3000, write5m: 100 }),
    ];
    expect(causes(records)).toEqual(['first', 'first', 'first', 'growth', 'growth']);
  });

  it('does not take a compaction of the session for a subagent\'s', () => {
    const records = [call(0, { agentId: 'a', read: 2000, write5m: 8000 }), call(900, { agentId: 'a', write5m: 10_000 })];
    expect(causes(records, [compaction(100)])).toEqual(['first', 'idle']);
  });

  it('is `growth` on a call in no chain: without a session id, or a subagent\'s without an agent id', () => {
    const lone = { ...opening(), sessionId: undefined };
    const unnumbered = [call(10, { sidechain: true, write5m: 9000 }), call(900, { sidechain: true, write5m: 9000 })];
    const writes = worked([lone, ...unnumbered, call(1000, { input: 5, sidechain: true })]);
    expect([...writes.causes]).toEqual(['growth', 'growth', 'growth', undefined]);
    expect([...writes.extra]).toEqual([0, 0, 0, 0]);
  });
});

describe('extra cost and pause', () => {
  it('charges a rewrite for the tokens written again at the write price less the read price', () => {
    const writes = worked([opening(), call(900, { write5m: 30_000 })]);
    // The previous prompt of 10,000, at 1.25 × $4/M instead of $0.2/M; the other 20,000 are new.
    expect(writes.extra[1]).toBeCloseTo(10_000 * (5 - 0.2) / 1_000_000, 9);
    expect(writes.pauses[1]).toBe(900_000);
    // What the call still read was not written again.
    expect(worked([opening(), call(900, { read: 4000, write1h: 8000 })]).extra[1]).toBeCloseTo(6000 * (8 - 0.2) / 1_000_000, 9);
  });

  it('charges `model` and `unexplained` rewrites too, with no pause', () => {
    for (const next of [call(30, { model: 'claude-opus-5-6', write5m: 10_000 }), call(30, { write5m: 10_000 })]) {
      const writes = worked([opening(), next]);
      expect(writes.extra[1]).toBeCloseTo(10_000 * (5 - 0.2) / 1_000_000, 9);
      expect(writes.pauses[1]).toBe(0);
    }
  });

  it('prices the extra at the rates the call was billed at, a long Haiku 5.5 prompt included', () => {
    // A 110k-token prompt pays Haiku 5.5's higher prices: written at $0.625/M instead of read at $0.05/M.
    expect(worked([opening(), call(900, { model: 'claude-haiku-5-5', write5m: 110_000 })]).extra[1]).toBeCloseTo(10_000 * (0.625 - 0.05) / 1_000_000, 9);
  });

  it('charges nothing for a rewrite on an unpriced model', () => {
    expect(worked([opening(), call(900, { model: 'mystery-1', write5m: 10_000 })]).extra[1]).toBe(0);
  });

  it('charges nothing for a first call, a compaction or growth', () => {
    const records = [opening(), call(900, { write5m: 6000 }), call(930, { read: 6000, write5m: 500 })];
    expect([...worked(records, [compaction(100)]).extra]).toEqual([0, 0, 0]);
  });
});

describe('cacheGrade', () => {
  it('grades what was lost over the cost', () => {
    const of = (lost: number) => cacheGrade(lost, 100);
    expect([of(0), of(1.99), of(2), of(4.99), of(5), of(9.99), of(10), of(19.99), of(20), of(150)]).toEqual(['A', 'A', 'B', 'B', 'C', 'C', 'D', 'D', 'F', 'F']);
  });

  it('gives none under $0.50', () => {
    expect(cacheGrade(0.1, 0.49)).toBeUndefined();
    expect(cacheGrade(0, 0.5)).toBe('A');
    expect(cacheGrade(0, 0)).toBeUndefined();
  });
});

describe('reads until the next cut', () => {
  /** The later reads of each call, and their price in Opus 5.5 reads. */
  const reads = (writes: CacheWrites) => ({ prices: Array.from(writes.readPrices, price => Math.round(price / READ * 1000) / 1000), reads: [...writes.reads] });

  const growing = (seconds: number, prompt: number, extra: Call = {}) => call(seconds, { read: prompt - 100, write5m: 100, ...extra });

  it('counts every later call of the chain, none for its last', () => {
    expect(reads(worked([opening(), growing(30, 11_000), growing(60, 12_000)]))).toEqual({ prices: [2, 1, 0], reads: [2, 1, 0] });
  });

  it('sums what each of those calls pays to read a token', () => {
    const writes = worked([opening(), growing(30, 11_000, { speed: 'fast' }), growing(60, 12_000, { model: 'claude-fable-5' }), growing(90, 13_000, { model: 'mystery-1' })]);
    // Fast mode doubles the read price, Fable 5 reads at $1/M and an unpriced model at nothing.
    expect(reads(writes).prices).toEqual([7, 5, 0, 0]);
    expect(reads(writes).reads).toEqual([3, 2, 1, 0]);
  });

  it('stops at a compaction', () => {
    const records = [opening(), growing(30, 11_000), call(900, { write5m: 6000 }), growing(930, 7000)];
    expect(reads(worked(records, [compaction(100)])).reads).toEqual([1, 0, 1, 0]);
    // A compaction that did not shrink the prompt under half still cuts.
    const small = [opening(), growing(30, 11_000), call(900, { write5m: 9000 })];
    expect(reads(worked(small, [compaction(100)])).reads).toEqual([1, 0, 0]);
  });

  it('stops at a call whose prompt is under half the previous one\'s, not at half', () => {
    expect(reads(worked([opening(), growing(30, 4999), growing(60, 5100)])).reads).toEqual([0, 1, 0]);
    expect(reads(worked([opening(), growing(30, 5000), growing(60, 5100)])).reads).toEqual([2, 1, 0]);
  });

  it('keeps a subagent\'s results to its own chain', () => {
    const records = [opening(), call(10, { agentId: 'a', write5m: 3000 }), growing(20, 11_000), growing(30, 3100, { agentId: 'a' }), growing(40, 12_000)];
    expect(reads(worked(records)).reads).toEqual([2, 1, 1, 0, 0]);
  });

  it('counts none for a call in no chain', () => {
    const records = [{ ...opening(), sessionId: undefined }, call(10, { sidechain: true, write5m: 100 }), call(20, { read: 100, sidechain: true })];
    expect(reads(worked(records)).reads).toEqual([0, 0, 0]);
  });
});

describe('the kept columns', () => {
  const records = [
    opening(),
    opening({ sessionId: 's2' }),
    { ...call(5, { write5m: 50 }), sessionId: undefined },
    call(100, { read: 10_000, write5m: 500 }),
    call(200, { read: 10_000, sessionId: 's2', write5m: 100 }),
    call(1000, { write5m: 6000 }),
    call(1100, { read: 6000, write5m: 100 }),
    call(1200, { sessionId: 's2', write5m: 10_100 }),
  ];
  const plain = (writes: CacheWrites) => ({ causes: [...writes.causes], extra: [...writes.extra], pauses: [...writes.pauses], readPrices: [...writes.readPrices], reads: [...writes.reads] });

  /** The columns of `next` as an index that extends the one of `stored` gets them, and as one built from scratch does. */
  function both(stored: UsageRecord[], next: UsageRecord[], events: ApiEvent[] = [], nextEvents = events) {
    cacheWrites(indexOf(stored), events);
    return { kept: plain(cacheWrites(indexOf(next), nextEvents)), scratch: plain(cacheWrites(createRecordIndex(next), nextEvents)) };
  }

  it('match one built from scratch when calls are added', () => {
    for (let at = 1; at < records.length; at++) {
      const { kept, scratch } = both(records.slice(0, at), records.slice());
      expect(kept).toEqual(scratch);
    }
  });

  it('match one built from scratch when calls are replaced', () => {
    const next = records.map((record, i) => i < 5 ? record : { ...record, cacheRead: 9000 });
    const { kept, scratch } = both(records.slice(), next);
    expect(kept).toEqual(scratch);
  });

  it('match one built from scratch when calls are gone, a whole session\'s included', () => {
    for (let count = 1; count < records.length; count++) {
      const { kept, scratch } = both(records.slice(), records.slice(0, count));
      expect(kept).toEqual(scratch);
    }
  });

  it('match one built from scratch when a compaction arrives after its call, in an index that extends another', () => {
    const { kept, scratch } = both(records.slice(0, 7), records.slice(), [], [compaction(500)]);
    expect(kept).toEqual(scratch);
    expect(kept.causes[5]).toBe('compaction');
  });

  it('work a session out again when its compactions change with no new call', () => {
    const index: RecordIndex = indexOf(records.slice());
    const before = cacheWrites(index, []);
    expect(before.causes[5]).toBe('idle');
    const after = cacheWrites(index, [compaction(500)]);
    expect(plain(after)).toEqual(plain(cacheWrites(createRecordIndex(records), [compaction(500)])));
    expect(after.causes[5]).toBe('compaction');
    expect(plain(cacheWrites(index, []))).toEqual(plain(before));
  });

  it('are the same object while the records and the compactions are', () => {
    const index = indexOf(records.slice());
    const events = [compaction(500)];
    const writes = cacheWrites(index, events);
    expect(cacheWrites(index, [...events])).toBe(writes);
    expect(cacheWrites(indexOf([...index.records]), events)).toBe(writes);
  });

  it('are empty without a record', () => {
    expect(plain(worked([]))).toEqual({ causes: [], extra: [], pauses: [], readPrices: [], reads: [] });
  });
});
