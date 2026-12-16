import { describe, expect, it } from 'vitest';

import type { BacktestSample, DemandSample, PlanWeekSample, RatioSample } from './backtest.ts';
import type { SummaryInput } from './summary.ts';
import type { PlanPeriod, Snapshot, UsageRecord } from './types.ts';

import { backtestRange, blendRatio, dataSpan, fiveHourFinals, formatDemandReport, formatRatioReport, formatReport, runBacktest, runDemandBacktest, runRatioBacktest, sameInstants, scoreRatios, scoreSamples, weeklyTargets } from './backtest.ts';
import { DAY_MS, FIVE_HOURS_MS, HOUR_MS, WEEK_MS } from './calibration.ts';
import { TIGHT_FROM } from './forecast.ts';
import { createRecordIndex } from './recordIndex.ts';

const T0 = Date.parse('2026-09-01T00:00:00Z');

function snap(ts: number, weekly: number, weeklyResetsAt: number, extra: Partial<Snapshot> = {}): Snapshot {
  return { source: 'endpoint', ts: new Date(ts).toISOString(), weekly, weeklyResetsAt: new Date(weeklyResetsAt).toISOString(), ...extra };
}

function rec(ts: number): UsageRecord {
  return { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: 0, key: String(ts), model: 'claude-opus-5-5', output: 1000, project: 'p', ts: new Date(ts).toISOString() };
}

function sample(over: Partial<BacktestSample>): BacktestSample {
  return { at: 0, final: 50, high: 60, kind: 'weekly', low: 40, median: 50, method: 'calibrated', remainingShare: 0.8, resetsAt: 0, ...over };
}

describe('weeklyTargets', () => {
  const reset = T0 + WEEK_MS;

  it('takes the last reading a day before the reset, not the final one', () => {
    const targets = weeklyTargets([
      snap(T0 + DAY_MS, 20, reset),
      snap(reset - DAY_MS - HOUR_MS, 60, reset),
      snap(reset - HOUR_MS, 100, reset),
    ], reset + WEEK_MS);
    expect(targets.get(reset)).toBe(60);
  });

  it('drops a window whose last reading is far before that instant', () => {
    expect(weeklyTargets([snap(reset - 3 * DAY_MS, 30, reset)], reset + 1).has(reset)).toBe(false);
  });

  it('keeps a reading at that instant and drops one just over 12 h before it', () => {
    const cut = reset - DAY_MS;
    expect(weeklyTargets([snap(cut, 45, reset)], reset + 1).get(reset)).toBe(45);
    expect(weeklyTargets([snap(cut - 12 * HOUR_MS - 1, 45, reset)], reset + 1).has(reset)).toBe(false);
  });

  it('takes the restarted part when a restart follows a 100 % reading', () => {
    expect(weeklyTargets([snap(reset - 4 * DAY_MS, 100, reset), snap(reset - 3 * DAY_MS, 2, reset), snap(reset - DAY_MS - HOUR_MS, 30, reset)], reset + 1).get(reset)).toBe(30);
  });

  it('keeps a week that reached 100 % days before its reset, with no reading near it', () => {
    expect(weeklyTargets([snap(reset - 3 * DAY_MS, 100, reset)], reset + 1).get(reset)).toBe(100);
  });

  it('ignores windows that have not reset yet', () => {
    expect(weeklyTargets([snap(reset - 2 * DAY_MS, 70, reset)], reset - 1).size).toBe(0);
  });
});

describe('fiveHourFinals', () => {
  const reset = T0 + FIVE_HOURS_MS;
  const five = (ts: number, fiveHour: number) => snap(ts, 10, T0 + WEEK_MS, { fiveHour, fiveHourResetsAt: new Date(reset).toISOString() });

  it('takes the highest reading of a window that was followed to its end', () => {
    expect(fiveHourFinals([five(T0 + HOUR_MS, 30), five(reset - 10 * 60_000, 65)], [], reset + 1).get(reset)).toBe(65);
  });

  it('accepts an early last reading when no message came after it', () => {
    expect(fiveHourFinals([five(T0 + HOUR_MS, 30)], [rec(T0 + HOUR_MS - 1000)], reset + 1).get(reset)).toBe(30);
  });

  it('drops a window with messages after its last reading and far from reset', () => {
    expect(fiveHourFinals([five(T0 + HOUR_MS, 30)], [rec(T0 + 3 * HOUR_MS)], reset + 1).has(reset)).toBe(false);
  });

  it('ignores windows that have not reset yet', () => {
    expect(fiveHourFinals([five(reset - 1000, 30)], [], reset - 1).size).toBe(0);
  });
});

