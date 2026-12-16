// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { BacktestScore, DemandReport, RatioScore } from '../src/core/backtest.ts';

import { formatShared, personArgs } from './share-backtest.ts';

function score(medianAbsError: number): BacktestScore {
  const none = { falseNegatives: 0, falsePositives: 0, truePositives: 0 };
  return { above: 0.25, below: 0.25, bias: 0, coverage: 0.5, kind: 'weekly', lead: 'all', likely: none, medianAbsError, method: 'scheduled', samples: 10, tight: none, windows: 2 };
}

const ratio = (medianAbsError: number): RatioScore => ({ name: 'pooled', band: 'all', bias: 0, horizonMs: 6 * 3_600_000, medianAbsError, samples: 4, windows: 1 });

describe('personArgs', () => {
  it('scores a person from their first message to their last by default', () => {
    expect(personArgs(['--ratios'])).toEqual(['--ratios', '--now', 'end', '--weeks', 'all']);
  });

  it('keeps a range the run asks for', () => {
    expect(personArgs(['--weeks', '8', '--now', '2026-12-01T00:00:00Z'])).toEqual(['--weeks', '8', '--now', '2026-12-01T00:00:00Z']);
  });
});

describe('formatShared', () => {
  it('prints the dates each person\'s data covers', () => {
    const span = { end: Date.parse('2026-12-15T20:00:00Z'), start: Date.parse('2026-09-28T08:00:00Z') };
    const text = formatShared([{ name: 'alice', output: { ratios: [ratio(1)], span }, timeZone: 'UTC' }]);
    expect(text).toContain('== alice (UTC, 2026-09-28 to 2026-12-15) ==');
  });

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
