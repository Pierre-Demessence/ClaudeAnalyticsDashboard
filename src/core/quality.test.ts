import { describe, expect, it } from 'vitest';

import { hasQualityFields, QUALITY_FORMAT } from './quality.ts';

describe('hasQualityFields', () => {
  it('is true from the quality format on', () => {
    expect(QUALITY_FORMAT).toBe(11);
    expect(hasQualityFields({ format: 11 })).toBe(true);
    expect(hasQualityFields({ format: 12 })).toBe(true);
  });

  it('is false for an earlier format and for a call read before the format was kept', () => {
    expect(hasQualityFields({ format: 10 })).toBe(false);
    expect(hasQualityFields({ format: 0 })).toBe(false);
    expect(hasQualityFields({})).toBe(false);
  });
});