describe('scoreSamples', () => {
  const samples = [
    // Exact median, final inside the range, a limit hit predicted and real.
    sample({ final: 100, high: 130, low: 90, median: 120, resetsAt: 1 }),
    // Off by 20 points, final outside the range, no hit predicted or real.
    sample({ final: 30, high: 45, low: 40, median: 50, resetsAt: 2 }),
    // A hit predicted but not real (final 60, median clamped to 100).
    sample({ final: 60, high: 200, low: 100, median: 150, resetsAt: 3 }),
    // A hit that was missed.
    sample({ final: 99, high: 70, low: 50, median: 60, resetsAt: 4 }),
  ];
  const [score] = scoreSamples(samples, { fiveHour: 95, weekly: 98 }).filter(s => s.kind === 'weekly' && s.lead === 'all');

  it('clamps projections at 100 before measuring the error', () => {
    // Errors: |100-100|=0, 20, |100-60|=40, 39 → median of [0, 20, 39, 40] = 29.5.
    expect(score!.medianAbsError).toBe(29.5);
  });

  it('counts the finals inside the range', () => {
    expect(score!.coverage).toBe(0.25);
  });

  it('says which side of the range the other finals fell on', () => {
    // 30 under a low of 40 and 60 under a low clamped to 100; 99 over a high of 70.
    expect(score!.below).toBe(0.5);
    expect(score!.above).toBe(0.25);
  });

  it('gives the mean signed error, positive when the forecast runs high', () => {
    // 0, +20, +40 (the median clamped to 100) and −39.
    expect(score!.bias).toBe(5.25);
  });

  it('scores the "Likely to hit" warning', () => {
    expect(score!.likely).toEqual({ falseNegatives: 1, falsePositives: 1, precision: 0.5, recall: 0.5, truePositives: 1 });
  });

  it('warns "Likely" from a median of 100 and "Tight or worse" from TIGHT_FROM, not from the limit threshold', () => {
    const [only] = scoreSamples([
      // Reaches the threshold (95) but not 100: no "Likely" verdict, only "Tight".
      sample({ final: 99, median: 97 }),
      sample({ final: 99, median: TIGHT_FROM }),
      sample({ final: 99, median: TIGHT_FROM - 1 }),
      // A window ending under the threshold, warned tight: a false alarm of that warning only.
      sample({ final: 80, median: 90 }),
    ], { fiveHour: 95, weekly: 95 });
    expect(only!.likely).toMatchObject({ falseNegatives: 3, falsePositives: 0, truePositives: 0 });
    expect(only!.tight).toMatchObject({ falseNegatives: 1, falsePositives: 1, truePositives: 2 });
  });

  it('counts samples and distinct windows', () => {
    expect(score!.samples).toBe(4);
    expect(score!.windows).toBe(4);
  });

  it('splits by method, kind and how far from reset the call was made', () => {
    const scores = scoreSamples([
      sample({ method: 'calibrated', remainingShare: 0.9 }),
      sample({ method: 'trend', remainingShare: 0.2 }),
      sample({ kind: 'fiveHour', method: 'calibrated', remainingShare: 0.2 }),
    ], { fiveHour: 95, weekly: 98 });
    const keys = scores.map(s => `${s.kind}/${s.method}/${s.lead}`);
    expect(keys).toContain('weekly/calibrated/early');
    expect(keys).toContain('weekly/trend/late');
    expect(keys).toContain('fiveHour/calibrated/all');
    expect(keys).not.toContain('weekly/calibrated/late');
  });

  it('scores each day of the week and each hour of the 5-hour window apart, when asked', () => {
    const list = [
      // 1.4 days into the week, then 5.9; 4 hours into the 5-hour window.
      sample({ remainingShare: 0.8 }),
      sample({ remainingShare: 1.1 / 7 }),
      sample({ kind: 'fiveHour', remainingShare: 0.2 }),
    ];
    const leads = (steps: boolean) => scoreSamples(list, { fiveHour: 95, weekly: 98 }, steps).map(s => `${s.kind}/${s.lead}`);
    expect(leads(true)).toEqual(expect.arrayContaining(['weekly/day 2', 'weekly/day 6', 'fiveHour/hour 5', 'weekly/all', 'weekly/early']));
    expect(leads(false).some(lead => /day|hour/.test(lead))).toBe(false);
  });

  it('puts a call made exactly on a boundary in the step that starts there', () => {
    // An hour into the 5-hour window and a day into the week: 1 − 0.8 and 1 − 6/7 fall just under the boundary.
    const scores = scoreSamples([sample({ kind: 'fiveHour', remainingShare: 0.8 }), sample({ remainingShare: 6 / 7 })], { fiveHour: 95, weekly: 98 }, true);
    expect(scores.map(s => `${s.kind}/${s.lead}`)).toEqual(expect.arrayContaining(['fiveHour/hour 2', 'weekly/day 2']));
  });

  it('gives no precision without warnings and no recall without hits', () => {
    const [only] = scoreSamples([sample({ final: 10, median: 20 })], { fiveHour: 95, weekly: 98 });
    expect(only!.likely.precision).toBeUndefined();
    expect(only!.likely.recall).toBeUndefined();
    expect(only!.tight.precision).toBeUndefined();
  });
});

