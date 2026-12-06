import { describe, expect, it } from 'vitest';

import { driftScale, tickText } from '@/dashboard/calibrationData';

describe('driftScale', () => {
  it('zooms around the usual ratio: the ±15% band and every point fit, on round steps', () => {
    const ratios = [7.8, 8.1, 7.6, 8, 7.9, 7.7, 8.2, 9.4, 9.7, 9.6, 9.8, 9.7];
    const scale = driftScale(ratios, 7.9);
    expect(scale.lo).toBeLessThanOrEqual(7.9 * 0.85);
    expect(scale.hi).toBeGreaterThanOrEqual(9.8);
    expect(scale.ticks[0]).toBe(scale.lo);
    expect(scale.ticks.at(-1)).toBe(scale.hi);
    expect(scale.ticks.length).toBeLessThanOrEqual(6);
  });

  it('centers on the median of the points while there is no usual ratio', () => {
    const scale = driftScale([10, 10, 10], undefined);
    expect(scale.lo).toBeLessThanOrEqual(8.5);
    expect(scale.hi).toBeGreaterThanOrEqual(11.5);
  });

  it('has a range for a single point and for none', () => {
    const one = driftScale([4], undefined);
    expect(one.hi).toBeGreaterThan(one.lo);
    expect(driftScale([], undefined).hi).toBeGreaterThan(0);
  });

  it('never goes below zero, and starts at it when the lowest point is near it', () => {
    expect(driftScale([0.05, 0.3], 0.1).lo).toBe(0);
  });

  it('writes a tick with a decimal only when it has one', () => {
    expect(tickText(8)).toBe('8%');
    expect(tickText(7.5)).toBe('7.5%');
    expect(tickText(0.30000000000000004)).toBe('0.3%');
  });
});
