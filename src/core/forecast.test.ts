import { describe, expect, it } from 'vitest';

import { DAY_MS, WEEK_MS } from './calibration.ts';
import { forecastWindow } from './forecast.ts';
import { limitMs, OFFERS } from './offers.ts';

const resetsAt = Date.parse('2026-10-07T20:00:00Z');
const week = { resetsAt, sampleMs: DAY_MS, windowMs: WEEK_MS };
const HOUR_MS = 3_600_000;

describe('forecastWindow', () => {
  it('projects with the calibrated ratio and the daily cost spread', () => {
    const forecast = forecastWindow({ ...week, asOf: resetsAt - 4 * DAY_MS, k: 0.5, paceSamples: [10, 20, 30, 40, 50], used: 30 })!;
    // Median $30/day × 0.5 %/$ × 4 days = 60 points.
    expect(forecast.method).toBe('calibrated');
    expect(forecast.median).toBeCloseTo(90);
    expect(forecast.low).toBeCloseTo(70);
    expect(forecast.high).toBeCloseTo(110);
    expect(forecast.capAt).toBeUndefined();
  });

  it('projects to an instant before the reset when given one', () => {
    const input = { ...week, asOf: resetsAt - 4 * DAY_MS, k: 0.5, paceSamples: [10, 20, 30, 40, 50], used: 30 };
    // Median $30/day × 0.5 %/$ over the 3 days to a day before the reset.
    expect(forecastWindow({ ...input, until: resetsAt - DAY_MS })!.median).toBeCloseTo(75);
    // Never past the reset.
    expect(forecastWindow({ ...input, until: resetsAt + DAY_MS })!.median).toBeCloseTo(90);
  });

  it('gives the time the median projection hits the cap', () => {
    const now = resetsAt - 4 * DAY_MS;
    const forecast = forecastWindow({ ...week, asOf: now, k: 0.5, paceSamples: [40], used: 60 })!;
    // 20 points per day from 60 % reaches 100 % after 2 days.
    expect(forecast.capAt).toBe(now + 2 * DAY_MS);
  });

  it('falls back to the current window trend without a calibration', () => {
    const now = resetsAt - 5 * DAY_MS; // 2 days into the window
    const forecast = forecastWindow({ ...week, asOf: now, paceSamples: [], used: 20 })!;
    expect(forecast.method).toBe('trend');
    expect(forecast.median).toBeCloseTo(70);
  });

  it('declines to forecast in the first hours of a window without a calibration or past weeks', () => {
    expect(forecastWindow({ ...week, asOf: resetsAt - 7 * DAY_MS + HOUR_MS, paceSamples: [], used: 2 })).toBeUndefined();
  });

  it('uses the typical past window in the first hours without a calibration', () => {
    const typical = { high: 80, low: 60, median: 70 };
    const forecast = forecastWindow({ ...week, asOf: resetsAt - 7 * DAY_MS + HOUR_MS, paceSamples: [], typical, used: 2 })!;
    expect(forecast).toEqual({ high: 80, low: 60, median: 70, method: 'typical' });
  });

  it('keeps a typical projection at or above what is already used', () => {
    const typical = { high: 30, low: 10, median: 20 };
    const forecast = forecastWindow({ ...week, asOf: resetsAt - 7 * DAY_MS + HOUR_MS, paceSamples: [], typical, used: 25 })!;
    expect(forecast).toMatchObject({ high: 30, low: 25, median: 25 });
  });

  it('prefers the trend over the typical window once it is usable', () => {
    const forecast = forecastWindow({ ...week, asOf: resetsAt - 5 * DAY_MS, paceSamples: [], typical: { high: 1, low: 1, median: 1 }, used: 20 })!;
    expect(forecast.method).toBe('trend');
  });

  it('reports a cap already reached', () => {
    const now = resetsAt - DAY_MS;
    expect(forecastWindow({ ...week, asOf: now, k: 1, paceSamples: [10], used: 100 })!.capAt).toBe(now);
  });

  it('projects a 5-hour window from hourly pace', () => {
    const now = resetsAt - 2 * HOUR_MS;
    const forecast = forecastWindow({ asOf: now, k: 2, paceSamples: [5, 10, 15], resetsAt, sampleMs: HOUR_MS, used: 70, windowMs: 5 * HOUR_MS })!;
    // Median $10/h × 2 %/$ = 20 points per hour: 100 % after 1.5 hours.
    expect(forecast.median).toBeCloseTo(110);
    expect(forecast.capAt).toBe(now + 1.5 * HOUR_MS);
  });

  it('extrapolates a 5-hour window from its own pace after about 20 minutes', () => {
    const start = resetsAt - 5 * HOUR_MS;
    const fiveHour = { paceSamples: [], resetsAt, sampleMs: HOUR_MS, windowMs: 5 * HOUR_MS };
    expect(forecastWindow({ ...fiveHour, asOf: start + 10 * 60_000, used: 5 })).toBeUndefined();
    // 30 % in the first hour: 150 % at reset, cap after 3h20.
    const forecast = forecastWindow({ ...fiveHour, asOf: start + HOUR_MS, used: 30 })!;
    expect(forecast.median).toBeCloseTo(150);
    expect(forecast.capAt).toBeCloseTo(start + HOUR_MS + 70 / 30 * HOUR_MS);
  });

  describe('projecting from the tails of past windows', () => {
    const fiveHour = { resetsAt, sampleMs: HOUR_MS, windowMs: 5 * HOUR_MS };
    const asOf = resetsAt - 2 * HOUR_MS;

    it('adds the calibrated quartiles of what past windows spent over the time left', () => {
      const forecast = forecastWindow({ ...fiveHour, asOf, k: 2, tailCosts: [0, 5, 10, 15, 20], used: 30 })!;
      // Quartiles $5, $10, $15 × 2 %/$ = 10, 20, 30 points on top of 30 %.
      expect(forecast).toEqual({ high: 60, low: 40, median: 50, method: 'calibrated' });
    });

    it('does not scale the tails by the hours left: they already are the cost over them', () => {
      const early = forecastWindow({ ...fiveHour, asOf: resetsAt - 4 * HOUR_MS, k: 1, tailCosts: [8], used: 0 })!;
      const late = forecastWindow({ ...fiveHour, asOf: resetsAt - HOUR_MS, k: 1, tailCosts: [8], used: 0 })!;
      expect(early.median).toBe(8);
      expect(late.median).toBe(8);
    });

    it('times the cap with the median tail spread evenly over the time left', () => {
      const forecast = forecastWindow({ ...fiveHour, asOf, k: 2, tailCosts: [30], used: 60 })!;
      // 60 points over 2 hours: 30 per hour, 100 % after 40/30 h.
      expect(forecast.median).toBe(120);
      expect(forecast.capAt).toBeCloseTo(asOf + 40 / 30 * HOUR_MS);
    });

    it('projects nothing beyond what is used at the reset', () => {
      expect(forecastWindow({ ...fiveHour, asOf: resetsAt, k: 2, tailCosts: [5], used: 40 })).toEqual({ high: 40, low: 40, median: 40, method: 'calibrated' });
    });

    it('reports a cap already reached', () => {
      expect(forecastWindow({ ...fiveHour, asOf, k: 2, tailCosts: [5], used: 100 })!.capAt).toBe(asOf);
    });

    it('needs a calibration and at least one tail, else falls back to the window own trend', () => {
      const start = resetsAt - 5 * HOUR_MS;
      expect(forecastWindow({ ...fiveHour, asOf: start + HOUR_MS, tailCosts: [5], used: 30 })!.method).toBe('trend');
      expect(forecastWindow({ ...fiveHour, asOf: start + HOUR_MS, k: 2, tailCosts: [], used: 30 })!.method).toBe('trend');
    });

    describe('blending in the window\'s own pace', () => {
      const tails = { ...fiveHour, k: 2, ownPaceAfterMs: 5 * HOUR_MS, tailCosts: [0, 5, 10, 15, 20] };

      it('leans toward the own pace by the share of the blend time elapsed, keeping the tails\' spread', () => {
        // 3 hours in: 60 % is 20 points an hour; the tails give 5, 10, 15 points an hour over the 2 left.
        // Centre 3/5 × 20 + 2/5 × 10 = 16 points an hour.
        const forecast = forecastWindow({ ...tails, asOf, used: 60 })!;
        expect(forecast.median).toBeCloseTo(92);
        expect(forecast.low).toBeCloseTo(82);
        expect(forecast.high).toBeCloseTo(102);
      });

      it('matches the tails alone at the window start', () => {
        const start = resetsAt - 5 * HOUR_MS;
        const { ownPaceAfterMs: _, ...plain } = tails;
        expect(forecastWindow({ ...tails, asOf: start, used: 0 })).toEqual(forecastWindow({ ...plain, asOf: start, used: 0 }));
      });

      it('projects nothing beyond what is used at the reset', () => {
        expect(forecastWindow({ ...tails, asOf: resetsAt, used: 40 })).toEqual({ high: 40, low: 40, median: 40, method: 'calibrated' });
      });
    });
  });

  describe('resampling the sum of the periods left', () => {
    // A day of $100 among idle days: the median day is $0, the mean $20.
    const skewed = { ...week, asOf: resetsAt - 7 * DAY_MS, k: 1, paceSamples: [0, 0, 0, 0, 100], used: 0 };

    it('projects near the sum of the means, not the median day times the days left', () => {
      expect(forecastWindow(skewed)!.median).toBe(0);
      const forecast = forecastWindow({ ...skewed, resampleSum: true })!;
      expect(forecast.method).toBe('calibrated');
      // 7 days at $20 on average: 140 points, in steps of 100 per busy day drawn.
      expect(forecast.median).toBeGreaterThanOrEqual(100);
      expect(forecast.median).toBeLessThanOrEqual(200);
      expect(forecast.low).toBeLessThanOrEqual(forecast.median);
      expect(forecast.median).toBeLessThanOrEqual(forecast.high);
    });

    it('gives the same forecast for the same input', () => {
      expect(forecastWindow({ ...skewed, resampleSum: true })).toEqual(forecastWindow({ ...skewed, resampleSum: true }));
    });

    it('times the cap at the median rate', () => {
      const forecast = forecastWindow({ ...skewed, resampleSum: true, used: 50 })!;
      const rate = (forecast.median - 50) / 7;
      expect(forecast.capAt).toBeCloseTo(skewed.asOf + 50 / rate * DAY_MS);
    });

    it('matches the plain projection for a constant pace, fractions of a period included', () => {
      const asOf = resetsAt - 2.5 * DAY_MS;
      const forecast = forecastWindow({ ...week, asOf, k: 0.5, paceSamples: [20, 20], resampleSum: true, used: 10 })!;
      expect(forecast.median).toBeCloseTo(35);
      expect(forecast.low).toBeCloseTo(35);
      expect(forecast.high).toBeCloseTo(35);
    });

    it('resamples the periods up to an instant before the reset when given one', () => {
      const constant = { ...week, asOf: resetsAt - 4 * DAY_MS, k: 0.5, paceSamples: [20], resampleSum: true, used: 10 };
      // $20 a day × 0.5 %/$: 40 points to the reset, 25 to a day and a half before it.
      expect(forecastWindow(constant)!.median).toBeCloseTo(50);
      expect(forecastWindow({ ...constant, until: resetsAt - 1.5 * DAY_MS })!.median).toBeCloseTo(35);
    });

    it('projects nothing beyond what is used at the reset', () => {
      const forecast = forecastWindow({ ...week, asOf: resetsAt, k: 1, paceSamples: [10], resampleSum: true, used: 40 })!;
      expect(forecast).toEqual({ high: 40, low: 40, median: 40, method: 'calibrated' });
    });
  });

  describe('blending in the window\'s own pace', () => {
    const start = resetsAt - WEEK_MS;
    const ownPaceAfterMs = 3 * DAY_MS;
    const base = { ...week, k: 1, paceSamples: [0, 5, 10, 20, 40], resampleSum: true };
    const at = (days: number, used: number, blend = true) =>
      forecastWindow({ ...base, asOf: start + days * DAY_MS, ownPaceAfterMs: blend ? ownPaceAfterMs : undefined, used })!;
    /** Projected points per day left for each of low, median, high. */
    const ratesOf = (forecast: ReturnType<typeof at>, days: number, used: number) =>
      [forecast.low, forecast.median, forecast.high].map(p => (p - used) / (7 - days));

    it('matches the typical pace at the window start', () => {
      expect(at(0, 0)).toEqual(at(0, 0, false));
    });

    it('rests on the window\'s own pace alone from the blend time on', () => {
      // 30 % over 3 days: 10 points a day for the 4 days left.
      expect(at(3, 30).median).toBeCloseTo(70);
      // 60 % over 4 days: 15 points a day for the 3 days left.
      expect(at(4, 60).median).toBeCloseTo(105);
    });

    it('averages the own and typical pace halfway through the blend', () => {
      const typical = ratesOf(at(1.5, 30, false), 1.5, 30)[1]!;
      // 30 % over 1.5 days: 20 points a day.
      expect(ratesOf(at(1.5, 30), 1.5, 30)[1]).toBeCloseTo((20 + typical) / 2);
    });

    it('keeps the typical spread around the blended centre', () => {
      const [low, median, high] = ratesOf(at(4, 60), 4, 60) as [number, number, number];
      const [tLow, tMedian, tHigh] = ratesOf(at(4, 60, false), 4, 60) as [number, number, number];
      expect(high - median).toBeCloseTo(tHigh - tMedian);
      expect(median - low).toBeCloseTo(tMedian - tLow);
      expect(high - low).toBeGreaterThan(0);
    });

    it('floors the band at what is used for an idle week', () => {
      const forecast = at(3.5, 0);
      expect(forecast.low).toBe(0);
      expect(forecast.median).toBe(0);
      expect(forecast.high).toBeGreaterThanOrEqual(0);
      expect(at(3.5, 0, false).median).toBeGreaterThan(0);
    });

    it('gives the same forecast for the same input', () => {
      expect(at(2, 25)).toEqual(at(2, 25));
    });

    it('leaves the forecast without resampling unchanged', () => {
      const input = { ...week, asOf: start + 4 * DAY_MS, k: 1, paceSamples: [10, 20], used: 60 };
      expect(forecastWindow({ ...input, ownPaceAfterMs })).toEqual(forecastWindow(input));
    });
  });

  describe('after a restart inside the window', () => {
    const windowStart = resetsAt - WEEK_MS;
    const startsAt = windowStart + 5 * DAY_MS;

    it('counts the trend from the restart', () => {
      // 10 % in the day since the restart: 10 points a day for the day left.
      const forecast = forecastWindow({ ...week, asOf: startsAt + DAY_MS, paceSamples: [], startsAt, used: 10 })!;
      expect(forecast.method).toBe('trend');
      expect(forecast.median).toBeCloseTo(20);
    });

    it('counts the blend of the own pace from the restart', () => {
      const input = { ...week, k: 1, ownPaceAfterMs: 3 * DAY_MS, paceSamples: [0, 5, 10, 20, 40], resampleSum: true, used: 30 };
      // Without the start, 30 % in 6 days is a pace of 5 a day; from the restart, 30 % in 1 day is 30 a day.
      const whole = forecastWindow({ ...input, asOf: startsAt + DAY_MS })!;
      const restarted = forecastWindow({ ...input, asOf: startsAt + DAY_MS, startsAt })!;
      expect(restarted.median).toBeGreaterThan(whole.median);
    });

    it('scales the typical week to the share of the window left after the restart', () => {
      const typical = { high: 80, low: 60, median: 70 };
      const forecast = forecastWindow({ ...week, asOf: startsAt + HOUR_MS, paceSamples: [], startsAt, typical, used: 1 })!;
      // 2 of 7 days left.
      expect(forecast.method).toBe('typical');
      expect([forecast.low, forecast.median, forecast.high]).toEqual([60 * 2 / 7, 70 * 2 / 7, 80 * 2 / 7].map(value => expect.closeTo(value)));
    });

    it('is unchanged when it starts with the window', () => {
      const input = { ...week, asOf: resetsAt - 5 * DAY_MS, paceSamples: [], used: 20 };
      expect(forecastWindow({ ...input, startsAt: windowStart })).toEqual(forecastWindow(input));
      const typicalInput = { ...week, asOf: windowStart + HOUR_MS, paceSamples: [], typical: { high: 80, low: 60, median: 70 }, used: 2 };
      expect(forecastWindow({ ...typicalInput, startsAt: windowStart })).toEqual(forecastWindow(typicalInput));
    });
  });

  describe('after a credit inside the window', () => {
    const windowStart = resetsAt - WEEK_MS;

    it('counts the credit in the trend, and projects from the % used', () => {
      // 20 % read 4 days in, after a credit of 20: 40 points of usage, 10 a day for the 3 days left.
      const forecast = forecastWindow({ ...week, asOf: windowStart + 4 * DAY_MS, credit: 20, paceSamples: [], used: 20 })!;
      expect(forecast.method).toBe('trend');
      expect(forecast.median).toBeCloseTo(50);
    });

    it('counts the credit in the blend of the own pace', () => {
      const input = { ...week, asOf: windowStart + 3 * DAY_MS, k: 1, ownPaceAfterMs: 3 * DAY_MS, paceSamples: [0, 5, 10, 20, 40], resampleSum: true, used: 20 };
      // 30 points of usage over 3 days: 10 a day for the 4 days left.
      expect(forecastWindow({ ...input, credit: 10 })!.median).toBeCloseTo(60);
    });
  });
});