describe('runBacktest', () => {
  const NOW = T0 + 4 * WEEK_MS;
  // Weekly windows reset every Thursday-ish: T0 + n weeks. 40 % a day before the reset of the one closing at T0 + 3 weeks.
  const reset3 = T0 + 3 * WEEK_MS;
  const snapshots = [
    snap(reset3 - DAY_MS - HOUR_MS, 40, reset3),
    snap(NOW - HOUR_MS, 10, T0 + 5 * WEEK_MS),
  ];
  const records = [rec(T0 + DAY_MS), rec(T0 + 20 * DAY_MS), rec(NOW - 2 * HOUR_MS)];

  function run(extra: Partial<Parameters<typeof runBacktest>[0]> = {}) {
    const seen: { at: number; lastRecord: number; lastSnapshot: number; weekForecastLeadMs?: number }[] = [];
    const report = runBacktest({
      limitThreshold: 95,
      now: NOW,
      planHistory: [],
      records,
      snapshots,
      stepMs: 12 * HOUR_MS,
      timeZone: 'UTC',
      weekLimitThreshold: 98,
      weeks: 2,
      summarize: (input: SummaryInput) => {
        seen.push({
          at: input.now,
          lastRecord: Math.max(...input.records.map(r => Date.parse(r.ts))),
          lastSnapshot: Math.max(...input.snapshots.map(s => Date.parse(s.ts))),
          weekForecastLeadMs: input.weekForecastLeadMs,
        });
        return {
          current: {
            forecast: { high: 60, low: 20, median: 40, method: 'calibrated' },
            resetsAt: new Date(reset3).toISOString(),
            weekly: 5,
          },
        } as never;
      },
      ...extra,
    });
    return { report, seen };
  }

  it('gives each replay only the data before its instant', () => {
    const { seen } = run();
    expect(seen.length).toBeGreaterThan(0);
    for (const call of seen) {
      expect(call.lastRecord).toBeLessThanOrEqual(call.at);
      expect(call.lastSnapshot).toBeLessThanOrEqual(call.at);
    }
  });

  it('replays from `weeks` back to now at the step', () => {
    const { seen } = run();
    expect(seen[0]!.at).toBe(NOW - 2 * WEEK_MS);
    expect(seen.at(-1)!.at).toBeLessThan(NOW);
    expect(seen[1]!.at - seen[0]!.at).toBe(12 * HOUR_MS);
  });

  it('aligns the instants to the step, so two runs a few minutes apart replay the same ones', () => {
    const first = run({ now: NOW + 7 * 60_000 }).seen.map(call => call.at);
    const second = run({ now: NOW + 41 * 60_000 }).seen.map(call => call.at);
    expect(first).toEqual(second);
    expect(first.every(at => at % (12 * HOUR_MS) === 0)).toBe(true);
  });

  it('asks for the week projected to a day before its reset, the instant it is scored at', () => {
    const { seen } = run();
    expect(seen.every(call => call.weekForecastLeadMs === DAY_MS)).toBe(true);
  });

  it('scores each day and hour apart with `steps`', () => {
    expect(run().report.scores.some(s => s.lead.startsWith('day'))).toBe(false);
    expect(run({ steps: true }).report.scores.some(s => s.lead.startsWith('day'))).toBe(true);
  });

  it('scores forecasts against the final of their window', () => {
    const { report } = run();
    const weekly = report.scores.find(s => s.kind === 'weekly' && s.lead === 'all')!;
    expect(weekly.medianAbsError).toBe(0);
    expect(weekly.coverage).toBe(1);
  });

  it('counts windows left out for lack of a final value', () => {
    const { report } = run({ snapshots: [snap(NOW - HOUR_MS, 10, T0 + 5 * WEEK_MS)] });
    expect(report.scores.filter(s => s.kind === 'weekly')).toHaveLength(0);
    expect(report.leftOut.weekly).toBe(1);
  });

  it('leaves out neither a window still running nor its forecasts', () => {
    // The only window resets after `now`: it has no final value yet, which is not a missing reading.
    const { report } = run({ snapshots: [snap(NOW - HOUR_MS, 10, NOW + WEEK_MS)], summarize: () => ({
      current: { forecast: { high: 60, low: 20, median: 40, method: 'calibrated' }, resetsAt: new Date(NOW + WEEK_MS).toISOString(), weekly: 5 },
    }) as never });
    expect(report.scores).toHaveLength(0);
    expect(report.leftOut.weekly).toBe(0);
  });

  it('matches a window whose reset time differs by a minute of rounding', () => {
    const { report } = run({ summarize: () => ({
      current: { forecast: { high: 60, low: 20, median: 40, method: 'calibrated' }, resetsAt: new Date(reset3 + 60_000).toISOString(), weekly: 5 },
    }) as never });
    expect(report.scores.find(s => s.kind === 'weekly' && s.lead === 'all')!.medianAbsError).toBe(0);
  });

  it('does not score a weekly forecast made before a later restart of its window', () => {
    const weeklySamples = (report: ReturnType<typeof run>['report']) => report.scores.find(s => s.kind === 'weekly' && s.lead === 'all')!.samples;
    // Every 12 h from 7 days to a day before the reset, that instant excluded.
    expect(weeklySamples(run().report)).toBe(12);
    // The % drops from 60 to 5 two days before the reset: only the forecasts made from then on predict the part that ended.
    const restarted = [snap(reset3 - 3 * DAY_MS, 60, reset3), snap(reset3 - 2 * DAY_MS, 5, reset3), ...snapshots];
    const { report } = run({ snapshots: restarted });
    expect(weeklySamples(report)).toBe(2);
    expect(report.leftOut.weekly).toBe(0);
    // A credit (60 to 35) two days before the reset leaves out the same forecasts: they could not see the points it gave back.
    const credited = [snap(reset3 - 3 * DAY_MS, 60, reset3), snap(reset3 - 2 * DAY_MS, 35, reset3), ...snapshots];
    expect(weeklySamples(run({ snapshots: credited }).report)).toBe(2);
  });

  it('scores forecasts made after a restart that came after the target instant', () => {
    const weeklySamples = (report: ReturnType<typeof run>['report']) => report.scores.find(s => s.kind === 'weekly' && s.lead === 'all')!.samples;
    // The % drops from 40 to 3 twelve hours before the reset: the target, a day before it, is the part before the drop.
    const { report } = run({ snapshots: [...snapshots, snap(reset3 - 12 * HOUR_MS, 3, reset3)] });
    expect(weeklySamples(report)).toBe(12);
  });

  it('does not score a forecast made once the week is at 100 %, but scores the week', () => {
    // The week reaches 100 % three days before its reset and has no reading near it.
    const capped = [snap(reset3 - 3 * DAY_MS, 100, reset3), snapshots[1]!];
    const { report } = run({ snapshots: capped, summarize: (input: SummaryInput) => ({
      current: {
        forecast: { high: 100, low: 90, median: 100, method: 'calibrated' },
        resetsAt: new Date(reset3).toISOString(),
        weekly: input.now >= reset3 - 3 * DAY_MS ? 100 : 50,
      },
    }) as never });
    const weekly = report.scores.find(s => s.kind === 'weekly' && s.lead === 'all')!;
    // Every 12 h from 7 days to 3 days before the reset, that instant excluded.
    expect(weekly.samples).toBe(8);
    expect(weekly.coverage).toBe(1);
    expect(report.leftOut.weekly).toBe(0);
  });

  it('orders readings by time when timestamps differ in format', () => {
    const mixed = [
      { ...snap(NOW - 3 * HOUR_MS, 10, T0 + 5 * WEEK_MS), ts: new Date(NOW - 3 * HOUR_MS + 500).toISOString() },
      { ...snap(NOW - 3 * HOUR_MS, 11, T0 + 5 * WEEK_MS), ts: new Date(NOW - 3 * HOUR_MS).toISOString().replace('.000Z', 'Z') },
    ];
    const { seen } = run({ snapshots: mixed });
    for (const call of seen)
      expect(call.lastSnapshot).toBeLessThanOrEqual(call.at);
  });

  it('does not mutate its input', () => {
    const before = JSON.stringify({ records, snapshots });
    run();
    expect(JSON.stringify({ records, snapshots })).toBe(before);
  });
});

