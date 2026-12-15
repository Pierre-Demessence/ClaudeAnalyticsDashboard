// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { BacktestScore, DemandReport, RatioScore } from '../src/core/backtest.ts';

import { formatShared } from './share-backtest.ts';

function score(medianAbsError: number): BacktestScore {
  const none = { falseNegatives: 0, falsePositives: 0, truePositives: 0 };
  return { coverage: 0.5, kind: 'weekly', lead: 'all', likely: none, medianAbsError, method: 'scheduled', samples: 10, tight: none, windows: 2 };
}

const ratio = (medianAbsError: number): RatioScore => ({ name: 'pooled', band: 'all', bias: 0, horizonMs: 6 * 3_600_000, medianAbsError, samples: 4, windows: 1 });

describe('formatShared', () => {
  it('prints each person, then the pooled forecast where each counts the same', () => {
    const text = formatShared([
      { name: 'alice', output: { forecast: { leftOut: { fiveHour: 1, weekly: 0 }, scores: [score(10)] } }, timeZone: 'Europe/Paris' },
      { name: 'bob', output: { forecast: { leftOut: { fiveHour: 2, weekly: 1 }, scores: [score(4)] } }, timeZone: 'Asia/Tokyo' },
    ]);
    expect(text).toContain('== alice (Europe/Paris) ==');
    expect(text).toContain('== bob (Asia/Tokyo) ==');
    const pooled = text.slice(text.indexOf('Pooled over 2 people'));
    expect(pooled).toContain('median error 7.0 pts');
    expect(pooled).toContain('Left out for lack of a final value: 1 weekly, 3 5-hour windows.');
  });

  it('pools the ratio scores', () => {
    const text = formatShared([
      { name: 'alice', output: { ratios: [ratio(1)] }, timeZone: 'UTC' },
      { name: 'bob', output: { ratios: [ratio(3)] }, timeZone: 'UTC' },
    ]);
    expect(text.slice(text.indexOf('Pooled over 2 people'))).toContain('median error 2.00 pts');
  });

  it('leaves the demand check per person', () => {
    const demand: DemandReport = { atLimit: 0, byPlan: [], noTarget: 0, notCut: 0, plan: 'max5', samples: [] };
    expect(formatShared([{ name: 'alice', output: { demand }, timeZone: 'UTC' }])).toContain('The demand check is not pooled');
  });
});
