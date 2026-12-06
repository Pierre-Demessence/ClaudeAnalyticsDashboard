import type { NamedFamily } from './family.ts';
import type { UsageRecord } from './types.ts';

import { messageCost, saving } from './pricing.ts';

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
  /** The newest record; the first of those sharing the newest time. */
  readonly newest: UsageRecord | undefined;
  /** Every record, oldest first; records of one time keep their input order. */
  readonly records: readonly UsageRecord[];
  /** `saving` of the record at a position when its work moves to `to`, worked out on first use per target. */
  saving: (position: number, to: NamedFamily) => number;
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

  // One array per target, allocated when a what-if first asks for it.
  const savings: Partial<Record<NamedFamily, Float64Array>> = {};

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
    newest: count > 0 ? records[lowerBound(times[count - 1]!)] : undefined,
    records,
    times,
    between: (from, to) => (to <= from ? [] : records.slice(lowerBound(from), lowerBound(to))),
    costBetween: (from, to) => (to <= from ? 0 : cumulative[lowerBound(to)]! - cumulative[lowerBound(from)]!),
    origin: position => order?.[position] ?? position,
    sessionRecords: sessionId => positionsOf(sessionId).map(i => records[i]!),
    saving: (position, to) => {
      const cached = savings[to] ??= new Float64Array(count).fill(Number.NaN);
      if (Number.isNaN(cached[position]!))
        cached[position] = saving(records[position]!, to);
      return cached[position]!;
    },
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