describe('sameInstants', () => {
  it('keeps the baseline samples made at the instants and for the windows the method was used', () => {
    const shown = [sample({ at: 1, method: 'scheduled', resetsAt: 10 }), sample({ at: 2, resetsAt: 10 }), sample({ at: 3, kind: 'fiveHour', method: 'scheduled', resetsAt: 10 })];
    const baseline = [sample({ at: 1, resetsAt: 10 }), sample({ at: 2, resetsAt: 10 }), sample({ at: 3, resetsAt: 10 }), sample({ at: 1, resetsAt: 20 })];
    expect(sameInstants(shown, baseline, 'scheduled')).toEqual([baseline[0]]);
  });
});

describe('formatReport', () => {
  it('prints one line per score with the figures and the windows left out', () => {
    const scores = scoreSamples([sample({ final: 100, median: 100 })], { fiveHour: 95, weekly: 98 });
    const text = formatReport({ leftOut: { fiveHour: 2, weekly: 3 }, scores });
    expect(text).toContain('weekly');
    expect(text).toContain('calibrated');
    expect(text).toContain('3 weekly');
    expect(text).toContain('2 5-hour');
    expect(text).toContain('likely: precision 100%, recall 100%');
    expect(text).toContain('tight or worse: precision 100%');
    expect(text).toContain('bias +0.0 pts');
    // The sample's range stops at 60.
    expect(text).toContain('final in range 0% (below 0%, above 100%)');
  });

  it('prints the days after the leads every report has', () => {
    const scores = scoreSamples([sample({ remainingShare: 0.8 }), sample({ remainingShare: 0.2 })], { fiveHour: 95, weekly: 98 }, true);
    const leads = formatReport({ leftOut: { fiveHour: 0, weekly: 0 }, scores }).split('\n').slice(0, 5).map(line => line.split(/\s{2,}/)[2]);
    expect(leads).toEqual(['all', 'early', 'late', 'day 2', 'day 6']);
  });

  it('says so when there is nothing to score', () => {
    expect(formatReport({ leftOut: { fiveHour: 0, weekly: 0 }, scores: [] })).toContain('No forecast');
  });
});

