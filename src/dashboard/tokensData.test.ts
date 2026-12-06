import { describe, expect, it } from 'vitest';

import { cacheTop, labelStep, logHeight, usesDayNumbers } from '@/dashboard/tokensData';

describe('cacheTop', () => {
  it('places 100% at the top and 50% at the bottom, the reference line between', () => {
    expect(cacheTop(1)).toBe(0);
    expect(cacheTop(0.5)).toBe(100);
    expect(cacheTop(0.9)).toBeCloseTo(20);
  });

  it('keeps a share outside the scale on its edge', () => {
    expect(cacheTop(0.1)).toBe(100);
    expect(cacheTop(1.2)).toBe(0);
  });
});

describe('cache axis labels', () => {
  it('labels each of up to 14 days by its day number', () => {
    expect(usesDayNumbers(14, 'day')).toBe(true);
    expect(labelStep(14, 'day')).toBe(1);
  });

  it('prints about 7 dates for more days, and for any run of weeks', () => {
    expect(usesDayNumbers(15, 'day')).toBe(false);
    expect(labelStep(28, 'day')).toBe(4);
    expect(usesDayNumbers(3, 'week')).toBe(false);
    expect(labelStep(14, 'week')).toBe(2);
    expect(labelStep(3, 'week')).toBe(1);
  });
});

describe('logHeight', () => {
  it('gives the largest bin the full height, an empty one none and a single message a visible bar', () => {
    expect(logHeight(1000, 1000)).toBeCloseTo(100);
    expect(logHeight(0, 1000)).toBe(0);
    expect(logHeight(1, 100000)).toBeGreaterThanOrEqual(2);
  });
});
