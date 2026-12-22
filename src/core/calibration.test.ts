import { describe, expect, it } from 'vitest';

import type { Snapshot } from './types.ts';

import { calibrationPoints, fitRatio, fiveHourCalibrationPoints } from './calibration.ts';
import { limitCost } from './offers.ts';

const DAY = 86_400_000;

function snap(ts: string, weekly: number, claudeCodeShare?: number): Snapshot {
  return { claudeCodeShare, source: 'endpoint', ts, weekly, weeklyResetsAt: '2026-10-07T20:00:00.000Z' };
}

describe('calibrationPoints', () => {
  it('pairs the Claude Code part of each reading with the cost since the window started', () => {
    const costBetween = (from: number, to: number) => (to - from) / DAY * 10; // $10 per day
    const points = calibrationPoints([snap('2026-10-01T20:00:00Z', 40, 50)], costBetween);
    expect(points).toEqual([{ cost: 10, ts: Date.parse('2026-10-01T20:00:00Z'), usage: 20 }]);
  });

  it('skips windows that started before the first imported message', () => {
    const points = calibrationPoints([snap('2026-10-02T00:00:00Z', 30)], () => 5, Date.parse('2026-10-01T00:00:00Z'));
    expect(points).toEqual([]);
  });

  it('counts the cost of a reading from where its part started', () => {
    const costBetween = (from: number, to: number) => (to - from) / DAY * 10;
    const startOf = () => Date.parse('2026-10-01T00:00:00Z');
    const points = calibrationPoints([snap('2026-10-02T00:00:00Z', 30)], costBetween, 0, startOf);
    expect(points).toEqual([{ cost: 10, ts: Date.parse('2026-10-02T00:00:00Z'), usage: 30 }]);
  });

  it('keeps a part that started after the first message although its window started before', () => {
    const startOf = () => Date.parse('2026-10-01T12:00:00Z');
    const dataStart = Date.parse('2026-10-01T00:00:00Z');
    // The window began 30 Sep 20:00, before the data; the part began after it.
    const reading = { ...snap('2026-10-02T00:00:00Z', 30), weeklyResetsAt: '2026-10-07T20:00:00.000Z' };
    expect(calibrationPoints([reading], () => 5, dataStart)).toEqual([]);
    expect(calibrationPoints([reading], () => 5, dataStart, startOf)).toHaveLength(1);
  });

  it('uses the whole reading when the share is unknown, and skips coarse readings', () => {
    const costBetween = () => 5;
    const points = calibrationPoints([snap('2026-10-02T00:00:00Z', 30), snap('2026-10-01T00:00:00Z', 4)], costBetween);
    expect(points.map(p => p.usage)).toEqual([30]);
  });

  it('adds a credit back to the reading before its Claude Code share, and keeps a coarse reading it lifts', () => {
    const creditOf = (s: Snapshot) => (s.weekly === 40 ? 20 : 2);
    const points = calibrationPoints([snap('2026-10-02T00:00:00Z', 40, 50), snap('2026-10-03T00:00:00Z', 4)], () => 5, 0, undefined, creditOf);
    expect(points.map(p => p.usage)).toEqual([30, 6]);
  });
});