describe('blendRatio', () => {
  it('starts at the pooled ratio and leans on the own one as the week % grows', () => {
    expect(blendRatio(0.4, 0.6, 0, 25)).toBe(0.4);
    expect(blendRatio(0.4, 0.6, 25, 25)).toBeCloseTo(0.5);
    expect(blendRatio(0.4, 0.6, 975, 25)).toBeCloseTo(0.595);
  });
});

describe('runRatioBacktest', () => {
  // Two weeks of steady use; the second burns the limit faster per dollar than the first. The messages start with
  // the first window, since the fit leaves out windows older than the first message.
  const reset1 = T0 + WEEK_MS;
  const reset2 = T0 + 2 * WEEK_MS;
  const records = Array.from({ length: 2 * 7 * 24 }, (_, hour) => rec(T0 + hour * HOUR_MS));
  const { costBetween } = createRecordIndex(records);
  const weekCost = costBetween(T0, reset1);
  const kFirst = 40 / weekCost;
  const kSecond = 80 / weekCost;
  const readings = (start: number, reset: number, k: number) => Array.from({ length: 7 * 4 - 1 }, (_, i) => {
    const ts = start + (i + 1) * 6 * HOUR_MS;
    return snap(ts, Math.min(100, k * costBetween(start, ts)), reset);
  });
  const run = (snapshots: Snapshot[]) => runRatioBacktest({
    now: reset2,
    planHistory: [{ from: new Date(T0 - DAY_MS).toISOString(), plan: 'max5', source: 'manual' }],
    records,
    snapshots,
    stepMs: 6 * HOUR_MS,
    timeZone: 'UTC',
    weeks: 2,
  });
  const samples = run([...readings(T0, reset1, kFirst), ...readings(reset1, reset2, kSecond)]);
  const ofWeek = (reset: number, name: RatioSample['name']) => samples.filter(s => s.resetsAt === reset && s.name === name);

  it('finds the own ratio exact and the pooled one low after a faster week', () => {
    expect(ofWeek(reset2, 'own').length).toBeGreaterThan(0);
    for (const s of ofWeek(reset2, 'own'))
      expect(s.error).toBeCloseTo(0, 6);
    for (const s of ofWeek(reset2, 'pooled'))
      expect(s.error).toBeLessThan(0);
  });

  it('puts every blend between the pooled and the own ratio', () => {
    const pooled = ofWeek(reset2, 'pooled');
    for (const name of ['blend 10', 'blend 25', 'blend 50'] as const) {
      for (const [i, s] of ofWeek(reset2, name).entries()) {
        expect(s.error).toBeGreaterThan(pooled[i]!.error);
        expect(s.error).toBeLessThan(1e-9);
      }
    }
  });

  it('scores each horizon on a later reading of the same week, past half the horizon', () => {
    // The last readings of the first week have the second week's within a day: scored against them, the own ratio would miss.
    const first = ofWeek(reset1, 'own');
    expect(first.some(s => s.horizonMs === DAY_MS && s.at === reset1 - 6 * HOUR_MS)).toBe(false);
    for (const s of first)
      expect(s.error).toBeCloseTo(0, 6);
    expect(new Set(ofWeek(reset2, 'own').map(s => s.horizonMs))).toEqual(new Set([6 * HOUR_MS, DAY_MS]));
  });

  it('keeps the own ratio across a credit, and scores no rise across it', () => {
    // Four days into the second week (about 46 %), its % falls by 15 points and goes on at the same ratio.
    // Two readings on each side of the drop, with no message between them, read the whole credit.
    const cut = reset1 + 4 * DAY_MS + HOUR_MS / 2;
    const at = (ts: number, credit: number) => snap(ts, kSecond * costBetween(reset1, ts) - credit, reset2);
    const second = [...readings(reset1, reset2, kSecond).map(s => Date.parse(s.ts) > cut ? { ...s, weekly: s.weekly - 15 } : s), at(cut - HOUR_MS / 4, 0), at(cut + HOUR_MS / 4, 15)]
      .sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts));
    const own = run([...readings(T0, reset1, kFirst), ...second]).filter(s => s.resetsAt === reset2 && s.name === 'own');
    expect(own.some(s => s.at > cut)).toBe(true);
    for (const s of own)
      expect(s.error).toBeCloseTo(0, 6);
  });

  it('leaves out the readings at the cap, before which the week still counts', () => {
    const capped = run(readings(T0, reset1, 160 / weekCost)).filter(s => s.name === 'own');
    expect(capped.length).toBeGreaterThan(0);
    expect(capped.every(s => s.from < 100)).toBe(true);
    for (const s of capped)
      expect(s.error).toBeCloseTo(0, 6);
  });

  it('fits each ratio on the readings before its instant only', () => {
    const cut = reset1 + 3 * DAY_MS;
    const changed = run([...readings(T0, reset1, kFirst), ...readings(reset1, reset2, kSecond).map(s => Date.parse(s.ts) > cut ? { ...s, weekly: s.weekly + 5 } : s)]);
    const before = (list: RatioSample[]) => list.filter(s => s.at + s.horizonMs <= cut);
    expect(before(samples).length).toBeGreaterThan(0);
    expect(before(changed)).toEqual(before(samples));
  });
});