describe('forecastWindow with a schedule profile', () => {
  // `resetsAt` is a Wednesday at 20:00 UTC; the profile has active time at 18:00 and 19:00 on Wednesdays.
  const WED_18 = 2 * 24 + 18;
  const profileWith = (hoursPerWeek: number[], extra: Record<number, number> = {}) => ({
    timeZone: 'UTC',
    weeks: hoursPerWeek.map((hours) => {
      const buckets = new Float64Array(168);
      buckets[WED_18] = hours / 2 * HOUR_MS;
      buckets[WED_18 + 1] = hours / 2 * HOUR_MS;
      for (const [bucket, ms] of Object.entries(extra))
        buckets[Number(bucket)] = ms;
      return buckets;
    }),
  });
  const asOf = resetsAt - 2 * HOUR_MS;
  const schedule = { paces: [10, 20], profile: profileWith([1, 2, 3]) };

  it('projects each past week\'s active hours left at each recent pace', () => {
    const forecast = forecastWindow({ ...week, asOf, k: 0.5, paceSamples: [100], resampleSum: true, schedule, used: 50 })!;
    // Hours × $/hour × 0.5 %/$: 5, 10, 10, 15, 20 and 30 points.
    expect(forecast.method).toBe('scheduled');
    expect(forecast.low).toBeCloseTo(60);
    expect(forecast.median).toBeCloseTo(62.5);
    expect(forecast.high).toBeCloseTo(68.75);
    expect(forecast.capAt).toBeUndefined();
  });

  it('counts the active hours up to an instant before the reset when given one', () => {
    const forecast = forecastWindow({ ...week, asOf, k: 0.5, schedule, until: resetsAt - HOUR_MS, used: 50 })!;
    // Only the 18:00 half of each week's hours is left: 2.5, 5, 5, 7.5, 10 and 15 points.
    expect(forecast.median).toBeCloseTo(56.25);
  });

  it('gives the cap time by spreading the median over the hours the mean week is active', () => {
    const forecast = forecastWindow({ ...week, asOf, k: 0.5, schedule, used: 90 })!;
    // 10 of the 12.5 points left: 1.6 of the mean week's 2 active hours, one an hour from 18:00.
    expect(forecast.capAt).toBe(asOf + 1.6 * HOUR_MS);
  });

  it('moves the centre to the week\'s own pace per active hour expected so far', () => {
    // An hour on Mondays at 10:00 is the active time the profile expects before now.
    const busy = { paces: [10, 20], profile: profileWith([1, 2, 3], { 10: HOUR_MS }) };
    const forecast = forecastWindow({ ...week, asOf, k: 0.5, ownPaceAfterMs: DAY_MS, schedule: busy, used: 50 })!;
    // 50 points in the expected hour, so 100 in the 2 hours left; the band keeps its spread.
    expect(forecast.median).toBeCloseTo(150);
    expect(forecast.low).toBeCloseTo(147.5);
    expect(forecast.high).toBeCloseTo(156.25);
  });

  it('counts a credit in the week\'s own pace, and projects from the % used', () => {
    const busy = { paces: [10, 20], profile: profileWith([1, 2, 3], { 10: HOUR_MS }) };
    const forecast = forecastWindow({ ...week, asOf, credit: 25, k: 0.5, ownPaceAfterMs: DAY_MS, schedule: busy, used: 25 })!;
    // 50 points of usage in the expected hour, so 100 in the 2 hours left, from the 25 % read.
    expect(forecast.median).toBeCloseTo(125);
  });

  it('bounds the own pace when the profile expects little active time so far', () => {
    // The window opens on Wednesday at 20:00; 36 seconds are expected at 21:00, then 10 hours on Thursday from 08:00.
    const thursday = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [3 * 24 + 8 + i, HOUR_MS]));
    const quiet = { paces: [10, 20], profile: profileWith([1, 2, 3], { [WED_18 + 3]: 36_000, ...thursday }) };
    const input = { ...week, asOf: resetsAt - WEEK_MS + 2 * HOUR_MS, k: 0.5, schedule: quiet, used: 2 };
    const unblended = forecastWindow(input)!;
    const blended = forecastWindow({ ...input, ownPaceAfterMs: DAY_MS })!;
    // 2 points in 0.01 expected hours would be 2400 over the 12 left; measured over at least an hour and weighted 0.01 / 10, it barely moves.
    expect(Math.abs(blended.median - unblended.median)).toBeLessThan(1);
  });

  it('bounds the own pace when the profile expects no active time in the handover', () => {
    // Nothing is expected in the window's first day; 36 seconds at 21:00 on Thursday, the day after.
    const idleStart = { paces: [10, 20], profile: profileWith([1, 2, 3], { [3 * 24 + 21]: 36_000 }) };
    const input = { ...week, asOf: resetsAt - WEEK_MS + 26 * HOUR_MS, k: 0.5, schedule: idleStart, used: 5 };
    const unblended = forecastWindow(input)!;
    const blended = forecastWindow({ ...input, ownPaceAfterMs: DAY_MS })!;
    // Without a floor, 5 points in 0.01 expected hours would count in full: 1000 over the 2 hours left.
    expect(Math.abs(blended.median - unblended.median)).toBeLessThan(1);
  });

  it('hands over to the own pace after one expected active hour with no handover time', () => {
    const busy = { paces: [10, 20], profile: profileWith([1, 2, 3], { 10: HOUR_MS }) };
    // As with a day of handover that the profile expects to be idle: 50 points in the expected hour, 100 in the 2 left.
    expect(forecastWindow({ ...week, asOf, k: 0.5, ownPaceAfterMs: 0, schedule: busy, used: 50 })?.median).toBeCloseTo(150);
  });

  it('caps at once when the window is already used up', () => {
    expect(forecastWindow({ ...week, asOf, k: 0.5, schedule, used: 100 })?.capAt).toBe(asOf);
  });

  it('keeps the flat pace without paces and the trend without a calibration', () => {
    expect(forecastWindow({ ...week, asOf, k: 0.5, paceSamples: [40], schedule: { ...schedule, paces: [] }, used: 50 })?.method).toBe('calibrated');
    expect(forecastWindow({ ...week, asOf, schedule, used: 50 })?.method).toBe('trend');
  });
});

