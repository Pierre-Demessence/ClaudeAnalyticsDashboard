import type { NamedFamily } from './family.ts';
import type { UsageRecord } from './types.ts';

import { messageCost, saving } from './pricing.ts';

/** What a record saves, in USD, per target family; the one of its own family is unused. */
type Savings = Readonly<Record<NamedFamily, number>>;

/**
 * The stored messages sorted by time, with each one's time and cost worked out once.
 * Every step of the summary reads from it: a step bounded to a span takes a slice
 * (`between`, `sessionsTouching`) instead of walking, parsing and pricing every message again.
 */
export interface RecordIndex {
  /** USD cost of each record, in the order of `records`. */
  readonly costs: Float64Array;
  /** Total cost of records with `from <= ts < to`. */
  costBetween: (from: number, to: number) => number;
  /** Records with `from <= ts < to`, in time order. */
  between: (from: number, to: number) => readonly UsageRecord[];
  /** Distinct model ids. */
  readonly models: ReadonlySet<string>;
  /** Where the record at a position stood in the input the index was built from. */
  origin: (position: number) => number;
  /** Index of the first record at or after `ms` (`records.length` past the last). */
  lowerBound: (ms: number) => number;
  /** Every record, oldest first; records of one time keep their input order. */
  readonly records: readonly UsageRecord[];
  /** `saving` of the record at a position for each target its work could move to, worked out on first use and kept across builds. */
  savings: (position: number) => Savings;
  /** Every record of the session, oldest first. */
  sessionRecords: (sessionId: string) => readonly UsageRecord[];
  /**
   * The records of every session that has one with `from <= ts < to`, oldest first, whole sessions even when they
   * started before `from`. Records without a session are left out. For steps that follow a conversation from its start.
   */
  sessionsTouching: (from: number, to: number) => readonly UsageRecord[];
  /** Time (ms) of each record, in the order of `records`. */
  readonly times: Float64Array;
}

/**
 * What each record saves on each target, kept across builds: a record is never changed once made (a changed one
 * is replaced by a copy, and the server's record cache hands the same objects to every build) and prices are
 * constants, so only the first build after the server starts re-prices. Keyed by the record so a dropped one is
 * collected with its entry; not by `key`, which a copy shares with the record it replaces. All four targets are
 * worked out together: a lookup costs about as much as pricing, so one per record, not one per target.
 */
const kept = new WeakMap<UsageRecord, Savings>();

function savingsOf(record: UsageRecord): Savings {
  let savings = kept.get(record);
  if (!savings) {
    savings = { fable: saving(record, 'fable'), haiku: saving(record, 'haiku'), opus: saving(record, 'opus'), sonnet: saving(record, 'sonnet') };
    kept.set(record, savings);
  }
  return savings;
}

/** Builds the index of `input`; the order of `input` only breaks ties between records of one time. */
export function createRecordIndex(input: readonly UsageRecord[]): RecordIndex {
  const count = input.length;
  let times = new Float64Array(count);
  let sorted = true;
  for (let i = 0; i < count; i++) {
    times[i] = Date.parse(input[i]!.ts);
    if (i > 0 && times[i]! < times[i - 1]!)
      sorted = false;
  }
  let records = input;
  let order: number[] | undefined;
  if (!sorted) {
    order = Array.from({ length: count }, (_, i) => i).sort((a, b) => times[a]! - times[b]! || a - b);
    const sortedOrder = order;
    const unsortedTimes = times;
    times = Float64Array.from(sortedOrder, i => unsortedTimes[i]!);
    records = sortedOrder.map(i => input[i]!);
  }

  const costs = new Float64Array(count);
  const cumulative = new Float64Array(count + 1);
  const models = new Set<string>();
  for (let i = 0; i < count; i++) {
    const record = records[i]!;
    costs[i] = messageCost(record).cost;
    cumulative[i + 1] = cumulative[i]! + costs[i]!;
    models.add(record.model);
  }

  const lowerBound = (ms: number) => {
    let lo = 0;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid]! < ms)
        lo = mid + 1;
      else
        hi = mid;
    }
    return lo;
  };

  // Built on the first need: a session's records by position, for the steps that follow a conversation.
  let bySession: Map<string, number[]> | undefined;
  const positionsOf = (sessionId: string): readonly number[] => {
    if (!bySession) {
      bySession = new Map();
      for (let i = 0; i < count; i++) {
        const id = records[i]!.sessionId;
        if (!id)
          continue;
        const list = bySession.get(id);
        if (list)
          list.push(i);
        else
          bySession.set(id, [i]);
      }
    }
    return bySession.get(sessionId) ?? [];
  };

  return {
    costs,
    lowerBound,
    models,
    records,
    times,
    between: (from, to) => (to <= from ? [] : records.slice(lowerBound(from), lowerBound(to))),
    costBetween: (from, to) => (to <= from ? 0 : cumulative[lowerBound(to)]! - cumulative[lowerBound(from)]!),
    origin: position => order?.[position] ?? position,
    savings: position => savingsOf(records[position]!),
    sessionRecords: sessionId => positionsOf(sessionId).map(i => records[i]!),
    sessionsTouching: (from, to) => {
      const ids = new Set<string>();
      for (let i = lowerBound(from), end = to <= from ? 0 : lowerBound(to); i < end; i++) {
        const id = records[i]!.sessionId;
        if (id)
          ids.add(id);
      }
      const positions = Int32Array.from([...ids].flatMap(id => positionsOf(id))).sort();
      return Array.from(positions, i => records[i]!);
    },
  };
}

/** The last index `indexOf` built, with the array it was built from and that array's length then. */
let last: { count: number; index: RecordIndex; input: readonly UsageRecord[] } | undefined;

/**
 * The index of `input`, kept for the next call: a build that gets the same array again with the same length
 * (a page load or a widget poll between collector runs) skips the parsing and pricing of every record.
 * An array given here is never changed in place afterwards, except by `push`, which the length check catches:
 * the server's record cache replaces its array and every record it holds instead of editing them.
 * The kept index is one slot, so two arrays used in turn each rebuild. The index holds `input` itself
 * when it is in time order, so a caller must not change it either.
 */
export function indexOf(input: readonly UsageRecord[]): RecordIndex {
  if (last?.input === input && last.count === input.length)
    return last.index;
  const index = createRecordIndex(input);
  last = { count: input.length, index, input };
  return index;
}