describe('scoreRatios', () => {
  const ratio = (over: Partial<RatioSample>): RatioSample => ({ name: 'own', at: 0, error: 0, from: 10, horizonMs: DAY_MS, resetsAt: 0, ...over });

  it('scores each ratio per horizon and band, and over every band', () => {
    const scores = scoreRatios([ratio({ error: 1 }), ratio({ error: -3, from: 60 }), ratio({ name: 'pooled', error: 2 })]);
    const all = scores.find(s => s.name === 'own' && s.band === 'all')!;
    expect(all.samples).toBe(2);
    expect(all.bias).toBe(-1);
    expect(all.medianAbsError).toBe(2);
    expect(scores.find(s => s.name === 'own' && s.band === '>=50%')!.bias).toBe(-3);
    expect(scores.find(s => s.name === 'pooled' && s.band === '<20%')!.samples).toBe(1);
  });
});

describe('formatRatioReport', () => {
  it('prints one line per score with its horizon, band and errors', () => {
    const text = formatRatioReport(scoreRatios([{ name: 'pooled', at: 0, error: 0.5, from: 30, horizonMs: 6 * HOUR_MS, resetsAt: 0 }]));
    expect(text).toContain('next 6 h');
    expect(text).toContain('20-50%');
    expect(text).toContain('median error 0.50 pts');
    expect(text).toContain('bias +0.50 pts');
  });

  it('says so when there is nothing to score', () => {
    expect(formatRatioReport([])).toContain('No ratio');
  });
});