describe('the fits through a usage offer', () => {
  const HOUR = 3_600_000;
  const offers = [{ from: Date.parse('2026-10-04T10:00:00Z'), multiplier: 2, to: Date.parse('2026-10-10T10:00:00Z') }];
  const plain = (from: number, to: number) => (to - from) / HOUR; // $1 an hour
  const costBetween = limitCost(plain, offers);
  // The % Anthropic shows at a true rate of `k`: each hour counts by the offer it is in.
  const percent = (k: number, from: number, to: number) => {
    let sum = 0;
    for (let ms = from; ms < to; ms += HOUR)
      sum += k * (ms >= offers[0]!.from && ms < offers[0]!.to ? 0.5 : 1);
    return sum;
  };
  // Before, during, across and after the offer.
  const resets = ['2026-10-04T08:00:00.000Z', '2026-10-06T20:00:00.000Z', '2026-10-13T20:00:00.000Z', '2026-10-20T20:00:00.000Z'].map(iso => Date.parse(iso));

  it('returns the true weekly rate', () => {
    const snapshots = resets.flatMap(reset => [30, 90, 150].map((hours): Snapshot => {
      const start = reset - 7 * DAY;
      return { source: 'endpoint', ts: new Date(start + hours * HOUR).toISOString(), weekly: percent(0.4, start, start + hours * HOUR), weeklyResetsAt: new Date(reset).toISOString() };
    }));
    const now = resets.at(-1)!;
    expect(fitRatio(calibrationPoints(snapshots, costBetween), now)).toMatchObject({ k: expect.closeTo(0.4, 10), rmse: expect.closeTo(0, 10) });
    expect(fitRatio(calibrationPoints(snapshots, plain), now)!.k).toBeLessThan(0.38);
  });

  it('returns the true 5-hour rate', () => {
    // Windows before the offer, over its start, inside it, over its end and after it.
    const snapshots = ['2026-10-03T10:00:00Z', '2026-10-04T08:00:00Z', '2026-10-06T10:00:00Z', '2026-10-10T07:00:00Z', '2026-10-12T10:00:00Z'].map((iso): Snapshot => {
      const start = Date.parse(iso);
      return { fiveHour: percent(6, start, start + 4 * HOUR), fiveHourResetsAt: new Date(start + 5 * HOUR).toISOString(), source: 'endpoint', ts: new Date(start + 4 * HOUR).toISOString(), weekly: 1, weeklyResetsAt: new Date(resets[1]!).toISOString() };
    });
    expect(fitRatio(fiveHourCalibrationPoints(snapshots, costBetween), resets.at(-1)!)).toMatchObject({ k: expect.closeTo(6, 10), n: 5, rmse: expect.closeTo(0, 10) });
  });
});

describe('fiveHourCalibrationPoints', () => {
  const costBetween = (from: number, to: number) => (to - from) / 3_600_000 * 4; // $4 per hour
  const reading = (fiveHour: number | undefined, fiveHourResetsAt?: string): Snapshot =>
    ({ fiveHour, fiveHourResetsAt, source: 'endpoint', ts: '2026-10-02T10:00:00.000Z', weekly: 50, weeklyResetsAt: '2026-10-07T20:00:00.000Z' });

  it('pairs the 5-hour % with the cost since that window started', () => {
    // The window ends at 12:00, so it opened at 07:00: 3 hours, $12, before the reading.
    expect(fiveHourCalibrationPoints([reading(30, '2026-10-02T12:00:00.000Z')], costBetween))
      .toEqual([{ cost: 12, ts: Date.parse('2026-10-02T10:00:00Z'), usage: 30 }]);
  });

  it('skips readings without a reset time, coarse readings and windows before the data', () => {
    const points = fiveHourCalibrationPoints(
      [reading(30), reading(undefined), reading(3, '2026-10-02T12:00:00.000Z'), reading(30, '2026-10-02T12:00:00.000Z')],
      costBetween,
      Date.parse('2026-10-02T08:00:00Z'),
    );
    expect(points).toEqual([]);
  });
});

describe('fitRatio', () => {
  const now = Date.parse('2026-10-07T00:00:00Z');

  it('recovers an exact ratio', () => {
    const points = [10, 20, 40].map(cost => ({ cost, ts: now, usage: cost * 0.5 }));
    const fit = fitRatio(points, now)!;
    expect(fit.k).toBeCloseTo(0.5);
    expect(fit.rmse).toBeCloseTo(0);
    expect(fit.n).toBe(3);
  });

  it('reports the time of its oldest reading', () => {
    const points = [3, 1, 2].map(i => ({ cost: i, ts: now - i * DAY, usage: i }));
    expect(fitRatio(points, now)!.from).toBe(new Date(now - 3 * DAY).toISOString());
  });

  it('weights recent readings more', () => {
    const old = { cost: 10, ts: now - 60 * DAY, usage: 100 }; // k = 10, four half-lives ago
    const recent = [{ cost: 10, ts: now, usage: 10 }, { cost: 20, ts: now, usage: 20 }]; // k = 1
    expect(fitRatio([old, ...recent], now)!.k).toBeLessThan(2);
  });

  it('needs at least three readings', () => {
    expect(fitRatio([{ cost: 1, ts: now, usage: 1 }, { cost: 2, ts: now, usage: 2 }], now)).toBeUndefined();
  });
});
