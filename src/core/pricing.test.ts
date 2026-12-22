import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { borrowedPriceOf, cacheWritePrice, costParts, messageCost, priceFor, saving } from './pricing.ts';

const base: UsageRecord = {
  cacheRead: 1_000_000,
  cacheWrite1h: 1_000_000,
  cacheWrite5m: 1_000_000,
  input: 1_000_000,
  key: 'k',
  model: 'claude-opus-5-5',
  output: 1_000_000,
  project: 'p',
  ts: '2026-10-01T00:00:00Z',
};

describe('priceFor', () => {
  it('matches the longest model prefix, including dated ids', () => {
    expect(priceFor('claude-opus-5-5')?.input).toBe(4);
    expect(priceFor('claude-opus-5')?.input).toBe(5);
    expect(priceFor('claude-haiku-4-5-20251001')?.input).toBe(1);
  });

  it('prices Fable 5.2 at its own list price, not at the Fable 5 price', () => {
    expect(priceFor('claude-fable-5-2')).toEqual({ cacheRead: 0.2, input: 8, output: 40 });
  });

  it.each(['opus', 'sonnet'])('prices the 5.6 %s as the 5.5 one, every token kind included', (family) => {
    const parts = costParts({ ...base, model: `claude-${family}-5-6` });
    expect(parts).toBeDefined();
    expect(parts).toEqual(costParts({ ...base, model: `claude-${family}-5-5` }));
  });

  it('returns undefined for unknown models', () => {
    expect(priceFor('claude-unknown-9')).toBeUndefined();
    expect(priceFor('claude-unknown-9')).toBeUndefined();
  });

  it('returns the same answer on repeated calls', () => {
    expect(priceFor('claude-opus-5-5')).toBe(priceFor('claude-opus-5-5'));
  });
});

describe('borrowedPriceOf', () => {
  it('names the older model whose price a newer one takes', () => {
    expect(borrowedPriceOf('claude-opus-5-7')).toBe('claude-opus-5');
    expect(borrowedPriceOf('claude-opus-5-7-20270301')).toBe('claude-opus-5');
  });

  it('is undefined for an exact name, a dated one and one nothing matches', () => {
    expect(borrowedPriceOf('claude-opus-5-6')).toBeUndefined();
    expect(borrowedPriceOf('claude-haiku-4-5-20251001')).toBeUndefined();
    expect(borrowedPriceOf('claude-unknown-9')).toBeUndefined();
  });
});

describe('messageCost', () => {
  it('prices every token kind at its own rate', () => {
    // Opus 5.5: 4 input + 20 output + 5 (1.25× write) + 8 (2× write) + 0.2 read.
    expect(messageCost(base)).toEqual({ cost: 37.2, known: true });
  });

  it('doubles the price in fast mode', () => {
    expect(messageCost({ ...base, speed: 'fast' }).cost).toBeCloseTo(74.4);
  });

  it('flags unknown models with zero cost', () => {
    expect(messageCost({ ...base, model: 'claude-unknown-9' })).toEqual({ cost: 0, known: false });
  });

  it('prices Sonnet 5.5 cache reads at 5% of its input price, as Opus 5.5', () => {
    expect(costParts({ ...base, model: 'claude-sonnet-5-5' })?.cacheRead).toBeCloseTo(0.1);
  });

  describe('haiku 5.5, priced by the length of the prompt', () => {
    const haiku = (tokens: Partial<UsageRecord>): UsageRecord => ({ ...base, cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, model: 'claude-haiku-5-5', output: 1_000, ...tokens });

    it('uses the base prices up to 100,000 prompt tokens', () => {
      // 10k input at $0.10, 90k cache reads at $0.01, 1k output at $0.50 per million.
      expect(messageCost(haiku({ cacheRead: 90_000, input: 10_000 })).cost).toBeCloseTo(0.0024, 8);
    });

    it('bills the whole request at the higher prices over 100,000 prompt tokens, cache reads and writes included', () => {
      // 10k input at $0.50, 140k cache reads at $0.05, 1k output at $2.50 per million.
      expect(messageCost(haiku({ cacheRead: 140_000, input: 10_000 })).cost).toBeCloseTo(0.0145, 8);
      // 60k written for 5 minutes at $0.625, 50k read at $0.05, 1k output at $2.50.
      expect(messageCost(haiku({ cacheRead: 50_000, cacheWrite5m: 60_000 })).cost).toBeCloseTo(0.0425, 8);
    });

    it('is a known model', () => {
      expect(priceFor('claude-haiku-5-5')).toEqual({ cacheRead: 0.01, input: 0.1, output: 0.5 });
    });
  });
});