describe('runDemandBacktest', () => {
  const NOW = T0 + 5 * WEEK_MS + DAY_MS;
  const maxFrom = [{ from: new Date(T0 - WEEK_MS).toISOString(), plan: 'max5' as const, source: 'manual' as const }];

  /** Readings every 6 hours of the week resetting at `reset`, at `pace` %/hour, then a final one pushed to `pushTo` in its last day. */
  function week(reset: number, pace: number, pushTo?: number): Snapshot[] {
    const start = reset - WEEK_MS;
    const at = (ms: number) => Math.min(100, pace * (ms - start) / HOUR_MS);
    const readings: Snapshot[] = [];
    for (let ms = start + 6 * HOUR_MS; ms <= reset - DAY_MS; ms += 6 * HOUR_MS)
      readings.push(snap(ms, at(ms), reset));
    readings.push(snap(reset - HOUR_MS, pushTo ?? at(reset - HOUR_MS), reset));
    return readings;
  }

  function run(snapshots: Snapshot[], planHistory: PlanPeriod[] = maxFrom) {
    return runDemandBacktest({ limitThreshold: 95, now: NOW, planHistory, records: [], snapshots, timeZone: 'UTC', weekLimitThreshold: 98 });
  }

  const steady = [1, 2, 3, 4].flatMap(n => week(T0 + n * WEEK_MS, 0.5, 100));

  it('cuts each Max week at Pro\'s pressure point and fills the rest at the typical pace, to a day before the reset', () => {
    // 18 % after 36 h at 0.5 %/h; a day before the reset, 144 h in: 72 %.
    const report = run(steady);
    expect(report.samples).toHaveLength(4);
    for (const s of report.samples) {
      expect(s.cutPercent).toBe(18);
      expect(s.real).toBe(72);
      expect(s.typicalEstimate).toBeCloseTo(72);
      expect(s.ownEstimate).toBeCloseTo(72);
    }
    expect(report.typicalPace).toBeCloseTo(0.5);
  });

  it('pools the pace over the weeks, while the own pace follows the week', () => {
    const report = run([...week(T0 + WEEK_MS, 0.25), ...week(T0 + 2 * WEEK_MS, 0.75), ...week(T0 + 3 * WEEK_MS, 0.5), ...week(T0 + 4 * WEEK_MS, 0.5)]);
    const slow = report.samples.find(s => s.start === new Date(T0).toISOString())!;
    expect(slow.real).toBe(36);
    expect(slow.ownEstimate).toBeCloseTo(36);
    // 72 % at the cuts over 168 observed hours, for the 72 hours from the slow week's cut to its target.
    expect(slow.typicalEstimate).toBeCloseTo(18 + 72 * 72 / 168);
    expect(report.typicalPace).toBeCloseTo(72 / 168);
  });

  it('counts a week Pro would not have cut before the target, one at the limit and one without a target, without scoring them', () => {
    const reset4 = T0 + 4 * WEEK_MS;
    const noTarget = week(reset4, 0.5).filter(s => Date.parse(s.ts) <= reset4 - 2 * DAY_MS || Date.parse(s.ts) >= reset4 - HOUR_MS);
    const report = run([...week(T0 + WEEK_MS, 0.5), ...week(T0 + 2 * WEEK_MS, 0.5), ...week(T0 + 3 * WEEK_MS, 1.2), ...noTarget, ...week(T0 + 5 * WEEK_MS, 0.1)]);
    expect(report.notCut).toBe(1);
    expect(report.atLimit).toBe(1);
    expect(report.noTarget).toBe(1);
    expect(report.samples).toHaveLength(2);
  });

  it('leaves out a week whose plan changed without a restart: its readings are on two plans', () => {
    const report = run(steady, [{ from: new Date(T0 - WEEK_MS).toISOString(), plan: 'pro', source: 'manual' }, { from: new Date(T0 + WEEK_MS + 3 * DAY_MS).toISOString(), plan: 'max5', source: 'manual' }]);
    expect(report.samples.map(s => s.start)).toEqual([new Date(T0 + 2 * WEEK_MS).toISOString(), new Date(T0 + 3 * WEEK_MS).toISOString()]);
  });

  it('leaves out the weeks on Pro', () => {
    const report = run(steady, [{ from: new Date(T0 - WEEK_MS).toISOString(), plan: 'pro', source: 'manual' }, { from: new Date(T0 + 2 * WEEK_MS).toISOString(), plan: 'max5', source: 'manual' }]);
    expect(report.samples.map(s => s.start)).toEqual([new Date(T0 + 2 * WEEK_MS).toISOString(), new Date(T0 + 3 * WEEK_MS).toISOString()]);
  });

  it('sets every week on one plan beside its real % a day before the reset, both on the current plan', () => {
    const report = run(steady, [{ from: new Date(T0 - WEEK_MS).toISOString(), plan: 'pro', source: 'manual' }, { from: new Date(T0 + 2 * WEEK_MS).toISOString(), plan: 'max5', source: 'manual' }]);
    expect(report.byPlan.map(w => w.plan)).toEqual(['pro', 'pro', 'max5', 'max5']);
    const [pro, , max] = report.byPlan;
    // 72 % of Pro a day before the reset is 14.4 % of Max 5x.
    expect(pro!.real).toBeCloseTo(14.4);
    expect(max!.real).toBe(72);
    // The push to 100 % an hour before the reset is each week's cutoff (20 % of Max 5x on Pro): one hour is filled, at
    // the pace pooled over the cutoffs, 240 % in 4 × 167 observed hours.
    const pace = 240 / (4 * 167);
    expect(pro!.hiddenHours).toBeCloseTo(1);
    expect(pro!.demand).toBeCloseTo(20 + pace);
    expect(max!.demand).toBeCloseTo(100 + pace);
  });

  it('leaves a week whose plan changed without a restart out of the plans side by side', () => {
    const report = run(steady, [{ from: new Date(T0 - WEEK_MS).toISOString(), plan: 'pro', source: 'manual' }, { from: new Date(T0 + WEEK_MS + 3 * DAY_MS).toISOString(), plan: 'max5', source: 'manual' }]);
    expect(report.byPlan.map(w => w.start)).toEqual([0, 2, 3].map(n => new Date(T0 + n * WEEK_MS).toISOString()));
  });
});

