import { describe, expect, it } from 'vitest';

import type { BacktestScore, RatioScore } from './backtest.ts';

import { poolRatioScores, poolScores } from './backtestPool.ts';

function score(overrides: Partial<BacktestScore>): BacktestScore {
  return {
    above: 0.25,
    below: 0.25,
    bias: 0,
    coverage: 0.5,
    kind: 'weekly',
    lead: 'all',
    likely: { falseNegatives: 0, falsePositives: 0, truePositives: 0 },
    medianAbsError: 10,
    method: 'scheduled',
    samples: 10,
    tight: { falseNegatives: 0, falsePositives: 0, truePositives: 0 },
    windows: 2,
    ...overrides,
  };
}

describe('poolScores', () => {
  it('gives each person the same weight, whatever their samples', () => {
    const heavy = [score({ above: 0.5, below: 0.3, bias: 6, coverage: 0.2, medianAbsError: 20, samples: 1000, windows: 30 })];
    const light = [score({ above: 0, below: 0.2, bias: -2, coverage: 0.8, medianAbsError: 4, samples: 10, windows: 2 })];
    expect(poolScores([heavy, light])).toEqual([score({ above: 0.25, below: 0.25, bias: 2, coverage: 0.5, medianAbsError: 12, samples: 1010, windows: 32 })]);
  });

  it('pools each kind, method and lead apart, over the people who have it', () => {
    const a = [score({ medianAbsError: 2 }), score({ kind: 'fiveHour', medianAbsError: 7, method: 'calibrated' })];
    const b = [score({ medianAbsError: 4 })];
    const pooled = poolScores([a, b]);
    expect(pooled).toHaveLength(2);
    expect(pooled.find(s => s.kind === 'weekly')!.medianAbsError).toBe(3);
    expect(pooled.find(s => s.kind === 'fiveHour')!.medianAbsError).toBe(7);
  });

  it('sums warning counts and averages the rates the people have', () => {
    const a = [score({ likely: { falseNegatives: 1, falsePositives: 2, precision: 0.6, recall: 0.5, truePositives: 3 } })];
    const b = [score({ likely: { falseNegatives: 0, falsePositives: 1, precision: 0.2, truePositives: 1 } })];
    expect(poolScores([a, b])[0]!.likely).toEqual({ falseNegatives: 1, falsePositives: 3, precision: 0.4, recall: 0.5, truePositives: 4 });
  });
});

describe('poolRatioScores', () => {
  it('averages error and bias per horizon, ratio and band', () => {
    const ratio = (overrides: Partial<RatioScore>): RatioScore => ({ name: 'pooled', band: 'all', bias: 0, horizonMs: 3_600_000, medianAbsError: 1, samples: 5, windows: 1, ...overrides });
    const pooled = poolRatioScores([[ratio({ bias: 2, medianAbsError: 1 }), ratio({ name: 'own' })], [ratio({ bias: -1, medianAbsError: 3, samples: 50 })]]);
    expect(pooled).toHaveLength(2);
    expect(pooled.find(s => s.name === 'pooled')).toEqual(ratio({ bias: 0.5, medianAbsError: 2, samples: 55, windows: 2 }));
  });
});
