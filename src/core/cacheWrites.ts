/**
 * Why each stored call wrote to the prompt cache, what a rewrite cost for nothing and how often what it added to the
 * context was read again, kept with the record index like the conversation table. A call is followed along its chain,
 * its session's main conversation or one subagent, since each of those has a cache of its own.
 */
import type { RecordIndex } from './recordIndex.ts';
import type { ApiEvent, UsageRecord } from './types.ts';

import { cacheReadPrice, costParts, priceOf } from './pricing.ts';

/** How long each prompt cache lives without a hit. */
export const CACHE_LIFETIME_MS = { fiveMinutes: 300_000, oneHour: 3_600_000 } as const;
/** A call that reads, or whose prompt is, under this share of the previous call's prompt has lost that prompt. */
const DROP_SHARE = 0.5;
/** A lost prompt is a rewrite only when at least this share of what was no longer read was written back. */
const REWRITTEN_SHARE = 0.5;
/** Under this cost (USD), a conversation is too small to grade. */
const GRADED_USD = 0.5;
/** Each grade and the share of its cost a conversation must have lost under to get it; past the last one, F. */
const GRADES = [[0.02, 'A'], [0.05, 'B'], [0.1, 'C'], [0.2, 'D']] as const;

/**
 * `first`: its chain's first call. `compaction`: the first after the context was compacted. `model`, `idle` and
 * `unexplained` wrote again what they should have read, after another model, a pause longer than the cache lives, or
 * neither. `growth`: the new tokens of a live cache.
 */
export type CacheWriteCause = 'compaction' | 'first' | 'growth' | 'idle' | 'model' | 'unexplained';

export type CacheGrade = 'A' | 'B' | 'C' | 'D' | 'F';

/** Each column holds one entry per call, by its position in the index's `records`. */
export interface CacheWrites {
  /** Absent on a call that wrote nothing to the cache. */
  causes: readonly (CacheWriteCause | undefined)[];
  /** `extraCost` of a `model`, `idle` or `unexplained` rewrite; 0 on every other call. */
  extra: Float64Array;
  /** The pause (ms) before an `idle` rewrite; 0 on every other call. */
  pauses: Float64Array;
  /** USD to read one token the call added to the context, over all its `reads`. */
  readPrices: Float64Array;
  /** The later calls of its chain that read what the call added, up to the next compaction or drop of the prompt. */
  reads: Uint32Array;
}

/** The columns, and what they were worked out from besides the records. */
interface Worked {
  calls: CacheWrites & { causes: (CacheWriteCause | undefined)[] };
  /** The times (ms), oldest first, of the compaction events of each session that has one. */
  compactions: ReadonlyMap<string, readonly number[]>;
  /** The time (ms) of each session's last call. */
  ends: ReadonlyMap<string, number>;
}

/** The tokens of a call's prompt. */
export const contextOf = (record: UsageRecord) => record.input + record.cacheRead + record.cacheWrite5m + record.cacheWrite1h;

/**
 * Where the main conversation of `records` (one session's, oldest first) was compacted: the positions of its first
 * main call after each compaction. `times` are those (ms) of the session's compaction events. A transcript gives two
 * events per compaction, and an event does not say whether a subagent compacted, so a compaction is two consecutive
 * main calls with an event between them and a smaller context on the second.
 */
export function compactedCalls(records: readonly UsageRecord[], times: readonly number[]): number[] {
  const positions: number[] = [];
  if (times.length === 0)
    return positions;
  let previousMs = Infinity;
  let previousContext = 0;
  for (const [position, record] of records.entries()) {
    if (record.sidechain)
      continue;
    const ms = Date.parse(record.ts);
    const context = contextOf(record);
    const since = previousMs;
    if (context < previousContext && times.some(time => time > since && time <= ms))
      positions.push(position);
    previousMs = ms;
    previousContext = context;
  }
  return positions;
}

export const writtenBy = (record: UsageRecord) => record.cacheWrite5m + record.cacheWrite1h;

/**
 * What the call's cache writes cost beyond reading the same tokens, at the price the call was billed at;
 * 0 for an unpriced model. Only the tokens written again count: the previous call's prompt, less what this
 * call still read. The rest of the write is the call's new tokens, which a live cache writes too.
 */
export function extraCost(record: UsageRecord, previous: UsageRecord): number {
  const tokens = writtenBy(record);
  const rewritten = Math.min(tokens, Math.max(0, contextOf(previous) - record.cacheRead));
  const price = priceOf(record);
  const written = costParts(record, price);
  const asRead = costParts({ ...record, cacheRead: tokens, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, output: 0 }, price);
  return written && asRead && tokens > 0 ? (written.cacheWrite5m + written.cacheWrite1h - asRead.cacheRead) * rewritten / tokens : 0;
}

/** A conversation's grade by `lost`, the extra cost of its calls, over its `cost` (both USD). */
export function cacheGrade(lost: number, cost: number): CacheGrade | undefined {
  if (cost < GRADED_USD)
    return undefined;
  return GRADES.find(([under]) => lost / cost < under)?.[1] ?? 'F';
}

function compactionTimes(events: readonly ApiEvent[]): Map<string, number[]> {
  const bySession = new Map<string, number[]>();
  for (const { kind, sessionId, ts } of events) {
    if (kind !== 'compaction' || !sessionId)
      continue;
    const times = bySession.get(sessionId);
    if (times)
      times.push(Date.parse(ts));
    else
      bySession.set(sessionId, [Date.parse(ts)]);
  }
  for (const times of bySession.values())
    times.sort((a, b) => a - b);
  return bySession;
}

