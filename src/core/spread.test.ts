import { describe, expect, it } from 'vitest';

import { SIZE_EDGES, spreadOf } from './spread.ts';

/** `count` sizes of 1, 2, 3… */
const counting = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

describe('spreadOf', () => {
  it('puts a size on an edge in the band that starts there', () => {
    const { bands } = spreadOf([999_999, 1e6, 3e6 - 1, 3e6, 100e6], SIZE_EDGES.tokens);
    expect(bands.map(band => band.count)).toEqual([0.2, 0.4, 0.2, 0, 0, 0.2]);
    expect(spreadOf([0.49, 0.5, 2, 50], SIZE_EDGES.cost).bands.map(band => band.count)).toEqual([0.25, 0.25, 0.25, 0, 0, 0.25]);
  });

  it('gives each band its share of the sum too', () => {
    const { bands } = spreadOf([1, 1, 8], [5]);
    expect(bands).toEqual([{ count: 2 / 3, sum: 0.2 }, { count: 1 / 3, sum: 0.8 }]);
  });

  it('reads the median, the 90th percentile and the share of the largest tenth', () => {
    const spread = spreadOf(counting(11), SIZE_EDGES.cost);
    expect(spread.median).toBe(6);
    expect(spread.p90).toBe(10);
    // A tenth of 11 is rounded up: the two largest, 11 and 10, of 66.
    expect(spread.topShare).toBeCloseTo(21 / 66);
  });

  it('gives no 90th percentile and no top share under 10 sizes', () => {
    expect(spreadOf(counting(9), SIZE_EDGES.cost)).toMatchObject({ median: 5, p90: undefined, topShare: undefined });
    expect(spreadOf(counting(10), SIZE_EDGES.cost).topShare).toBeCloseTo(10 / 55);
  });

  it('has nothing to say without a size, and no share of a sum of 0', () => {
    expect(spreadOf([], [5])).toEqual({ bands: [{ count: 0, sum: 0 }, { count: 0, sum: 0 }], median: undefined, p90: undefined, topShare: undefined });
    expect(spreadOf(Array.from<number>({ length: 10 }).fill(0), [5])).toMatchObject({ median: 0, topShare: undefined });
  });
});
