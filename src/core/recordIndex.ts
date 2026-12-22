import type { NamedFamily } from './family.ts';
import type { UsageRecord } from './types.ts';

import { messageCost, saving } from './pricing.ts';

/** What a record saves, in USD, per target family; the one of its own family is unused. */
type Savings = Readonly<Record<NamedFamily, number>>;

/** A value worked out from the records of an index, for a later index to start from. */
export interface Derived<T> {
  /** Every record before this time (ms) is the same as in the index `value` was worked out from. */
  since: number;
  value: T;
}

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
  /**
   * The value kept under `id`, built on its first use. An index that extends another gets the other's value as
   * `previous`, so `build` can redo only what changed; an index built from scratch gets none.
   */
  derived: <T>(id: string, build: (previous?: Derived<T>) => T) => T;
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
  /** Positions in `records` of every record of the session, oldest first. */
  sessionPositions: (sessionId: string) => readonly number[];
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

/** What an index keeps besides its public members, for the next build to start from. */
interface Parts {
  /** Running total of `costs`: `cumulative[i]` is the cost of the first `i` records. */
  readonly cumulative: Float64Array;
  /** Position of the first record of each model, in the order the models first appear. */
  readonly firstOf: ReadonlyMap<string, number>;
  /** Whether `records` is the input itself, so a position in the index is a position in the input. */
  readonly inOrder: boolean;
  /** The session map, once something has asked for it. */
  sessions: () => ReadonlyMap<string, readonly number[]> | undefined;
  /** Every derived value this index holds or has been handed, with the time each still holds up to. */
  carry: () => Map<string, Derived<unknown>>;
}

interface Built {
  index: RecordIndex;
  parts: Parts;
}

/** Positions of each session's records in `records`, oldest first. */
function sessionPositions(records: readonly UsageRecord[], count: number): Map<string, number[]> {
  const bySession = new Map<string, number[]>();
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
  return bySession;
}

/**
 * The session map of an index that keeps the first `p` records of the one `previous` belongs to: each list cut at `p`,
 * then the positions of `records[p..count)` appended. A list the change does not touch is shared with `previous`; one it
 * does touch is a copy, so `previous` stays as it was.
 */
function carrySessions(previous: ReadonlyMap<string, readonly number[]>, p: number, records: readonly UsageRecord[], count: number): Map<string, number[]> {
  const next = new Map<string, number[]>();
  const own = new Set<number[]>();
  for (const [id, list] of previous) {
    if (list[list.length - 1]! < p) {
      next.set(id, list as number[]);
      continue;
    }
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid]! < p)
        lo = mid + 1;
      else
        hi = mid;
    }
    if (lo === 0)
      continue;
    const cut = list.slice(0, lo);
    own.add(cut);
    next.set(id, cut);
  }
  for (let i = p; i < count; i++) {
    const id = records[i]!.sessionId;
    if (!id)
      continue;
    let list = next.get(id);
    if (!list) {
      list = [];
      own.add(list);
      next.set(id, list);
    }
    else if (!own.has(list)) {
      list = list.slice();
      own.add(list);
      next.set(id, list);
    }
    list.push(i);
  }
  return next;
}

/**
 * The index over `records` (sorted by `order` when the input was not in time order), given its times, costs, running
 * total and first position of each model; `sessions` is the session map when it is already known, and `handed` the
 * derived values of the index this one extends.
 */
function assemble(records: readonly UsageRecord[], order: number[] | undefined, times: Float64Array, costs: Float64Array, cumulative: Float64Array, firstOf: ReadonlyMap<string, number>, sessions?: Map<string, number[]>, handed: Map<string, Derived<unknown>> = new Map()): Built {
  const count = times.length;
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
  let bySession = sessions;
  const positionsOf = (sessionId: string): readonly number[] => {
    bySession ??= sessionPositions(records, count);
    return bySession.get(sessionId) ?? [];
  };

  const values = new Map<string, unknown>();
  function derived<T>(id: string, build: (previous?: Derived<T>) => T): T {
    let value = values.get(id) as T | undefined;
    if (value === undefined) {
      value = build(handed.get(id) as Derived<T> | undefined);
      values.set(id, value);
      handed.delete(id);
    }
    return value;
  }

  const index: RecordIndex = {
    costs,
    derived,
    lowerBound,
    models: new Set(firstOf.keys()),
    records,
    sessionPositions: positionsOf,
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
  const carry = () => new Map([...handed, ...[...values].map(([id, value]) => [id, { since: Infinity, value }] as const)]);
  return { index, parts: { carry, cumulative, firstOf, inOrder: !order, sessions: () => bySession } };
}

function build(input: readonly UsageRecord[]): Built {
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
  const firstOf = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const record = records[i]!;
    costs[i] = messageCost(record).cost;
    cumulative[i + 1] = cumulative[i]! + costs[i]!;
    if (!firstOf.has(record.model))
      firstOf.set(record.model, i);
  }
  return assemble(records, order, times, costs, cumulative, firstOf);
}