describe('costParts', () => {
  it('prices each token kind separately, fast mode included', () => {
    expect(costParts(base)).toEqual({ cacheRead: 0.2, cacheWrite1h: 8, cacheWrite5m: 5, input: 4, output: 20 });
    expect(costParts({ ...base, speed: 'fast' })?.cacheWrite1h).toBe(16);
  });

  it('is undefined for unknown models', () => {
    expect(costParts({ ...base, model: 'claude-unknown-9' })).toBeUndefined();
  });
});

describe('cacheWritePrice', () => {
  const written = (cacheWrite5m: number, cacheWrite1h: number) => cacheWritePrice({ ...base, cacheWrite1h, cacheWrite5m }) * 1_000_000;

  it('is the price per token of the call\'s own mix of lifetimes, the 5-minute one without a write', () => {
    expect([written(10, 0), written(0, 10), written(10, 10), written(0, 0)].map(price => Math.round(price * 100) / 100)).toEqual([5, 8, 6.5, 5]);
  });

  it('doubles in fast mode, and is 0 without a price', () => {
    expect(cacheWritePrice({ ...base, speed: 'fast' }) * 1_000_000).toBeCloseTo(13);
    expect(cacheWritePrice({ ...base, model: 'claude-unknown-9' })).toBe(0);
  });
});

describe('saving', () => {
  it('is the Opus cost minus the same tokens at the newest Sonnet price', () => {
    // Sonnet 5.5: 2 input + 10 output + 2.5 (1.25× write) + 4 (2× write) + 0.1 read = 18.6, half of Opus 5.5's 37.2.
    expect(saving(base, 'sonnet')).toBeCloseTo(18.6);
  });

  it('drops the fast-mode surcharge, which the target does not have', () => {
    expect(saving({ ...base, speed: 'fast' }, 'sonnet')).toBeCloseTo(74.4 - 18.6);
  });

  it('is negative when the target is dearer', () => {
    // Sonnet 5.5 costs 18.6 and Opus 5.5 37.2; Fable 5.2 costs 8 + 40 + 10 + 16 + 0.2 = 74.2.
    expect(saving({ ...base, model: 'claude-sonnet-5-5' }, 'opus')).toBeCloseTo(-18.6);
    expect(saving(base, 'fable')).toBeCloseTo(37.2 - 74.2);
  });

  it('prices the target by the prompt, as it would on its own', () => {
    // A prompt over 100k tokens pays Haiku 5.5's higher price: 0.5 + 2.5 + 0.625 + 1 + 0.05 = 4.675.
    expect(saving(base, 'haiku')).toBeCloseTo(37.2 - 4.675);
    const short = { ...base, cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 1000, output: 1000 };
    expect(saving(short, 'haiku')).toBeCloseTo((1000 * 4 + 1000 * 20) / 1_000_000 - (1000 * 0.1 + 1000 * 0.5) / 1_000_000);
  });

  it('is zero when either model has no price', () => {
    expect(saving({ ...base, model: 'claude-opus-9' }, 'sonnet')).toBe(0);
    expect(saving({ ...base, model: 'claude-unknown-9' }, 'haiku')).toBe(0);
  });
});
