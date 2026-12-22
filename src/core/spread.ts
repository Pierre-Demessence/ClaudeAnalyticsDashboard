import { quantile } from './stats.ts';

/** Where each size band after the first starts, in tokens or in dollars at API prices. */
export const SIZE_EDGES = {
  cost: [0.5, 2, 5, 20, 50],
  tokens: [1e6, 3e6, 10e6, 30e6, 100e6],
} as const satisfies Record<'cost' | 'tokens', readonly number[]>;

/** Under this many sizes, a tenth of them is less than one: the 90th percentile and the top's share say nothing. */
const MIN_FOR_TAIL = 10;

export interface Spread {
  /** Per band of the edges, its share (0–1) of the sizes and of their sum. */
  bands: { count: number; sum: number }[];
  /** Absent without a size. */
  median?: number;
  /** Absent under 10 sizes. */
  p90?: number;
  /** The share (0–1) of the sum held by the largest tenth of the sizes; absent under 10, and when the sum is 0. */
  topShare?: number;
}

/** How `sizes` spread; a size on an edge belongs to the band that starts there. */
export function spreadOf(sizes: readonly number[], edges: readonly number[]): Spread {
  const bands = Array.from({ length: edges.length + 1 }, () => ({ count: 0, sum: 0 }));
  let total = 0;
  for (const size of sizes) {
    let at = 0;
    while (at < edges.length && size >= edges[at]!)
      at++;
    bands[at]!.count++;
    bands[at]!.sum += size;
    total += size;
  }
  for (const band of bands) {
    band.count = sizes.length > 0 ? band.count / sizes.length : 0;
    band.sum = total > 0 ? band.sum / total : 0;
  }
  const tail = sizes.length >= MIN_FOR_TAIL;
  const top = tail
    ? [...sizes].sort((a, b) => b - a).slice(0, Math.ceil(sizes.length / 10)).reduce((sum, size) => sum + size, 0)
    : 0;
  return {
    bands,
    median: quantile(sizes, 0.5),
    p90: tail ? quantile(sizes, 0.9) : undefined,
    topShare: tail && total > 0 ? top / total : undefined,
  };
}