/**
 * The index of `input` when its first `p` records (`p` at least 1) are the first `p` of `previous`'s input and the rest
 * come at or after them in time: the first `p` entries are copied and the rest worked out. `undefined` when the rest is
 * out of time order. Nothing of `previous` is changed.
 */
function extend(previous: Built, input: readonly UsageRecord[], p: number): Built | undefined {
  const count = input.length;
  const times = new Float64Array(count);
  times.set(previous.index.times.subarray(0, p));
  // A NaN time compares as in order, as it does when `build` decides whether to sort.
  for (let i = p; i < count; i++) {
    times[i] = Date.parse(input[i]!.ts);
    if (times[i]! < times[i - 1]!)
      return undefined;
  }

  const costs = new Float64Array(count);
  costs.set(previous.index.costs.subarray(0, p));
  const cumulative = new Float64Array(count + 1);
  cumulative.set(previous.parts.cumulative.subarray(0, p + 1));
  const firstOf = new Map<string, number>();
  for (const [model, position] of previous.parts.firstOf) {
    if (position < p)
      firstOf.set(model, position);
  }
  for (let i = p; i < count; i++) {
    const record = input[i]!;
    costs[i] = messageCost(record).cost;
    cumulative[i + 1] = cumulative[i]! + costs[i]!;
    if (!firstOf.has(record.model))
      firstOf.set(record.model, i);
  }
  const known = previous.parts.sessions();
  // The first record that differs, on either side: what was worked out from earlier times still holds.
  const since = Math.min(previous.index.times[p] ?? Infinity, times[p] ?? Infinity);
  const handed = previous.parts.carry();
  for (const [id, kept] of handed)
    handed.set(id, { since: Math.min(kept.since, since), value: kept.value });
  return assemble(input, undefined, times, costs, cumulative, firstOf, known && carrySessions(known, p, input, count), handed);
}

/** Builds the index of `input`; the order of `input` only breaks ties between records of one time. */
export function createRecordIndex(input: readonly UsageRecord[]): RecordIndex {
  return build(input).index;
}

/** The last index `indexOf` built, with the array it was built from and that array's length then. */
let last: { built: Built; count: number; input: readonly UsageRecord[] } | undefined;

/**
 * The index of `input`, kept for the next call. A build that gets the same array again with the same length (a page
 * load or a widget poll between collector runs) skips the parsing and pricing of every record. A build that gets
 * another array whose first records are the same objects as the kept input's, in the same places, and whose other
 * records come at or after them in time (a collector run: only the newest month's records are new objects) works out
 * only the rest. Any other array is indexed from scratch.
 * An array given here is never changed in place afterwards, except by `push`, which the length check catches:
 * the server's record cache replaces its array and every record it holds instead of editing them.
 * The kept index is one slot, so two arrays used in turn each rebuild. The index holds `input` itself
 * when it is in time order, so a caller must not change it either.
 */
export function indexOf(input: readonly UsageRecord[]): RecordIndex {
  if (last?.input === input && last.count === input.length)
    return last.built.index;
  let built: Built | undefined;
  if (last?.built.parts.inOrder) {
    const limit = Math.min(last.count, input.length);
    let p = 0;
    while (p < limit && input[p] === last.input[p])
      p++;
    if (p > 0)
      built = extend(last.built, input, p);
  }
  built ??= build(input);
  last = { built, count: input.length, input };
  return built.index;
}
