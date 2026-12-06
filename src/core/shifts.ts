import type { NamedFamily } from './family.ts';
import type { RecordIndex } from './recordIndex.ts';

import { familyOf, NAMED_FAMILIES } from './family.ts';

/** Work moved from one family to another, "opus>sonnet". */
export type ShiftPair = `${NamedFamily}>${NamedFamily}`;
/** The pair the what-if starts on. */
export const DEFAULT_PAIR: ShiftPair = 'opus>sonnet';
/** Share of a span's cost saved by moving all of a family's work to another, per pair with a non-zero saving; negative when dearer. */
export type Shifts = Partial<Record<ShiftPair, number>>;
/** Dollars saved per pair, added up record by record before they are divided by the span's cost. */
export type Savings = Partial<Record<ShiftPair, number>>;

const TARGETS = Object.fromEntries(NAMED_FAMILIES.map(from => [
  from,
  NAMED_FAMILIES.filter(to => to !== from).map(to => ({ pair: `${from}>${to}` as ShiftPair, to })),
])) as Record<NamedFamily, { pair: ShiftPair; to: NamedFamily }[]>;

/** Adds what the record at `position` saves on each other family to `sums`; a record of an unnamed family adds nothing. */
export function addSavings(sums: Savings, index: RecordIndex, position: number): void {
  const from = familyOf(index.records[position]!.model);
  if (from === 'other')
    return;
  const savings = index.savings(position);
  for (const { pair, to } of TARGETS[from])
    sums[pair] = (sums[pair] ?? 0) + savings[to];
}

/** The shifts of a span costing `cost`, from its savings: only the pairs that save or cost something. */
export function shiftsOf(sums: Savings, cost: number): Shifts {
  const shifts: Shifts = {};
  if (cost <= 0)
    return shifts;
  for (const [pair, saved] of Object.entries(sums) as [ShiftPair, number][]) {
    if (saved !== 0)
      shifts[pair] = saved / cost;
  }
  return shifts;
}