/** The sessions whose compaction times are not the same in both. */
function changedCompactions(before: ReadonlyMap<string, readonly number[]>, after: ReadonlyMap<string, readonly number[]>): string[] {
  return [...new Set([...before.keys(), ...after.keys()])].filter((id) => {
    const a = before.get(id);
    const b = after.get(id);
    return a?.length !== b?.length || a!.some((time, i) => time !== b![i]);
  });
}

/** Works out one chain, `positions` oldest first; `compacted` holds the calls that follow a compaction. */
function workChain(index: RecordIndex, positions: readonly number[], compacted: ReadonlySet<number>, calls: Worked['calls']): void {
  // Whether each call reads nothing of what came before it.
  const cuts: boolean[] = [];
  let previous: UsageRecord | undefined;
  let previousMs = 0;
  let writesOneHour = false;
  for (const i of positions) {
    const record = index.records[i]!;
    const ms = index.times[i]!;
    const written = writtenBy(record);
    const before = previous ? contextOf(previous) : 0;
    const compaction = compacted.has(i);
    cuts.push(compaction || contextOf(record) < DROP_SHARE * before);

    let cause: CacheWriteCause = 'growth';
    if (!previous) {
      cause = 'first';
    }
    else if (compaction) {
      cause = 'compaction';
    }
    else if (record.cacheRead < DROP_SHARE * before && written >= REWRITTEN_SHARE * (before - record.cacheRead)) {
      const lifetime = writesOneHour ? CACHE_LIFETIME_MS.oneHour : CACHE_LIFETIME_MS.fiveMinutes;
      if (record.model !== previous.model)
        cause = 'model';
      else
        cause = ms - previousMs > lifetime ? 'idle' : 'unexplained';
    }
    calls.causes[i] = written > 0 ? cause : undefined;
    // A rewrite has written something: it read under half of a prompt, and wrote back at least half of the rest.
    calls.extra[i] = cause === 'model' || cause === 'idle' || cause === 'unexplained' ? extraCost(record, previous!) : 0;
    calls.pauses[i] = cause === 'idle' ? ms - previousMs : 0;

    previous = record;
    previousMs = ms;
    writesOneHour ||= record.cacheWrite1h > 0;
  }

  let reads = 0;
  let readPrice = 0;
  for (let k = positions.length - 1; k >= 0; k--) {
    const i = positions[k]!;
    calls.reads[i] = reads;
    calls.readPrices[i] = readPrice;
    if (cuts[k]) {
      reads = 0;
      readPrice = 0;
    }
    else {
      reads++;
      readPrice += cacheReadPrice(index.records[i]!);
    }
  }
}

/**
 * The columns of every record. With `previous`, worked out from an index whose records before `since` are the same,
 * only the sessions with a call since then or other compaction times are done again, each from its first call.
 */
function workOut(index: RecordIndex, compactions: ReadonlyMap<string, readonly number[]>, previous: Worked | undefined, since: number): Worked {
  const count = index.records.length;
  const changed = previous ? index.lowerBound(since) : 0;
  const redo = new Set<string>();
  if (previous) {
    for (const id of changedCompactions(previous.compactions, compactions))
      redo.add(id);
    // A session can have lost calls without gaining any.
    for (const [id, end] of previous.ends) {
      if (end >= since)
        redo.add(id);
    }
    if (redo.size === 0 && changed === count && previous.calls.causes.length === count)
      return previous;
  }

  const calls: Worked['calls'] = {
    causes: previous?.calls.causes.slice(0, changed) ?? [],
    extra: new Float64Array(count),
    pauses: new Float64Array(count),
    readPrices: new Float64Array(count),
    reads: new Uint32Array(count),
  };
  if (previous) {
    calls.extra.set(previous.calls.extra.subarray(0, changed));
    calls.pauses.set(previous.calls.pauses.subarray(0, changed));
    calls.readPrices.set(previous.calls.readPrices.subarray(0, changed));
    calls.reads.set(previous.calls.reads.subarray(0, changed));
  }
  for (let i = changed; i < count; i++) {
    const record = index.records[i]!;
    // What a call in no chain keeps; its session's chains overwrite the others.
    calls.causes[i] = writtenBy(record) > 0 ? 'growth' : undefined;
    if (record.sessionId)
      redo.add(record.sessionId);
  }

  const ends = new Map(previous?.ends);
  for (const id of redo) {
    const positions = index.sessionPositions(id);
    if (positions.length === 0) {
      ends.delete(id);
      continue;
    }
    ends.set(id, index.times[positions.at(-1)!]!);

    // The main conversation under the empty string, each subagent under its id.
    const chains = new Map<string, number[]>();
    for (const i of positions) {
      const { agentId, sidechain } = index.records[i]!;
      // Without an id, one subagent's calls cannot be told from another's.
      if (sidechain && !agentId)
        continue;
      const key = sidechain ? agentId! : '';
      const chain = chains.get(key);
      if (chain)
        chain.push(i);
      else
        chains.set(key, [i]);
    }
    const times = compactions.get(id);
    const compacted = new Set(times && compactedCalls(index.sessionRecords(id), times).map(k => positions[k]!));
    for (const chain of chains.values())
      workChain(index, chain, compacted, calls);
  }
  return { calls, compactions, ends };
}

/**
 * The index's columns for the stored events, worked out on their first use. Records and events are two files, so a
 * read between their saves can miss a compaction: each call compares the events with those the columns were made from.
 */
export function cacheWrites(index: RecordIndex, events: readonly ApiEvent[]): CacheWrites {
  // `since` is the time the records stop being those `worked` was made from, for an index that extends another.
  const kept = index.derived<{ since: number; worked?: Worked }>('cache writes', previous => ({ since: previous?.since ?? -Infinity, worked: previous?.value.worked }));
  kept.worked = workOut(index, compactionTimes(events), kept.worked, kept.since);
  kept.since = Infinity;
  return kept.worked.calls;
}
