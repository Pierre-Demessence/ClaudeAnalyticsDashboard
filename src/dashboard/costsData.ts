import type { Range, RangeContext } from '@/core/range';

import { rangeDays } from '@/core/range';

/** Whether every row shows the same value in a column: the column tells nothing apart, so the table leaves it out. */
export const isUniform = (values: readonly string[]) => values.length > 1 && values.every(value => value === values[0]);

/** "22×": how many times the plan's price the usage was worth, with one decimal under 10. */
export const ratioText = (ratio: number) => `${ratio < 10 ? ratio.toFixed(1) : Math.round(ratio)}×`;

/** The days of the range that can hold usage: from the first message to now. 0 for none. */
export function usageDays(range: Range, ctx: Pick<RangeContext, 'firstMessage' | 'now'>): number {
  const from = Math.max(range.from, ctx.firstMessage ?? range.from);
  const to = Math.min(range.to, ctx.now);
  return to > from ? rangeDays({ from, to }) : 0;
}