describe('forecastWindow through a usage offer', () => {
  const [offer] = OFFERS;
  const end = offer!.to;
  /** Reset times: a week after the offer, one inside it and the one its end falls in. */
  const after = Date.parse('2027-01-13T20:00:00Z');
  const inside = Date.parse('2026-12-30T20:00:00Z');
  const across = Date.parse('2027-01-06T20:00:00Z');
  /** Active every hour of the week, so $100 a day is 100 / 24 per active hour. */
  const always = { paces: [100 / 24], profile: { timeZone: 'UTC', weeks: [new Float64Array(168).fill(HOUR_MS)] } };
  const flat = { ...week, k: 0.1, paceSamples: [100] };
  const methods = {
    'resampled days': { ...flat, resampleSum: true },
    'resampled days and the own pace': { ...flat, ownPaceAfterMs: 3 * DAY_MS, resampleSum: true },
    'the median day': flat,
    'the schedule': { ...flat, schedule: always },
    'the schedule and the own pace': { ...flat, ownPaceAfterMs: 3 * DAY_MS, schedule: always },
  };

  describe.each(Object.entries(methods))('with %s', (_, method) => {
    // $100 a day at 0.1 % per dollar: 10 points a day in full, 5 in the offer.
    const usedAt = (resetsAt: number, at: number) => 10 * limitMs(resetsAt - WEEK_MS, at) / DAY_MS;

    it.each([
      ['outside the offer', after, 70],
      ['inside it', inside, 35],
      ['across its end', across, 49.17],
    ])('projects a week %s, asked on any day', (_, resetsAt, expected) => {
      for (const day of [0, 1, 4, 5, 6.5]) {
        const asOf = resetsAt - WEEK_MS + day * DAY_MS;
        expect(forecastWindow({ ...method, asOf, resetsAt, used: usedAt(resetsAt, asOf) })!.median).toBeCloseTo(expected, 1);
      }
    });

    it('finds the cap time after the offer\'s end', () => {
      // 2 days before the end, 15 points left: 10 in the offer, then 5 in half a day.
      const forecast = forecastWindow({ ...method, asOf: end - 2 * DAY_MS, ownPaceAfterMs: undefined, resetsAt: across, used: 85 })!;
      expect(forecast.capAt! - end).toBeCloseTo(0.5 * DAY_MS, -3);
    });
  });

  it('counts the handover to the own pace at the same rate', () => {
    // Two of the three handover days are in the offer: it takes 2 days at the normal rate, of which one has passed after two.
    const startsAt = end - 2 * DAY_MS;
    const forecast = forecastWindow({ ...flat, asOf: end, ownPaceAfterMs: 3 * DAY_MS, paceSamples: [0], resampleSum: true, resetsAt: end + 2 * DAY_MS, startsAt, used: 20 })!;
    // 20 points in one day at the normal rate, half weighted: 10 a day for 2 days.
    expect(forecast.median).toBeCloseTo(40);
  });

  describe('with the tails of past sessions', () => {
    // $10 spent from this point on by past sessions, at 4 % per dollar: 40 points in full.
    const session = { k: 4, sampleMs: HOUR_MS, tailCosts: [10], windowMs: 5 * HOUR_MS };
    const at = (asOf: number, used = 40, extra = {}) => forecastWindow({ ...session, asOf, resetsAt: asOf + 4 * HOUR_MS, used, ...extra })!;

    it('counts the part of the tail spent in the offer at half', () => {
      expect(at(end + DAY_MS).median).toBeCloseTo(80);
      expect(at(end - DAY_MS).median).toBeCloseTo(60);
      expect(at(end - 2 * HOUR_MS).median).toBeCloseTo(70);
    });

    it('keeps the own pace and the tail on one rate', () => {
      // An hour in, $2.50 spent: 5 points inside the offer, and the tail of $2.50 an hour gives 20 more.
      expect(at(end - DAY_MS, 5, { ownPaceAfterMs: 5 * HOUR_MS }).median).toBeCloseTo(25);
    });

    it('finds the cap time after the offer\'s end', () => {
      // 5 points an hour before the end, 10 after: 15 points take 2 hours, then half of one.
      expect(at(end - 2 * HOUR_MS, 85).capAt).toBeCloseTo(end + 0.5 * HOUR_MS, -1);
    });
  });

  it('leaves the methods without a calibration on the clock', () => {
    const { k: _, ...plain } = flat;
    const input = { ...plain, asOf: across - 3 * DAY_MS, resetsAt: across, used: 80 };
    expect(forecastWindow(input)).toEqual(forecastWindow({ ...input, offers: [] }));
    expect(forecastWindow(input)!.method).toBe('trend');
  });
});