describe('formatDemandReport', () => {
  const sample: DemandSample = { cutAt: '2026-09-02T12:00:00.000Z', cutPercent: 18, ownEstimate: 60, plan: 'max5', real: 50, start: '2026-09-01T00:00:00.000Z', typicalEstimate: 45 };

  it('prints each week and the errors of both paces', () => {
    const text = formatDemandReport({ atLimit: 1, byPlan: [], noTarget: 0, notCut: 2, plan: 'max5', samples: [sample], typicalPace: 0.5 });
    expect(text).toContain('real 50.0%  typical 45.0% (-10%)  own 60.0% (+20%)');
    expect(text).toContain('typical   median error 5.0 pts, 10% of the real %; mean bias -10%');
    expect(text).toContain('Typical pace: 12.0% of max5 a day.');
    expect(text).toContain('Not cut by Pro: 2');
  });

  it('says so when there is nothing to check', () => {
    const text = formatDemandReport({ atLimit: 0, byPlan: [], noTarget: 0, notCut: 0, plan: 'pro', samples: [] });
    expect(text).toContain('No Max week');
    expect(text).toContain('No week ran on one plan');
  });

  it('prints the plans side by side, with how far the current plan went beyond another\'s demand', () => {
    const byPlan: PlanWeekSample[] = [
      { cost: 250, demand: 30, hiddenHours: 25, plan: 'pro', real: 18, start: '2026-09-01T00:00:00.000Z' },
      { cost: 230, demand: 50, hiddenHours: 55, plan: 'pro', real: 20, start: '2026-09-08T00:00:00.000Z' },
      { cost: 1000, demand: 99, hiddenHours: 20, plan: 'max5', real: 80, start: '2026-09-15T00:00:00.000Z' },
    ];
    const text = formatDemandReport({ atLimit: 0, byPlan, noTarget: 0, notCut: 0, plan: 'max5', samples: [sample] });
    expect(text).toContain('Demand by plan, in % of max5:');
    expect(text).toContain('plan fit 30.0% (25 h filled)');
    expect(text).toContain('pro    2 weeks: median plan fit 40.0%; real a day before the reset 19.0% (2 weeks, 1 at the limit); cost $240');
    expect(text).toContain('The max5 weeks used 2.0x the plan fit\'s demand of the pro weeks, a day before the reset.');
  });

  it('prints a dash for a week without a reading a day before the reset, and no ratio without one on the current plan', () => {
    const byPlan: PlanWeekSample[] = [
      { cost: 250, demand: 30, hiddenHours: 25, plan: 'pro', real: 18, start: '2026-09-01T00:00:00.000Z' },
      { cost: 1000, demand: 99, hiddenHours: 20, plan: 'max5', start: '2026-09-15T00:00:00.000Z' },
    ];
    const text = formatDemandReport({ atLimit: 0, byPlan, noTarget: 0, notCut: 0, plan: 'max5', samples: [sample] });
    expect(text).toContain('real a day before the reset -');
    expect(text).toContain('max5   1 weeks: median plan fit 99.0%; real a day before the reset - (0 weeks, 0 at the limit)');
    expect(text).not.toContain('The max5 weeks used');
  });
});

describe('dataSpan', () => {
  it('runs from the first message or reading to the last', () => {
    const resets = T0 + WEEK_MS;
    expect(dataSpan([rec(T0 + DAY_MS), rec(T0 + 3 * DAY_MS)], [snap(T0 + HOUR_MS, 1, resets), snap(T0 + 2 * DAY_MS, 5, resets)])).toEqual({ end: T0 + 3 * DAY_MS, start: T0 + HOUR_MS });
  });

  it('reads a year of messages', () => {
    const records = Array.from({ length: 300_000 }, (_, index) => rec(T0 + index * 100_000));
    expect(dataSpan(records, [])).toEqual({ end: T0 + 299_999 * 100_000, start: T0 });
  });

  it('has no span without data', () => {
    expect(dataSpan([], [])).toBeUndefined();
  });
});

describe('backtestRange', () => {
  const span = { end: T0 + 10 * WEEK_MS, start: T0 };
  const clock = T0 + 30 * WEEK_MS;

  it('ends today over the default weeks without arguments', () => {
    expect(backtestRange({}, span, clock)).toEqual({ now: clock });
  });

  it('runs from the first datum to the last with "all" and "end"', () => {
    const { now, weeks } = backtestRange({ now: 'end', weeks: 'all' }, span, clock);
    expect(now).toBe(span.end);
    expect(now - weeks! * WEEK_MS).toBeLessThanOrEqual(span.start);
    expect(now - weeks! * WEEK_MS).toBeGreaterThan(span.start - HOUR_MS);
  });

  it('takes an ISO end and a number of weeks', () => {
    expect(backtestRange({ now: '2026-09-15T00:00:00Z', weeks: '2' }, span, clock)).toEqual({ now: Date.parse('2026-09-15T00:00:00Z'), weeks: 2 });
  });

  it('refuses an end or a length it cannot read', () => {
    expect(() => backtestRange({ now: 'yesterday' }, span, clock)).toThrow('--now takes');
    expect(() => backtestRange({ weeks: 'many' }, span, clock)).toThrow('--weeks takes');
  });

  it('scores a whole history from its first instant, and no window after its end', () => {
    const start = T0;
    const end = T0 + 3 * WEEK_MS;
    const ats: number[] = [];
    const report = runBacktest({
      limitThreshold: 95,
      planHistory: [],
      records: [rec(start), rec(end)],
      snapshots: [snap(T0 + 2 * WEEK_MS - DAY_MS - HOUR_MS, 40, T0 + 2 * WEEK_MS)],
      stepMs: 12 * HOUR_MS,
      timeZone: 'UTC',
      weekLimitThreshold: 98,
      ...backtestRange({ now: 'end', weeks: 'all' }, { end, start }, clock),
      summarize: (input: SummaryInput) => {
        ats.push(input.now);
        const resetsAt = input.now < T0 + 2 * WEEK_MS ? T0 + 2 * WEEK_MS : T0 + 4 * WEEK_MS;
        return { current: { forecast: { high: 60, low: 20, median: 40, method: 'calibrated' }, resetsAt: new Date(resetsAt).toISOString(), weekly: 5 } } as never;
      },
    });
    expect(ats[0]).toBe(start);
    expect(ats.at(-1)).toBeLessThan(end);
    expect(report.samples.length).toBeGreaterThan(0);
    expect(report.samples.every(s => s.resetsAt <= end)).toBe(true);
  });
});
