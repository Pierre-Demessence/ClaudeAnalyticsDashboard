import { describe, expect, it } from 'vitest';

import type { FamilyActiveLeft } from './activePace.ts';
import type { SummaryInput } from './summary.ts';
import type { ApiEvent, PlanPeriod, Snapshot, UsageRecord } from './types.ts';

import { DAY_MS, HOUR_MS } from './calibration.ts';
import { clockMs } from './offers.ts';
import { buildRanged } from './ranged.ts';
import { sessionStats } from './sessions.ts';
import { buildSummary, prepareSummary } from './summary.ts';

const NOW = Date.parse('2026-10-20T12:00:00Z');
const RESET = '2026-10-21T20:00:00.000Z';

/** $20 of Opus 5.5 output per record. */
function rec(ts: number, model = 'claude-opus-5-5'): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: `${ts}${model}`, model, output: 1_000_000, project: 'p', ts: new Date(ts).toISOString() };
}

function snap(ts: number, weekly: number, weeklyResetsAt: string, extra: Partial<Snapshot> = {}): Snapshot {
  return { source: 'endpoint', ts: new Date(ts).toISOString(), weekly, weeklyResetsAt, ...extra };
}

describe('buildSummary', () => {
  // One record per day at noon UTC for 3 weeks: $20/day.
  const records = Array.from({ length: 21 }, (_, i) => rec(NOW - (i + 1) * DAY_MS));
  /** The 7 days up to the end of today, the span of the former default sessions. */
  const lastSevenDays = { from: Date.parse('2026-10-14T00:00:00Z'), to: Date.parse('2026-10-21T00:00:00Z') };

  it('shows the current week with a forecast and the plan conversions', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    const snapshots = [1, 2, 3, 4].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET));
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' });

    expect(summary.plan).toBe('pro');
    expect(summary.current).toMatchObject({ resetsAt: RESET, weekly: 40 });
    // Each reading: d × 10 % against d × $20 → k = 0.5 %/$.
    expect(summary.calibration?.k).toBeCloseTo(0.5, 1);
    expect(summary.current?.forecast?.method).toBe('calibrated');
    expect(prepareSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' }).weeks).toEqual([]);
  });

  it('reuses the index for the same records array and builds a new one for a copy', () => {
    const input = { endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [], timeZone: 'UTC' };
    const first = prepareSummary(input).index;
    expect(prepareSummary(input).index).toBe(first);
    expect(prepareSummary({ ...input, records: [...records] }).index).not.toBe(first);
  });

  it('builds the 5-hour windows once from the oldest start asked and only rebuilds for an older one', () => {
    const long = Array.from({ length: 60 }, (_, i) => rec(NOW - (i + 1) * DAY_MS));
    const { sessionWindowsFrom } = prepareSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: long, snapshots: [], timeZone: 'UTC' });
    // The preparation already asked for the 28 days of the 5-hour forecast; windows are listed newest first.
    const late = sessionWindowsFrom(NOW - 10 * DAY_MS);
    expect(sessionWindowsFrom(NOW - 5 * DAY_MS)).toBe(late);
    const older = sessionWindowsFrom(NOW - 40 * DAY_MS);
    expect(older).not.toBe(late);
    expect(older.length).toBeGreaterThan(late.length);
    expect(older.slice(0, late.length)).toEqual(late);
    const all = sessionWindowsFrom(-Infinity);
    expect(all.length).toBeGreaterThan(older.length);
    expect(all.slice(0, older.length)).toEqual(older);
    expect(sessionWindowsFrom(NOW - 40 * DAY_MS)).toBe(all);
  });

  describe('with a plan change in a week', () => {
    const upgradeTo = (ms: number): PlanPeriod[] => [
      { from: '2026-09-01T00:00:00.000Z', plan: 'pro', source: 'detected' },
      { from: new Date(ms).toISOString(), plan: 'max5', source: 'manual' },
    ];
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    const readings = [1, 2, 3, 4].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET));

    it('calibrates the readings after an upgrade from the upgrade on', () => {
      const run = (extra: UsageRecord[], planHistory: PlanPeriod[]) => buildSummary({ endpointEnabled: true, now: NOW, planHistory, records: [...records, ...extra], snapshots: readings, timeZone: 'UTC' });
      const upgrade = upgradeTo(windowStart + DAY_MS / 2);
      // A record between the window start and the upgrade belongs to the Pro part: it must not count.
      const before = rec(windowStart + 2 * HOUR_MS);
      expect(run([], upgrade).calibration?.k).toBeCloseTo(0.5, 1);
      expect(run([before], upgrade).calibration?.k).toBe(run([], upgrade).calibration?.k);
      // An upgrade before the window leaves its cost whole.
      expect(run([before], upgradeTo(windowStart - DAY_MS)).calibration?.k).not.toBe(run([], upgradeTo(windowStart - DAY_MS)).calibration?.k);
    });

    it('flags the week and keeps it in the typical week and the plan fit', () => {
      const snapshots = [
        snap(Date.parse('2026-10-07T19:00:00Z'), 40, '2026-10-07T20:00:00.000Z'),
        snap(Date.parse('2026-10-14T19:00:00Z'), 5, '2026-10-14T20:00:00.000Z'),
      ];
      const input = { endpointEnabled: true, now: NOW, planHistory: upgradeTo(Date.parse('2026-10-10T00:00:00Z')), records, snapshots, timeZone: 'UTC' };
      const summary = buildSummary(input);
      const { weeks } = prepareSummary(input);
      expect(weeks.map(w => w.planChange)).toEqual([undefined, true]);
      expect(summary.weekHistory.weeks.filter(w => w.planChange).map(w => w.end)).toEqual(['2026-10-14T20:00:00.000Z']);
      expect(summary.planFit.weeks.map(w => w.start)).toEqual(['2026-09-30T20:00:00.000Z', '2026-10-07T20:00:00.000Z']);
      expect(summary.weekHistory.weeks.find(w => w.planChange)?.parts?.map(part => part.plan)).toEqual(['pro', 'max5']);
      // The restarted week: no Pro reading (an estimated 0) and 5% on Max.
      expect(weeks.map(w => w.percent)).toEqual([40, 5]);
    });
  });

  describe('through a usage offer', () => {
    const HALF = 0.5;
    /** $20 an hour from 4 weeks back: a week has $3360. */
    const start = Date.parse(RESET) - 4 * 7 * DAY_MS;
    const hourly = Array.from({ length: (NOW - start) / HOUR_MS }, (_, i) => rec(start + i * HOUR_MS));
    // From the middle of the last finished week to the middle of the 5-hour window running now.
    const offer = { from: Date.parse(RESET) - 10 * DAY_MS, multiplier: 2, to: NOW - 2 * HOUR_MS };
    const offers = [offer];
    const weight = (ms: number, until = offer.to) => (ms >= offer.from && ms < until ? HALF : 1);
    const used = (k: number, from: number, to: number, until?: number) => hourly.reduce((sum, r) => {
      const ms = Date.parse(r.ts);
      return ms >= from && ms < to ? sum + 20 * k * weight(ms, until) : sum;
    }, 0);
    const K = 0.02;
    const K5 = 0.6;
    const readingsUntil = (until: number) => Array.from({ length: Math.floor((NOW - HOUR_MS - start) / (10 * HOUR_MS)) + 1 }, (_, i) => NOW - HOUR_MS - i * 10 * HOUR_MS).reverse().map((ts) => {
      const weekFrom = start + Math.floor((ts - start) / (7 * DAY_MS)) * 7 * DAY_MS;
      const fiveFrom = ts - 3 * HOUR_MS;
      return snap(ts, used(K, weekFrom, ts, until), new Date(weekFrom + 7 * DAY_MS).toISOString(), { fiveHour: used(K5, fiveFrom, ts, until), fiveHourResetsAt: new Date(fiveFrom + 5 * HOUR_MS).toISOString() });
    });
    const readings = readingsUntil(offer.to);
    const input: SummaryInput = { endpointEnabled: true, now: NOW, offers, planHistory: [], records: hourly, snapshots: readings, timeZone: 'UTC' };
    /** The same with an offer still running. */
    const running: SummaryInput = { ...input, offers: [{ ...offer, to: NOW + DAY_MS }], snapshots: readingsUntil(NOW + DAY_MS) };
    const summary = buildSummary(input);

    it('fits the true rates, pooled, on the 5-hour limit and of the week alone', () => {
      expect(summary.calibration!.k).toBeCloseTo(K, 10);
      expect(summary.fiveHourCalibration!.k).toBeCloseTo(K5, 10);
      expect(summary.current!.weekCalibration!.k).toBeCloseTo(K, 10);
      expect(buildSummary({ ...input, offers: [] }).calibration!.k).toBeLessThan(K * 0.9);
    });

    it('adds the usage since a reading at the rate of its time', () => {
      // The last reading is an hour old and the offer ended an hour before it: one message, in full.
      expect(summary.current!.estimatedNow! - summary.current!.weekly).toBeCloseTo(20 * K, 8);
      expect(summary.fiveHourSession!.estimatedNow! - summary.fiveHourSession!.percent).toBeCloseTo(20 * K5, 8);
      const { current, fiveHourSession } = buildSummary(running);
      expect(current!.estimatedNow! - current!.weekly).toBeCloseTo(20 * K * HALF, 8);
      expect(fiveHourSession!.estimatedNow! - fiveHourSession!.percent).toBeCloseTo(20 * K5 * HALF, 8);
    });

    it('counts the offer in a week and a session estimated from transcripts', () => {
      const lastWeekEnd = Date.parse(RESET) - 7 * DAY_MS;
      const sparse = { ...input, snapshots: readings.filter(s => Date.parse(s.weeklyResetsAt) !== lastWeekEnd) };
      const week = buildSummary(sparse).weekHistory.weeks.find(w => Date.parse(w.end) === lastWeekEnd)!;
      expect(week).toMatchObject({ cost: 20 * 168, percent: expect.closeTo(used(K, lastWeekEnd - 7 * DAY_MS, lastWeekEnd), 6), source: 'estimated' });
      const estimated = prepareSummary(input).sessionWindowsFrom(-Infinity).filter(w => w.peakEstimated && !w.capped && w.messages > 0);
      expect(estimated.some(w => weight(Date.parse(w.start)) === HALF)).toBe(true);
      for (const w of estimated)
        expect(w.peak).toBeCloseTo(used(K5, Date.parse(w.start), Date.parse(w.end)), 6);
    });

    it('counts the offer in the end of a week read early', () => {
      const lastWeekEnd = Date.parse(RESET) - 7 * DAY_MS;
      const early = readings.filter(s => Date.parse(s.ts) < lastWeekEnd - 2 * DAY_MS || Date.parse(s.ts) >= lastWeekEnd);
      const week = prepareSummary({ ...input, snapshots: early }).weeks.find(w => Date.parse(w.resetsAt) === lastWeekEnd);
      expect(week).toMatchObject({ estimated: true, percent: expect.closeTo(used(K, lastWeekEnd - 7 * DAY_MS, lastWeekEnd), 6) });
    });

    it('counts the offer in a running week without a reading', () => {
      const weekFrom = Date.parse(RESET) - 7 * DAY_MS;
      const { current } = buildSummary({ ...input, snapshots: readings.filter(s => Date.parse(s.ts) < weekFrom) });
      expect(current).toMatchObject({ estimatedNow: expect.closeTo(used(K, weekFrom, NOW), 6), withoutReading: true });
    });

    it('counts the offer in a part without a reading, before an upgrade', () => {
      const weekFrom = Date.parse(RESET) - 7 * DAY_MS;
      const upgrade = weekFrom + 2 * DAY_MS;
      const planHistory: PlanPeriod[] = [{ from: new Date(start).toISOString(), plan: 'pro', source: 'manual' }, { from: new Date(upgrade).toISOString(), plan: 'max5', source: 'manual' }];
      const snapshots = readings
        .filter(s => Date.parse(s.ts) < weekFrom || Date.parse(s.ts) >= upgrade)
        .map(s => (Date.parse(s.ts) < upgrade ? s : { ...s, weekly: used(K / 5, upgrade, Date.parse(s.ts)) }));
      const { parts } = buildSummary({ ...input, planHistory, snapshots }).current!;
      expect(parts![0]).toMatchObject({ estimated: true, percent: expect.closeTo(used(K, weekFrom, upgrade), 6), plan: 'pro' });
    });

    it('counts the offer in a model cap since its reading', () => {
      // A free message 5 minutes after each: active time for a pace.
      const records = hourly.flatMap(r => [r, { ...rec(Date.parse(r.ts) + 5 * 60_000), output: 0 }]);
      // The message since the reading takes 0.8 points of the cap in full and 0.4 at half.
      const capped = (from: SummaryInput) => from.snapshots.map((s, i, all) => (i === all.length - 1 ? { ...s, modelCaps: [{ allowance: 50, model: 'Opus', percent: 99.4 }] } : s));
      const opusLeft = (from: SummaryInput) => buildSummary({ ...from, records, snapshots: capped(from) }).current!.activeLeftByFamily!.find(f => f.family === 'opus')!;
      expect(opusLeft(input)).toMatchObject({ cap: true, ms: 0 });
      expect(opusLeft(running).ms).toBeGreaterThan(0);
    });

    it('counts the offer in the forecasts and the active time left', () => {
      // A free message 5 minutes after each: 5 active minutes an hour, at $240 per active hour.
      const records = hourly.flatMap(r => [r, { ...rec(Date.parse(r.ts) + 5 * 60_000), output: 0 }]);
      const { current, fiveHourSession } = buildSummary({ ...running, records });
      const week = clockMs(NOW, (100 - current!.estimatedNow!) / K / 240 * HOUR_MS, running.offers);
      expect(week).toBeGreaterThan(DAY_MS);
      expect(current!.activeLeftMs! / week).toBeCloseTo(1, 6);
      expect(current!.activeLeftByFamily!.find(f => f.family === 'opus')!.ms / week).toBeCloseTo(1, 6);
      // Half an hour at the normal rate; at half it lasts the hour to the reset.
      expect((100 - fiveHourSession!.estimatedNow!) / K5 / 240).toBeLessThan(0.6);
      expect(fiveHourSession!.activeLeftMs).toBe(HOUR_MS);
      expect(fiveHourSession!.activeLeftByFamily!.find(f => f.family === 'opus')).toMatchObject({ lasts: true, ms: HOUR_MS });
      // $20 an hour until the resets: 24 hours at half and 8 in full, then an hour at half.
      expect(current!.forecast!.median - current!.estimatedNow!).toBeCloseTo((24 / 2 + 8) * 20 * K, 1);
      expect(fiveHourSession!.forecast!.median - fiveHourSession!.estimatedNow!).toBeCloseTo(20 * K5 / 2, 1);
    });

    it('gives the plan comparison the factor of the week it touches, in the summary and a range', () => {
      // 4 days in full and 3 at half.
      const expected = { offer: 2, rates: [undefined, undefined, expect.closeTo(7 / 5.5, 10)] };
      const { history } = { history: buildRanged(input, { from: start, to: NOW }).planFit };
      for (const planFit of [summary.planFit, history])
        expect({ offer: planFit.offer, rates: planFit.weeks.map(w => w.rate) }).toEqual(expected);
    });

    it('names the offer only while it runs', () => {
      expect(summary.offer).toBeUndefined();
      expect(buildSummary({ ...input, now: offer.to - 1 }).offer).toEqual({ multiplier: 2, to: new Date(offer.to).toISOString() });
      expect(buildSummary({ ...input, now: offer.to }).offer).toBeUndefined();
    });

    it('keeps every amount spent the same with and without it', () => {
      const range = { from: start, to: NOW };
      const spend = (given: SummaryInput['offers']) => {
        const { limits, planFit, weekHistory } = buildSummary({ ...input, offers: given });
        const { breakdown, planCost, sessions, usage } = buildRanged({ ...input, offers: given }, range, undefined, { view: 'tokens' });
        return {
          breakdown,
          drift: limits.drift.map(w => w.cost),
          fit: planFit.weeks.map(w => w.cost),
          planCost,
          sessions: sessions.windows.map(w => [w.start, w.cost, w.projects]),
          usage,
          weeks: weekHistory.weeks.map(w => [w.cost, w.days, w.projects]),
        };
      };
      expect(spend(offers)).toEqual(spend([]));
    });
  });

  it('lists the completed weeks', () => {
    const snapshots = [
      snap(Date.parse('2026-10-07T19:00:00Z'), 40, '2026-10-07T20:00:00.000Z'),
      snap(Date.parse('2026-10-14T19:00:00Z'), 60, '2026-10-14T20:00:00.000Z'),
    ];
    const input = { endpointEnabled: true, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' };
    expect(prepareSummary(input).weeks.map(w => w.percent)).toEqual([40, 60]);
    expect(buildSummary(input).current).toBeUndefined();
  });

  it('takes reset times a minute apart for one window, so a drop between them restarts it', () => {
    // The endpoint rounds each reset time to the minute, which can tip either way.
    const snapshots = [
      snap(Date.parse('2026-10-14T10:00:00Z'), 100, '2026-10-14T20:00:00.000Z'),
      snap(Date.parse('2026-10-14T12:00:00Z'), 3, '2026-10-14T19:59:00.000Z'),
    ];
    const input = { endpointEnabled: true, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' };
    const { weeks } = prepareSummary(input);
    expect(weeks).toHaveLength(1);
    expect(weeks[0]).toMatchObject({ percent: 103, resetsAt: '2026-10-14T20:00:00.000Z' });
    expect(weeks[0]!.parts?.map(part => part.percent)).toEqual([100, 3]);
    expect(buildSummary(input).rangeBasis.resets).toEqual([Date.parse('2026-10-14T20:00:00.000Z')]);
  });

  it('feeds the Plans tab with the completed weeks and the multiplier checks', () => {
    const snapshots = [
      snap(Date.parse('2026-10-07T19:00:00Z'), 40, '2026-10-07T20:00:00.000Z'),
      snap(Date.parse('2026-10-14T19:00:00Z'), 60, '2026-10-14T20:00:00.000Z'),
    ];
    const { multipliers, planFit } = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' });
    expect(planFit.plan).toBe('pro');
    expect(planFit.weeks.map(w => w.demand)).toEqual([40, 60]);
    expect(planFit.weeklyBudget).toBeUndefined();
    expect(multipliers.map(m => [m.from, m.to, m.measured])).toEqual([['pro', 'max5', undefined], ['max5', 'max20', undefined]]);
  });

  it('buckets weekly usage on the reset anchor and daily usage by local day', () => {
    const usage = buildRanged({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [snap(NOW, 10, RESET)], timeZone: 'UTC' }, { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-21T00:00:00Z') }, undefined, { view: 'tokens' }).usage;
    // The first record (29 Sep noon) falls in the window starting 23 Sep 20:00.
    expect(usage.chartByWeek!.map(row => row.bucket)).toEqual([
      '2026-09-23T20:00:00.000Z',
      '2026-09-30T20:00:00.000Z',
      '2026-10-07T20:00:00.000Z',
      '2026-10-14T20:00:00.000Z',
    ]);
    expect(usage.chartByDay?.at(-1)).toMatchObject({ bucket: '2026-10-19', cost: 20 });
  });

  it('flags unknown models and a detected plan that differs from a manual one', () => {
    const summary = buildSummary({
      endpointEnabled: true,
      now: NOW,
      planHistory: [{ from: '2026-01-01T00:00:00Z', plan: 'pro', source: 'manual' }],
      records: [...records, rec(NOW - DAY_MS, 'claude-mystery-1')],
      snapshots: [snap(NOW, 10, RESET, { rateLimitTier: 'default_claude_max_5x', subscriptionType: 'max' })],
      timeZone: 'UTC',
    });
    expect(summary.unknownModels).toEqual(['claude-mystery-1']);
    expect(summary.detectedPlan).toBe('max5');
    expect(summary).toMatchObject({ detected: 'max5', planSource: 'manual' });
  });

  it('lists the models counted at an older one\'s price, apart from the ones without any', () => {
    const models = ['claude-opus-5-7', 'claude-haiku-4-5-20251001', 'claude-mystery-1'];
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [...records, ...models.map(model => rec(NOW - DAY_MS, model))], snapshots: [], timeZone: 'UTC' });
    expect(summary.borrowedPrices).toEqual([{ model: 'claude-opus-5-7', pricedAs: 'claude-opus-5' }]);
    expect(summary.unknownModels).toEqual(['claude-mystery-1']);
  });

  it('reports the raw detection even when it matches the plan, and no source without history', () => {
    const detected = buildSummary({
      endpointEnabled: true,
      now: NOW,
      planHistory: [],
      records: [],
      snapshots: [snap(NOW, 10, RESET, { rateLimitTier: 'default_claude_max_5x', subscriptionType: 'max' })],
      timeZone: 'UTC',
    });
    expect(detected).toMatchObject({ detected: 'max5', detectedPlan: 'max5', planSource: undefined });
    const same = buildSummary({
      endpointEnabled: true,
      now: NOW,
      planHistory: [{ from: '2026-01-01T00:00:00Z', plan: 'max5', source: 'detected' }],
      records: [],
      snapshots: [snap(NOW, 10, RESET, { rateLimitTier: 'default_claude_max_5x', subscriptionType: 'max' })],
      timeZone: 'UTC',
    });
    expect(same).toMatchObject({ detected: 'max5', detectedPlan: undefined, planSource: 'detected' });
  });

  it('builds the limit drift from the readings and the first imported message', () => {
    const snapshots = [snap(NOW, 10, RESET)];
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' });
    expect(summary.limits.readings).toEqual(snapshots);
    expect(summary.limits.readingsPerPeriod).toEqual([]);
    // The window started 14 Oct, after the first record: 10 % over the 5 noon records of 15–19 Oct, $100.
    expect(summary.limits.drift).toMatchObject([{ current: true, resetsAt: RESET }]);
    expect(summary.limits.drift[0]!.ratio).toBeCloseTo(10);
  });

  it('builds the week history, the running window first with its reading', () => {
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [snap(NOW, 10, RESET)], timeZone: 'UTC' });
    expect(summary.weekHistory.weeks[0]).toMatchObject({ cost: 100, end: RESET, inProgress: true, messages: 5, percent: 10, start: '2026-10-14T20:00:00.000Z' });
    expect(summary.weekHistory.weeks[0]!.sessions).toBe(5);
  });

  it('starts a new week without a reading at 0 %, projected from the typical week', () => {
    const lastReset = Date.parse('2026-10-14T20:00:00Z');
    const now = lastReset + 2 * 3_600_000;
    const snapshots = [
      snap(Date.parse('2026-10-07T19:00:00Z'), 40, '2026-10-07T20:00:00.000Z'),
      snap(Date.parse('2026-10-14T19:00:00Z'), 60, '2026-10-14T20:00:00.000Z'),
    ];
    const summary = buildSummary({ endpointEnabled: true, now, planHistory: [], records: records.filter(r => Date.parse(r.ts) < lastReset), snapshots, timeZone: 'UTC' });
    expect(summary.current).toMatchObject({ resetsAt: '2026-10-21T20:00:00.000Z', weekly: 0, withoutReading: true });
    expect(summary.current?.estimatedNow).toBeUndefined();
    expect(summary.current?.forecast).toMatchObject({ median: 50, method: 'typical' });
    expect(summary.current?.pacing.points).toEqual([{ at: lastReset, percent: 0 }]);
  });

  it('keeps the typical week for an uncalibrated week without a reading, even past its first hours', () => {
    const lastReset = Date.parse('2026-10-14T20:00:00Z');
    const snapshots = [
      snap(Date.parse('2026-10-07T19:00:00Z'), 40, '2026-10-07T20:00:00.000Z'),
      snap(Date.parse('2026-10-14T19:00:00Z'), 60, '2026-10-14T20:00:00.000Z'),
    ];
    const summary = buildSummary({ endpointEnabled: true, now: lastReset + 3 * DAY_MS, planHistory: [], records: records.filter(r => Date.parse(r.ts) < lastReset), snapshots, timeZone: 'UTC' });
    expect(summary.current?.forecast).toMatchObject({ median: 50, method: 'typical' });
  });

  it('estimates a week without a reading from transcripts when calibrated', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    // Calibrated on last week's readings (k = 0.5 %/$); nothing read since the reset.
    const lastWeek = Date.parse(RESET) - 14 * DAY_MS;
    const lastReset = new Date(windowStart).toISOString();
    const snapshots = [1, 2, 3, 4].map(d => snap(lastWeek + d * DAY_MS, d * 10, lastReset));
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' });
    expect(summary.current).toMatchObject({ resetsAt: RESET, weekly: 0, withoutReading: true });
    // $20 a day for 5 days since the reset at 0.5 %/$.
    expect(summary.current?.estimatedNow).toBeCloseTo(50, 0);
  });

  it('has no current week without a reading, a calibration and an idle week', () => {
    const snapshots = [snap(Date.parse('2026-10-14T19:00:00Z'), 60, '2026-10-14T20:00:00.000Z')];
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' });
    expect(summary.current).toBeUndefined();
  });

  it('estimates the current % from usage since a stale reading', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    // k = 0.5 %/$ from readings; the last one is 12 h old and $20/day was spent since (noon records).
    const snapshots = [1, 2, 3].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET));
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' });
    expect(summary.current?.weekly).toBe(30);
    expect(summary.current?.estimatedNow).toBeGreaterThan(30);
  });

  describe('the current week\'s own ratio', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    const lastWeekStart = windowStart - 7 * DAY_MS;
    // Last week burned 1 %/$ (d × 20 % against d × $20).
    const lastWeek = [1, 2, 3, 4].map(d => snap(lastWeekStart + d * DAY_MS, d * 20, new Date(windowStart).toISOString()));

    it('uses this week\'s fit with 3 readings of 5 % or more', () => {
      // This week burns 0.5 %/$; the last reading is 2.5 days old, $40 spent since.
      const thisWeek = [1, 2, 3].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET));
      const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [...lastWeek, ...thisWeek], timeZone: 'UTC' });
      const current = summary.current!;
      expect(summary.calibration!.k).toBeGreaterThan(0.6);
      expect(current.weekCalibration?.k).toBeCloseTo(0.5);
      expect(current.weekCalibration?.n).toBe(3);
      expect(current.estimatedNow).toBeCloseTo(50);
      // 5⅔ days into the week, the forecast follows its own pace: 50 % over 5⅔ days, for the 1⅓ days left.
      expect(current.forecast?.median).toBeCloseTo(50 + 50 / (17 / 3) * 4 / 3);
      // 50 points left over 1⅓ days.
      expect(current.pacing.roomPerDay).toBeCloseTo(37.5);
    });

    it('fits the whole week and keeps its pace across a fall of the % that is not a restart', () => {
      // 0.5 %/$ all week; an hour after the third reading the % falls by a third (a credit) and goes on at the same ratio.
      const thisWeek = [snap(windowStart + DAY_MS, 10, RESET), snap(windowStart + 2 * DAY_MS, 20, RESET), snap(windowStart + 3 * DAY_MS, 30, RESET), snap(windowStart + 3 * DAY_MS + HOUR_MS, 20, RESET), snap(windowStart + 4 * DAY_MS, 30, RESET)];
      const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [...lastWeek, ...thisWeek], timeZone: 'UTC' });
      const current = summary.current!;
      expect(current.parts).toBeUndefined();
      expect(current.weekCalibration?.k).toBeCloseTo(0.5);
      expect(current.weekCalibration?.n).toBe(5);
      // 30 % at the last reading, $20 since.
      expect(current.estimatedNow).toBeCloseTo(40);
      // The pace counts the 10 points given back: 50 % of usage over 5⅔ days, kept for the 1⅓ days left.
      expect(current.forecast?.median).toBeCloseTo(40 + 50 / (17 / 3) * 4 / 3);
    });

    it('does not carry last week\'s credit into a week without a reading', () => {
      // An hour after its last reading, last week's % falls from 80 to 50 with no message in between: the fit is unchanged.
      const credit = snap(lastWeekStart + 4 * DAY_MS + HOUR_MS, 50, new Date(windowStart).toISOString());
      const run = (snapshots: Snapshot[]) => buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots, timeZone: 'UTC' }).current!;
      const credited = run([...lastWeek, credit]);
      expect(credited.withoutReading).toBe(true);
      expect(credited.forecast).toEqual(run(lastWeek).forecast);
    });

    it('keeps the pooled ratio with fewer readings of 5 % or more', () => {
      const thisWeek = [snap(windowStart + DAY_MS / 2, 4, RESET), ...[2, 3].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET))];
      const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [...lastWeek, ...thisWeek], timeZone: 'UTC' });
      const k = summary.calibration!.k;
      expect(summary.current?.weekCalibration).toBeUndefined();
      expect(summary.current?.estimatedNow).toBeCloseTo(30 + k * 40);
    });

    it('uses the own ratio and pace of the week from the restart', () => {
      // Last week ran whole on Max at 1 %/$; this week starts on Pro and goes back to Max a day in.
      const planHistory: PlanPeriod[] = [
        { from: '2026-09-01T00:00:00.000Z', plan: 'max5', source: 'manual' },
        { from: new Date(windowStart).toISOString(), plan: 'pro', source: 'manual' },
        { from: new Date(windowStart + DAY_MS).toISOString(), plan: 'max5', source: 'manual' },
      ];
      // The % restarts at the change: 5 points a day from then on, against $20 a day counted from the restart.
      const thisWeek = [2, 3, 4].map(d => snap(windowStart + d * DAY_MS, (d - 1) * 5, RESET));
      const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory, records, snapshots: [...lastWeek, ...thisWeek], timeZone: 'UTC' });
      const current = summary.current!;
      expect(current.weekCalibration?.k).toBeCloseTo(0.25);
      expect(current.weekCalibration?.n).toBe(3);
      // 15 % at the last reading, $20 since at 0.25 %/$.
      expect(current.estimatedNow).toBeCloseTo(20);
      // 20 % over the 4⅔ days since the restart, kept for the 1⅓ days left.
      expect(current.forecast?.median).toBeCloseTo(20 + 20 / (14 / 3) * 4 / 3);
      expect(current.parts).toHaveLength(2);
      expect(current.parts![0]).toMatchObject({ estimated: true, plan: 'pro' });
      expect(current.parts![1]).toMatchObject({ estimated: true, plan: 'max5', start: new Date(windowStart + DAY_MS).toISOString() });
      expect(current.parts![1]!.percent).toBeCloseTo(20);
      expect(current.pacing.restart).toMatchObject({ at: windowStart + DAY_MS, plan: 'max5', previousPlan: 'pro' });
    });

    it('has no parts in a week that never restarted', () => {
      const thisWeek = [1, 2, 3].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET));
      const current = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [...lastWeek, ...thisWeek], timeZone: 'UTC' }).current!;
      expect(current.parts).toBeUndefined();
      expect(current.pacing.restart).toBeUndefined();
    });
  });

  describe('model caps', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    const caps = [{ allowance: 50, model: 'Fable', percent: 11.4 }];
    const other = [{ allowance: 50, model: 'Fable', percent: 5 }];
    const current = (snapshots: Snapshot[], planHistory: PlanPeriod[] = []) =>
      buildSummary({ endpointEnabled: true, now: NOW, planHistory, records, snapshots, timeZone: 'UTC' }).current!;
    const earlier = snap(windowStart + DAY_MS, 10, RESET);

    it('holds the caps of the latest endpoint reading with its time', () => {
      const read = snap(NOW - HOUR_MS, 20, RESET, { modelCaps: caps });
      expect(current([earlier, read]).modelCaps).toEqual({ caps, readAt: read.ts });
    });

    it('is absent when no reading has caps, as with readings stored before them', () => {
      expect(current([earlier, snap(NOW - HOUR_MS, 20, RESET)]).modelCaps).toBeUndefined();
    });

    it('is not hidden by a newer manual reading', () => {
      const read = snap(NOW - 2 * HOUR_MS, 20, RESET, { modelCaps: caps });
      const manual = snap(NOW - HOUR_MS, 21, RESET, { source: 'manual' });
      expect(current([earlier, read, manual]).modelCaps).toEqual({ caps, readAt: read.ts });
    });

    it('is absent when the newest endpoint reading has none, though an older one had', () => {
      const withCaps = snap(NOW - 2 * HOUR_MS, 20, RESET, { modelCaps: caps });
      expect(current([earlier, withCaps, snap(NOW - HOUR_MS, 21, RESET)]).modelCaps).toBeUndefined();
    });

    it('takes the newest of several readings with caps', () => {
      const read = snap(NOW - HOUR_MS, 21, RESET, { modelCaps: other });
      expect(current([earlier, snap(NOW - 2 * HOUR_MS, 20, RESET, { modelCaps: caps }), read]).modelCaps).toEqual({ caps: other, readAt: read.ts });
    });

    it('is absent from a reading under an earlier plan, after a restart', () => {
      // Pro until 3 hours ago, Max 5x since: the capped reading is of the part before the restart.
      const planHistory: PlanPeriod[] = [
        { from: '2026-09-01T00:00:00.000Z', plan: 'pro', source: 'manual' },
        { from: new Date(NOW - 3 * HOUR_MS).toISOString(), plan: 'max5', source: 'manual' },
      ];
      const before = snap(NOW - 4 * HOUR_MS, 40, RESET, { modelCaps: caps });
      const after = snap(NOW - HOUR_MS, 3, RESET, { source: 'manual' });
      const summary = current([earlier, before, after], planHistory);
      expect(summary.parts).toHaveLength(2);
      expect(summary.modelCaps).toBeUndefined();
      // A capped reading of the running part shows.
      const capped = snap(NOW - HOUR_MS, 3, RESET, { modelCaps: other });
      expect(current([earlier, before, capped], planHistory).modelCaps).toEqual({ caps: other, readAt: capped.ts });
    });

    it('is absent from a stale reading', () => {
      const stale = snap(NOW - 7 * HOUR_MS, 20, RESET, { modelCaps: caps });
      expect(current([earlier, stale]).modelCaps).toBeUndefined();
      const fresh = snap(NOW - 5 * HOUR_MS, 20, RESET, { modelCaps: caps });
      expect(current([earlier, fresh]).modelCaps).toEqual({ caps, readAt: fresh.ts });
      // Exactly 6 h is still fresh, like the warning icon.
      const edge = snap(NOW - 6 * HOUR_MS, 20, RESET, { modelCaps: caps });
      expect(current([earlier, edge]).modelCaps).toEqual({ caps, readAt: edge.ts });
    });

    it('is absent in a new week, whatever the week before held', () => {
      const lastReset = '2026-10-14T20:00:00.000Z';
      const lastStart = Date.parse(lastReset) - 7 * DAY_MS;
      // Enough readings of the week before for a calibration, so the new week shows without a reading of its own.
      const lastWeek = [1, 2, 3, 4].map(d => snap(lastStart + d * DAY_MS, d * 10, lastReset, d === 4 ? { modelCaps: caps } : {}));
      expect(current(lastWeek).withoutReading).toBe(true);
      expect(current(lastWeek).modelCaps).toBeUndefined();
      // The new week's first reading has none yet, while the week before still lists them.
      expect(current([...lastWeek, snap(NOW - HOUR_MS, 2, RESET)]).modelCaps).toBeUndefined();
    });
  });

  describe('right after a plan change', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    const history: PlanPeriod[] = [
      { from: '2026-09-01T00:00:00.000Z', plan: 'pro', source: 'manual' },
      { from: new Date(NOW - 2 * HOUR_MS).toISOString(), plan: 'max5', source: 'manual' },
    ];
    // Pro readings at 0.5 %/$, each with a 5-hour window (11:00 to 16:00) holding the day's $20, all before the change.
    const proReadings = [1, 2, 3, 4].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET, {
      fiveHour: 20,
      fiveHourResetsAt: new Date(windowStart + d * DAY_MS - 4 * HOUR_MS).toISOString(),
    }));
    const run = (snapshots: Snapshot[]) => buildSummary({ endpointEnabled: true, now: NOW, planHistory: history, records, snapshots, timeZone: 'UTC' });

    it('borrows the fits of the previous plan, converted at the advertised multipliers', () => {
      const summary = run(proReadings);
      expect(summary.calibration).toMatchObject({ borrowedFrom: 'pro' });
      expect(summary.calibration!.k).toBeCloseTo(0.5 / 5, 1);
      expect(summary.fiveHourCalibration?.borrowedFrom).toBe('pro');
      expect(summary.current?.forecast?.method).toBe('calibrated');
    });

    it('uses the own fit of the plan once it has 3 readings of 5% or more', () => {
      const own = [90, 60, 30].map((minutes, i) => snap(NOW - minutes * 60_000, 41 + i, RESET));
      const summary = run([...proReadings, ...own]);
      expect(summary.calibration?.borrowedFrom).toBeUndefined();
      expect(summary.calibration!.n).toBe(3);
    });

    it('has no fit when no plan has one', () => {
      const summary = run([proReadings[0]!]);
      expect(summary.calibration).toBeUndefined();
      expect(summary.fiveHourCalibration).toBeUndefined();
    });
  });

  describe('the weekly pace pool', () => {
    // $20 a day until 6 days ago, then $60 a day; this week burns 0.1 %/$.
    const recent = Array.from({ length: 5 }, (_, i) => [0, 1, 2].map(m => rec(NOW - (i + 1) * DAY_MS + m * 60_000))).flat();
    const pooled = [...records.slice(5), ...recent];
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    const snapshots = [1, 2, 3].map(d => snap(windowStart + d * DAY_MS, d * 6, RESET));
    // The flat pace: these days have the active time of a schedule profile, which would replace it.
    const summaryWith = (planHistory: PlanPeriod[]) => buildSummary({ endpointEnabled: true, flatForecast: true, now: NOW, planHistory, records: pooled, snapshots, timeZone: 'UTC' });
    // A change to Max at `from` (from Ultra: a downgrade keeps the week whole); none without it.
    const summaryFrom = (from?: string) => summaryWith(from ? [{ from: '2026-01-01T00:00:00.000Z', plan: 'max20', source: 'manual' }, { from, plan: 'max5', source: 'manual' }] : []);

    it('starts at the latest plan change', () => {
      const current = summaryFrom(new Date(NOW - 5 * DAY_MS).toISOString()).current!;
      expect(current.estimatedNow).toBeCloseTo(30);
      // The week's own pace sets the centre (30 % over 5⅔ days); the $60 days alone have no spread.
      expect(current.forecast).toMatchObject({ method: 'calibrated' });
      expect(current.forecast?.median).toBeCloseTo(30 + 30 / (17 / 3) * 4 / 3);
      expect(current.forecast?.low).toBeCloseTo(current.forecast!.median);
      expect(current.forecast?.high).toBeCloseTo(current.forecast!.median);
    });

    it('keeps the last 28 days when the latest change is under 3 days old', () => {
      const short = summaryFrom(new Date(NOW - 1.5 * DAY_MS).toISOString()).current!;
      // The $20 and $60 days mixed spread the band; the $60 days alone have none (above).
      expect(short.forecast!.high - short.forecast!.low).toBeGreaterThan(0.1);
    });

    it('is no change when a period keeps the plan, as the collector\'s first detected one does', () => {
      const detected = summaryWith([{ from: new Date(NOW - 5 * DAY_MS).toISOString(), plan: 'pro', source: 'detected' }]).current!;
      expect(detected.forecast).toEqual(summaryFrom().current!.forecast);
    });
  });

  it('follows the current week\'s own pace late in the week', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    // This week runs at $100 a day against $20 before; it burns 0.1 %/$.
    const heavy = [1, 2, 3, 4, 5].flatMap(d => [1, 2, 3, 4].map(m => rec(NOW - d * DAY_MS + m * 60_000)));
    const snapshots = [1, 2, 3].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET));
    const current = buildSummary({ endpointEnabled: true, flatForecast: true, now: NOW, planHistory: [], records: [...records, ...heavy], snapshots, timeZone: 'UTC' }).current!;
    expect(current.weekCalibration?.k).toBeCloseTo(0.1);
    // 30 % at the last reading, $200 since: 50 % over 5⅔ days, kept for the 1⅓ days left.
    expect(current.estimatedNow).toBeCloseTo(50);
    expect(current.forecast?.median).toBeCloseTo(50 + 50 / (17 / 3) * 4 / 3);
    expect(current.forecast!.low).toBeLessThanOrEqual(current.forecast!.median);
    expect(current.forecast!.median).toBeLessThanOrEqual(current.forecast!.high);
    // To a day before the reset, as the backtest asks: ⅓ of a day left.
    const early = buildSummary({ endpointEnabled: true, flatForecast: true, now: NOW, planHistory: [], records: [...records, ...heavy], snapshots, timeZone: 'UTC', weekForecastLeadMs: DAY_MS }).current!;
    expect(early.forecast?.median).toBeCloseTo(50 + 50 / (17 / 3) / 3);
  });

  it('projects the week over the active hours of past weeks once 3 weeks of history exist', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    // Each day of the last 3 weeks has 15 minutes of active use, enough for a pace of its own: a schedule profile.
    const active = Array.from({ length: 20 }, (_, i) => Array.from({ length: 16 }, (_, m) => rec(NOW - (i + 1) * DAY_MS + (m + 1) * 60_000))).flat();
    const snapshots = [1, 2, 3].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET));
    const run = (extra: Partial<SummaryInput>, history = records) => buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [...history, ...active], snapshots, timeZone: 'UTC', ...extra }).current!;
    expect(run({}).forecast?.method).toBe('scheduled');
    expect(run({ flatForecast: true }).forecast?.method).toBe('calibrated');
    // Without the oldest day, under 3 weeks of history: the flat pace.
    expect(run({}, records.slice(0, -1)).forecast?.method).toBe('calibrated');
  });

  it('counts the active hours of the weeks under the current plan only', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    const active = Array.from({ length: 20 }, (_, i) => Array.from({ length: 16 }, (_, m) => rec(NOW - (i + 1) * DAY_MS + (m + 1) * 60_000))).flat();
    const snapshots = [1, 2, 3].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET));
    const run = (planHistory: PlanPeriod[]) => buildSummary({ endpointEnabled: true, now: NOW, planHistory, records: [...records, ...active], snapshots, timeZone: 'UTC' }).current!;
    const since = (daysAgo: number, plan: PlanPeriod['plan']): PlanPeriod[] => [
      { from: '2026-01-01T00:00:00.000Z', plan: 'pro', source: 'manual' },
      { from: new Date(NOW - daysAgo * DAY_MS).toISOString(), plan, source: 'manual' },
    ];
    // An upgrade 2 weeks ago: the weeks before it ran under a smaller limit, and 2 weeks are too few for a profile.
    expect(run(since(14, 'max5')).forecast?.method).toBe('calibrated');
    // A period that keeps the plan changes nothing, nor does a change older than the history.
    expect(run(since(14, 'pro')).forecast?.method).toBe('scheduled');
    expect(run(since(60, 'max5')).forecast?.method).toBe('scheduled');
  });

  it('gives the pace so far up to an old reading, without a calibration', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [snap(windowStart + 3 * DAY_MS, 30, RESET)], timeZone: 'UTC' });
    expect(summary.calibration).toBeUndefined();
    const current = summary.current!;
    expect(current.estimatedNow).toBeUndefined();
    // 30 % over the 3 days to the reading, not over the 5⅔ days to now.
    expect(current.pacing.usedPerDay).toBeCloseTo(30 / 3);
  });

  it('projects from the usage since a reading too recent to show as an estimate', () => {
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    // As above, $100 a day at 0.1 %/$, and a reading 10 minutes ago: 50 % for $500.
    const heavy = [1, 2, 3, 4, 5].flatMap(d => [1, 2, 3, 4].map(m => rec(NOW - d * DAY_MS + m * 60_000)));
    const snapshots = [...[1, 2, 3].map(d => snap(windowStart + d * DAY_MS, d * 10, RESET)), snap(NOW - 10 * 60_000, 50, RESET)];
    const run = (extra: UsageRecord[]) => buildSummary({ endpointEnabled: true, flatForecast: true, now: NOW, planHistory: [], records: [...records, ...heavy, ...extra], snapshots, timeZone: 'UTC' }).current!;
    const quiet = run([]);
    // $20 since the reading: 2 % the card does not show yet, but the projections start from.
    const busy = run([rec(NOW - 5 * 60_000)]);
    expect(busy).toMatchObject({ estimatedNow: undefined, weekly: 50 });
    // The week's own pace carries the 2 % on over the 1⅓ days left, as it does the 50 % over 5⅔ days.
    expect(busy.forecast!.median - quiet.forecast!.median).toBeCloseTo(2 * (1 + (4 / 3) / (17 / 3)));
    expect(quiet.pacing.roomPerDay! - busy.pacing.roomPerDay!).toBeCloseTo(2 / (4 / 3));
    expect(busy.activeLeftMs!).toBeLessThan(quiet.activeLeftMs!);
  });

  describe('5-hour forecast from the tails of past sessions', () => {
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    // Today's session opened at 10:00 and resets at 15:00; $20 per record.
    const today = [at('10:00'), at('11:00'), at('11:55')].map(ts => rec(ts));
    const fiveHourResetsAt = '2026-10-20T15:00:00.000Z';
    // 10 % for $20, 20 % for $40: k = 0.5 %/$.
    const snapshots = [['10:30', 10], ['11:30', 20], ['11:50', 20]].map(([time, fiveHour]) =>
      snap(at(time as string), 30, RESET, { fiveHour: fiveHour as number, fiveHourResetsAt }));
    // Each past day's session runs from noon (the daily record) to 17:00 and spends $20 more at 15:00.
    const afternoons = records.map((_, i) => rec(NOW - (i + 1) * DAY_MS + 3 * HOUR_MS));
    const forecastOf = (extra: UsageRecord[], planHistory: PlanPeriod[] = []) =>
      buildSummary({ endpointEnabled: true, now: NOW, planHistory, records: [...records, ...afternoons, ...extra, ...today], snapshots, timeZone: 'UTC' }).fiveHourSession?.forecast;

    it('adds what past sessions spent over the rest of the window, from the same elapsed time', () => {
      const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [...records, ...afternoons, ...today], snapshots, timeZone: 'UTC' });
      expect(summary.fiveHourCalibration?.k).toBeCloseTo(0.5);
      // The 11:55 record ($20) adds 10 points since the last reading.
      expect(summary.fiveHourSession?.estimatedNow).toBeCloseTo(30);
      // 2 hours in: past sessions spent $20 from then on (the 15:00 record), × 0.5 %/$ = 10 points over the 3 hours left.
      // The session's own pace, 30 % in 2 hours, weighs 2/5: (2/5 × 15 + 3/5 × 10/3) points an hour × 3 = 24 points.
      expect(summary.fiveHourSession?.forecast).toMatchObject({ method: 'calibrated' });
      expect(summary.fiveHourSession?.forecast?.median).toBeCloseTo(30 + 24);
    });

    it('counts the own pace from a restart inside the window', () => {
      const upgrade: PlanPeriod[] = [{ from: '2026-01-01T00:00:00.000Z', plan: 'pro', source: 'manual' }, { from: '2026-10-20T11:00:00.000Z', plan: 'max5', source: 'manual' }];
      // The 5-hour % read 40 at 10:30, then 0 at 11:30 after the upgrade at 11:00, and 10 at 11:50, with the same reset time.
      const restarted = [['10:30', 40], ['11:30', 0], ['11:50', 10]].map(([time, fiveHour]) =>
        snap(at(time as string), 30, RESET, { fiveHour: fiveHour as number, fiveHourResetsAt }));
      const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: upgrade, records: [...records, ...afternoons, ...today], snapshots: restarted, timeZone: 'UTC' });
      // Without a calibration the forecast is the trend: 10 points in the 50 minutes since the upgrade, over the 3h10 left.
      // Counted from the window start it would be 10 points in 1h50, ending near 27.
      expect(summary.fiveHourSession?.forecast).toMatchObject({ method: 'trend' });
      expect(summary.fiveHourSession?.forecast?.median).toBeCloseTo(10 + 10 / (50 / 60) * (190 / 60));
    });

    it('takes the sessions under the current plan, once there are 3', () => {
      // The last 4 days' sessions also spend $60 late in the window.
      const heavy = [1, 2, 3, 4].flatMap(d => [1, 2, 3].map(m => rec(NOW - d * DAY_MS + 3 * HOUR_MS + m * 10 * 60_000)));
      const upgradeAt = (ms: number): PlanPeriod[] => [{ from: '2026-01-01T00:00:00.000Z', plan: 'pro', source: 'manual' }, { from: new Date(ms).toISOString(), plan: 'max5', source: 'manual' }];
      // Upgraded 4½ days ago: four sessions spent $80 after 2 hours, × 0.5 %/$ = 40 points over 3 hours,
      // blended with the own pace as above: (2/5 × 15 + 3/5 × 40/3) × 3 = 42 points.
      expect(forecastOf(heavy, upgradeAt(NOW - 4.5 * DAY_MS))?.median).toBeCloseTo(30 + 42);
      // Two sessions since a change are too few: the last 28 days stand, mostly $20.
      expect(forecastOf(heavy, upgradeAt(NOW - 2.5 * DAY_MS))?.median).toBeCloseTo(30 + 24);
    });
  });

  it('gives the active use left at the usual active pace', () => {
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    // $60 over 20 active minutes: $180 per active hour.
    const today = [at('10:00'), at('10:10'), at('10:20')].map(ts => rec(ts));
    const fiveHourResetsAt = '2026-10-20T15:00:00.000Z';
    // Both windows: 10 % per $20 record.
    const snapshots = [['10:05', 10], ['10:15', 20], ['10:25', 30]].map(([time, percent]) =>
      snap(at(time as string), percent as number, RESET, { fiveHour: percent as number, fiveHourResetsAt }));
    // An old record, outside the 4-week pace, so the weekly window counts as fully imported.
    const old = rec(NOW - 40 * DAY_MS);
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [old, ...today], snapshots, timeZone: 'UTC' });

    const k = summary.fiveHourCalibration?.k;
    expect(k).toBeDefined();
    expect(summary.fiveHourSession?.activeLeftMs).toBeCloseTo((100 - 30) / k! / 180 * HOUR_MS);
    const weeklyK = summary.calibration?.k;
    expect(weeklyK).toBeDefined();
    expect(summary.current?.activeLeftMs).toBeCloseTo((100 - 30) / weeklyK! / 180 * HOUR_MS);
  });

  it('stops the active use left at the reset when the window resets first', () => {
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    const today = [at('10:00'), at('10:10'), at('10:20')].map(ts => rec(ts));
    // The same 47 minutes of active use left, in a window that resets in 30.
    const fiveHourResetsAt = '2026-10-20T12:30:00.000Z';
    const snapshots = [['10:05', 10], ['10:15', 20], ['10:25', 30]].map(([time, percent]) =>
      snap(at(time as string), percent as number, RESET, { fiveHour: percent as number, fiveHourResetsAt }));
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [rec(NOW - 40 * DAY_MS), ...today], snapshots, timeZone: 'UTC' });
    expect(summary.fiveHourSession?.activeLeftMs).toBe(30 * 60_000);
    expect(summary.fiveHourSession?.activeLeftByFamily).toEqual([{ family: 'opus', lasts: true, lowConfidence: true, ms: 30 * 60_000 }]);
  });

  it('measures the active time so far in the current window, leaving pauses out', () => {
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    // 10 + 10 active minutes, a 2-hour pause, then 5 more; the old message falls outside the window.
    const records = [rec(NOW - 40 * DAY_MS), rec(at('04:00')), rec(at('04:10')), rec(at('04:20')), rec(at('06:20')), rec(at('06:25'))];
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [snap(at('06:30'), 30, RESET)], timeZone: 'UTC' });
    expect(summary.current!.activeMs).toBe(25 * 60_000);
  });

  it('measures the active time of a window without a reading from its start', () => {
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    // Calibrated on last week's readings; nothing read since the reset. The daily records are a day apart: idle.
    const windowStart = Date.parse(RESET) - 7 * DAY_MS;
    const lastWeek = windowStart - 7 * DAY_MS;
    const snapshots = [1, 2, 3, 4].map(d => snap(lastWeek + d * DAY_MS, d * 10, new Date(windowStart).toISOString()));
    const today = [rec(at('11:00')), rec(at('11:10')), rec(at('11:25'))];
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [...records, ...today], snapshots, timeZone: 'UTC' });
    expect(summary.current?.withoutReading).toBe(true);
    expect(summary.current!.activeMs).toBe(25 * 60_000);
  });

  it('gives the active use left per model family', () => {
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    const today = [rec(at('10:00')), rec(at('10:10'), 'claude-sonnet-4-6'), rec(at('10:20'), 'claude-sonnet-4-6')];
    const fiveHourResetsAt = '2026-10-20T15:00:00.000Z';
    const snapshots = [['10:05', 10], ['10:15', 20], ['10:25', 30]].map(([time, percent]) =>
      snap(at(time as string), percent as number, RESET, { fiveHour: percent as number, fiveHourResetsAt }));
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [rec(NOW - 40 * DAY_MS), ...today], snapshots, timeZone: 'UTC' });

    const weekly = summary.current!.activeLeftByFamily!;
    expect(weekly.map(f => f.family)).toEqual(['opus', 'sonnet']);
    // Little active time in either family: both are estimates, and Opus is the pricier one.
    expect(weekly.every(f => f.lowConfidence)).toBe(true);
    expect(weekly[0]!.ms).toBeLessThan(weekly[1]!.ms);
    expect(summary.fiveHourSession!.activeLeftByFamily!.map(f => f.family)).toEqual(['opus', 'sonnet']);
  });

  it('stops a model\'s weekly time left at its own cap, in the week only', () => {
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    const today = [rec(at('10:00')), rec(at('10:10'), 'claude-fable-5-2'), rec(at('10:20'), 'claude-fable-5-2')];
    const fiveHourResetsAt = '2026-10-20T15:00:00.000Z';
    const modelCaps = [{ allowance: 50, model: 'Fable', percent: 100 }];
    const snapshots = [['10:05', 10], ['10:15', 20], ['10:25', 30]].map(([time, percent]) =>
      snap(at(time as string), percent as number, RESET, { fiveHour: percent as number, fiveHourResetsAt, modelCaps }));
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [rec(NOW - 40 * DAY_MS), ...today], snapshots, timeZone: 'UTC' });

    const fable = (left?: FamilyActiveLeft[]) => left?.find(f => f.family === 'fable');
    expect(fable(summary.current!.activeLeftByFamily)).toMatchObject({ cap: true, ms: 0 });
    expect(summary.current!.activeLeftByFamily!.find(f => f.family === 'opus')).not.toHaveProperty('cap');
    expect(fable(summary.fiveHourSession!.activeLeftByFamily)).not.toHaveProperty('cap');
  });

  it('counts the use of a model since its cap was read toward that cap', () => {
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    const today = [rec(at('10:00')), rec(at('10:10'), 'claude-fable-5-2'), rec(at('10:20'), 'claude-fable-5-2')];
    const modelCaps = [{ allowance: 50, model: 'Fable', percent: 60 }];
    const snapshots = [['10:05', 10], ['10:15', 20], ['10:25', 30]].map(([time, percent]) => snap(at(time as string), percent as number, RESET, { modelCaps }));
    const fableLeft = (after: UsageRecord[]) => buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [rec(NOW - 40 * DAY_MS), ...today, ...after], snapshots, timeZone: 'UTC' })
      .current!
      .activeLeftByFamily!
      .find(f => f.family === 'fable')!;

    // The same cap reading leaves less Fable time once Fable is used after it, beyond what the weekly room loses.
    const used = fableLeft([rec(at('10:40'), 'claude-fable-5-2')]);
    const opusAfter = fableLeft([rec(at('10:40'))]);
    expect(used.cap).toBe(true);
    expect(used.ms).toBeLessThan(opusAfter.ms);
  });

  it('gives the hours of one model that equal an hour of another, from the last 4 weeks', () => {
    // Four days with an hour of Sonnet ($105/h) and an hour of Opus ($140/h).
    const day = (ago: number) => [0, 10, 20, 30, 40, 50, 60].flatMap(m => [
      rec(NOW - ago * DAY_MS - 5 * HOUR_MS + m * 60_000, 'claude-sonnet-4-6'),
      rec(NOW - ago * DAY_MS - 2 * HOUR_MS + m * 60_000),
    ]);
    const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [1, 2, 3, 4].flatMap(day), snapshots: [], timeZone: 'UTC' });
    expect(summary.modelRatios).toHaveLength(1);
    expect(summary.modelRatios[0]).toMatchObject({ from: 'opus', to: 'sonnet' });
    expect(summary.modelRatios[0]!.hours).toBeCloseTo(140 / 105);
  });

  it('lists the 5-hour windows, estimated peaks from the 5-hour calibration', () => {
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    const fiveHourResetsAt = '2026-10-20T15:00:00.000Z';
    // 10 % for $20, 20 % for $40: k = 0.5 %/$.
    const snapshots = [['10:30', 10], ['11:30', 20], ['11:50', 20]].map(([time, fiveHour]) =>
      snap(at(time as string), 30, RESET, { fiveHour: fiveHour as number, fiveHourResetsAt }));
    const input = { endpointEnabled: true, now: NOW, planHistory: [], records: [...records, rec(at('10:00')), rec(at('11:00'))], snapshots, timeZone: 'UTC' };

    const summary = buildSummary(input);
    expect(summary.limitThreshold).toBe(95);
    expect(summary.weekLimitThreshold).toBe(98);
    const { windows } = buildRanged(input, lastSevenDays).sessions;
    expect(windows[0]).toMatchObject({ inProgress: true, peak: 20, source: 'reading', start: '2026-10-20T10:00:00.000Z' });
    // Yesterday's $20 at k = 0.5 %/$.
    expect(windows[1]).toMatchObject({ peak: 10, peakEstimated: true, source: 'estimated' });
    expect(sessionStats(buildRanged({ ...input, limitThreshold: 20 }, lastSevenDays).sessions.windows).capped).toBe(1);
  });

  it('places the rate-limit hits of the transcripts in their 5-hour windows and weeks', () => {
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    const fiveHourResetsAt = '2026-10-20T15:00:00.000Z';
    const snapshots = [snap(at('11:30'), 30, RESET, { fiveHour: 20, fiveHourResetsAt })];
    const hit = (key: string, time: string, extra: Partial<ApiEvent> = {}): ApiEvent => ({ key, kind: 'limit', limitType: 'five_hour', ts: new Date(at(time)).toISOString(), ...extra });
    const events = [
      hit('a', '12:00', { resetsAt: fiveHourResetsAt }),
      // The same banner in a parallel session, 5 minutes later: one hit.
      hit('b', '12:05'),
      hit('c', '12:10', { limitType: 'seven_day' }),
      { key: 'o', kind: 'overload', ts: new Date(at('12:20')).toISOString() },
    ] satisfies ApiEvent[];
    const input = { endpointEnabled: true, events, now: NOW, planHistory: [], records: [...records, rec(at('10:00'))], snapshots, timeZone: 'UTC' };
    const summary = buildSummary(input);
    const { windows } = buildRanged(input, lastSevenDays).sessions;

    expect(windows[0]!.limitHits).toEqual([new Date(at('12:00')).toISOString()]);
    expect(sessionStats(windows).blocked).toBe(1);
    expect(summary.weekHistory.weeks[0]).toMatchObject({ blockedSessions: 1, limitHits: [new Date(at('12:10')).toISOString()] });
  });

  it('keeps a manual 5-hour reading for 5 hours', () => {
    const manual = (age: number) => buildSummary({
      endpointEnabled: false,
      now: NOW,
      planHistory: [],
      records: [],
      snapshots: [{ fiveHour: 35, source: 'manual', ts: new Date(NOW - age).toISOString(), weekly: 44, weeklyResetsAt: RESET }],
      timeZone: 'UTC',
    }).fiveHourSession;
    // Without a reset time the window's position is unknown: no 5-hour forecast.
    expect(manual(3_600_000)?.percent).toBe(35);
    expect(manual(3_600_000)?.forecast).toBeUndefined();
    expect(manual(6 * 3_600_000)).toBeUndefined();
  });

  describe('on Ultra', () => {
    const ultra: PlanPeriod[] = [{ from: '2026-01-01T00:00:00.000Z', plan: 'max20', source: 'manual' }];
    const at = (time: string) => Date.parse(`2026-10-20T${time}:00Z`);
    const fiveHourResetsAt = '2026-10-20T15:00:00.000Z';
    const today = [at('10:00'), at('11:00'), at('11:55')].map(ts => rec(ts));
    const withWindow = [['10:30', 10], ['11:30', 20], ['11:50', 20]].map(([time, fiveHour]) =>
      snap(at(time as string), 30, RESET, { fiveHour: fiveHour as number, fiveHourResetsAt }));
    const input = (snapshots: Snapshot[]) => ({ endpointEnabled: true, now: NOW, planHistory: ultra, records: [...records, ...today], snapshots, timeZone: 'UTC' });
    const run = (snapshots: Snapshot[]) => buildSummary(input(snapshots));
    const windowsOf = (snapshots: Snapshot[]) => buildRanged(input(snapshots), lastSevenDays).sessions.windows;

    it('has no 5-hour session when the readings show no 5-hour window', () => {
      const summary = run([snap(at('11:50'), 30, RESET)]);
      expect(summary.noFiveHourLimit).toBe(true);
      expect(summary.fiveHourSession).toBeUndefined();
      // The estimated windows from transcripts carry no % either: there is no limit to read them on.
      const windows = windowsOf([snap(at('11:50'), 30, RESET)]);
      expect(windows.length).toBeGreaterThan(0);
      expect(windows.every(w => w.peak === undefined)).toBe(true);
    });

    it('does not claim the absence of a limit before any reading', () => {
      expect(run([]).noFiveHourLimit).toBe(false);
    });

    it('treats a reading with a 5-hour window as the limit, calibrated on its own readings', () => {
      const summary = run(withWindow);
      expect(summary.noFiveHourLimit).toBe(false);
      expect(summary.fiveHourCalibration?.k).toBeCloseTo(0.5);
      expect(summary.fiveHourSession?.estimatedNow).toBeCloseTo(30);
    });

    it('stops expecting a 5-hour limit once a week passes without a 5-hour reading', () => {
      const old = withWindow.map(s => ({ ...s, ts: new Date(Date.parse(s.ts) - 8 * DAY_MS).toISOString() }));
      const readings = [...old, snap(at('11:50'), 30, RESET)];
      const summary = run(readings);
      expect(summary.noFiveHourLimit).toBe(true);
      // The old readings no longer calibrate a limit that is gone.
      expect(summary.fiveHourCalibration).toBeUndefined();
      expect(windowsOf(readings).filter(w => w.source === 'estimated').every(w => w.peak === undefined)).toBe(true);
    });

    it('is never set on the other plans', () => {
      const summary = buildSummary({ endpointEnabled: true, now: NOW, planHistory: [], records, snapshots: [snap(at('11:50'), 30, RESET)], timeZone: 'UTC' });
      expect(summary.noFiveHourLimit).toBe(false);
    });
  });

  it('keeps a valid 5-hour reading when the new week has no calibration yet', () => {
    // The weekly window reset 2 hours ago; the last reading came just before, and a message since makes the week non-zero.
    const resetAt = NOW - 2 * 3_600_000;
    const summary = buildSummary({
      endpointEnabled: true,
      now: NOW,
      planHistory: [],
      records: [rec(NOW - 3_600_000)],
      snapshots: [snap(NOW - 2.5 * 3_600_000, 50, new Date(resetAt).toISOString(), { fiveHour: 30, fiveHourResetsAt: new Date(NOW + 2 * 3_600_000).toISOString() })],
      timeZone: 'UTC',
    });
    expect(summary.current).toBeUndefined();
    expect(summary.fiveHourSession).toMatchObject({ percent: 30 });
  });

  it('breaks usage down for the weekly window of a range', () => {
    const older = rec(NOW - 30 * DAY_MS);
    const input = {
      endpointEnabled: true,
      now: NOW,
      planHistory: [],
      records: [...records.map(r => ({ ...r, sessionId: 's1' })), older],
      snapshots: [snap(NOW, 10, RESET)],
      timeZone: 'UTC',
      titles: { s1: { title: 'Daily work' } },
    };
    // The week starts 14 Oct 20:00: records of 15–19 Oct.
    const week = buildRanged(input, { from: Date.parse('2026-10-14T20:00:00Z'), to: Date.parse(RESET) }, undefined, { view: 'conversations' });
    expect(week.breakdown.total).toEqual({ conversations: 1, cost: 100, messages: 5 });
    expect(week.usage.conversationList![0]!.name).toBe('Daily work');
  });

  it('starts the week on local Monday before any reading', () => {
    const sunday = rec(Date.parse('2026-10-18T23:00:00Z'));
    const prepare = (timeZone: string) => prepareSummary({ endpointEnabled: true, now: NOW, planHistory: [], records: [sunday], snapshots: [], timeZone });
    // Sunday 23:00 UTC is Monday 01:00 in Paris: the week there starts before the record.
    expect(prepare('Europe/Paris').weekStartOf(NOW)).toBe(Date.parse('2026-10-18T22:00:00Z'));
    expect(prepare('UTC').weekStartOf(NOW)).toBe(Date.parse('2026-10-19T00:00:00Z'));
  });

  it('counts no lever and no tip for a rewrite after a compaction', () => {
    // Two hours apart, this week: a smaller prompt written again, lost to a pause unless the context was compacted.
    const write = (time: string, cacheWrite5m: number) => ({ ...rec(Date.parse(`2026-10-19T${time}Z`)), cacheWrite5m, output: 0, sessionId: 's' });
    const input = { endpointEnabled: true, now: NOW, planHistory: [], records: [write('09:00:00', 600_000), write('11:00:00', 500_000)], snapshots: [], timeZone: 'UTC' };
    expect(buildSummary(input).usage).toMatchObject({ lever: { kind: 'pauses' }, tips: 1 });

    const compaction: ApiEvent = { key: 'c', kind: 'compaction', sessionId: 's', ts: '2026-10-19T10:00:00Z' };
    const compacted = buildSummary({ ...input, events: [compaction] }).usage;
    expect(compacted).not.toHaveProperty('lever');
    expect(compacted.tips).toBe(0);
  });

  it('works without any data', () => {
    const input = { endpointEnabled: true, now: NOW, planHistory: [], records: [], snapshots: [], timeZone: 'UTC' };
    const summary = buildSummary(input);
    expect(summary.current).toBeUndefined();
    expect(prepareSummary(input).weeks).toEqual([]);
    const ranged = buildRanged(input, { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-21T00:00:00Z') }, undefined, { view: 'activity' });
    expect(ranged.usage).toEqual({ branchOptions: [], days: [], hours: [], modelOptions: [], projectOptions: [] });
    expect(ranged.activity).toEqual({ upgrades: [] });
    const tokens = buildRanged(input, { from: Date.parse('2026-09-01T00:00:00Z'), to: Date.parse('2026-10-21T00:00:00Z') }, undefined, { view: 'tokens' }).usage;
    expect(tokens).toMatchObject({ chartByDay: [], chartByWeek: [] });
    expect(Object.values(tokens).flat()).toEqual([]);
  });
});
