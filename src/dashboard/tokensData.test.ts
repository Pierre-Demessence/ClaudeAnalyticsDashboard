import { describe, expect, it } from 'vitest';

import { cacheDayLabel, cacheScale, cacheTop, effortShade, labelStep, logHeight, usesDayLabels } from '@/dashboard/tokensData';

describe('cacheTop', () => {
  it('places 100% at the top and the lowest share at the bottom, the reference line between', () => {
    expect(cacheTop(1, 0.5)).toBe(0);
    expect(cacheTop(0.5, 0.5)).toBe(100);
    expect(cacheTop(0.9, 0.5)).toBeCloseTo(20);
    expect(cacheTop(0.9, 0.8)).toBeCloseTo(50);
  });

  it('keeps a share outside the scale on its edge', () => {
    expect(cacheTop(0.1, 0.5)).toBe(100);
    expect(cacheTop(1.2, 0.5)).toBe(0);
  });
});

describe('cacheScale', () => {
  it('starts in 5% steps just under the lowest day', () => {
    expect(cacheScale([0.62, 0.95]).low).toBe(0.55);
    expect(cacheScale([0.3]).low).toBe(0.25);
    expect(cacheScale([0.5, 0.99]).low).toBe(0.45);
  });

  it('never starts above 85%, so the reference line keeps room', () => {
    expect(cacheScale([0.97, 0.99]).low).toBe(0.85);
    expect(cacheScale([]).low).toBe(0.85);
  });

  it('labels the bottom, the 90% reference and the top, with nothing crowding the reference', () => {
    expect(cacheScale([0.97]).ticks).toEqual([0.85, 0.9, 1]);
    expect(cacheScale([0.87]).ticks).toEqual([0.8, 0.85, 0.9, 1]);
    expect(cacheScale([0.62]).ticks).toEqual([0.6, 0.7, 0.8, 0.9, 1]);
    const wide = cacheScale([0.02]);
    expect(wide.low).toBe(0);
    expect(wide.ticks).toEqual([0, 0.25, 0.5, 0.75, 0.9, 1]);
  });

  it('keeps every tick inside the scale', () => {
    for (const shares of [[0.1], [0.4, 0.9], [0.77], [0.99]]) {
      const { low, ticks } = cacheScale(shares);
      expect(ticks.every(tick => tick >= low && tick <= 1)).toBe(true);
    }
  });
});

describe('cache axis labels', () => {
  it('labels each of up to 14 days by its weekday and day number', () => {
    expect(usesDayLabels(14, 'day')).toBe(true);
    expect(labelStep(14, 'day')).toBe(1);
    expect(cacheDayLabel('2026-12-02', true)).toBe('Wed 2');
  });

  it('prints about 7 dates for more days, and for any run of weeks', () => {
    expect(usesDayLabels(15, 'day')).toBe(false);
    expect(labelStep(28, 'day')).toBe(4);
    expect(usesDayLabels(3, 'week')).toBe(false);
    expect(labelStep(14, 'week')).toBe(2);
    expect(labelStep(3, 'week')).toBe(1);
    expect(cacheDayLabel('2026-12-02', false)).toBe('2 Dec');
  });
});

describe('logHeight', () => {
  it('gives the largest bin the full height, an empty one none and a single message a visible bar', () => {
    expect(logHeight(1000, 1000)).toBeCloseTo(100);
    expect(logHeight(0, 1000)).toBe(0);
    expect(logHeight(1, 100000)).toBeGreaterThanOrEqual(2);
  });
});

describe('effortShade', () => {
  it('gives each effort level its own step of the ramp, lowest to highest', () => {
    expect(['low', 'medium', 'high', 'xhigh', 'max'].map(effortShade)).toEqual([1, 2, 3, 4, 5]);
  });

  it('puts a level it does not know in the middle', () => {
    expect(effortShade('ultra')).toBe(3);
  });
});
