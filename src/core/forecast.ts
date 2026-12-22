import type { Offer } from './offers.ts';
import type { Schedule } from './schedule.ts';

import { afterLimitMs, limitMs, OFFERS } from './offers.ts';
import { sliceHours, timeAfterActiveHours } from './schedule.ts';
import { quantile, seeded } from './stats.ts';

export interface WindowForecast {
  /** When the median projection reaches 100 %, if before reset. */
  capAt?: number;
  /** Projected % at reset: high, low and median. May exceed 100. */
  high: number;
  low: number;
  median: number;
  /**
   * `calibrated`: typical cost pace (or past windows' tail costs) × ratio; `trend`: this window's own pace;
   * `scheduled`: the active hours past weeks had until the reset × recent paces per active hour × ratio;
   * `typical`: the final % of past windows, before the trend is usable.
   */
  method: 'calibrated' | 'scheduled' | 'trend' | 'typical';
}

export interface ForecastInput {
  /** Time at which `used` holds: the projection starts there. */
  asOf: number;
  /**
   * Points `used` lost to credits since `startsAt` while the usage went on: the window's own pace
   * and trend count them back, the projection still starts from `used`.
   */
  credit?: number;
  /** Calibrated % per dollar, when available. */
  k?: number;
  /**
   * The usage offers; every known one by default. With `k`, time counts as the limits count it (`limitMs`): paces and
   * costs stay in plain dollars, and the time in an offer they are spent over counts `1 / multiplier`.
   */
  offers?: readonly Offer[];
  /**
   * Time from the window start after which the window's own pace (used % over the
   * time elapsed) replaces the typical pace; before it, the two blend linearly.
   * The band keeps the spread of the typical pace around the blend. With `resampleSum` or `tailCosts` only.
   */
  ownPaceAfterMs?: number;
  /** Recent costs per `sampleMs`, idle periods included: the spread of the typical pace. Absent with `tailCosts`. */
  paceSamples?: readonly number[];
  /**
   * Each sample is one independent period, so the cost over the periods left is
   * resampled as a sum of samples, not one sample times their count. Calibrated only.
   */
  resampleSum?: boolean;
  resetsAt: number;
  sampleMs: number;
  /**
   * When the user is active and their recent $ per active hour (one per day): with `k`, replaces the
   * pace samples, so the time to the reset counts as the active hours it usually holds.
   */
  schedule?: { paces: readonly number[]; profile: Schedule };
  /**
   * Where the usage counted in `used` began, when it restarted inside the window
   * (an upgrade, a free reset); the window start by default. The window's own pace and trend
   * count from it, and the typical % is scaled to the share of the window left after it.
   */
  startsAt?: number;
  /**
   * What past windows spent from the same elapsed time as this one to their end: the band
   * is `used` plus `k` times their quartiles, so the hours left are already in them.
   * Needs `k`; replaces the pace samples.
   */
  tailCosts?: readonly number[];
  /** Final % of past windows (25th, 50th, 75th percentile), for the `typical` method. */
  typical?: { high: number; low: number; median: number };
  /**
   * The instant projected to, when before the reset: the backtest scores the week on the % a day
   * before its reset. Not for `tailCosts`, which run to the window's end, nor the `typical` method.
   */
  until?: number;
  /** Used % at `asOf`. */
  used: number;
  windowMs: number;
}

/**
 * Median projection (%) from which a window is called tight: the dashboard's warning
 * short of "Likely to hit", scored by the backtest.
 */
export const TIGHT_FROM = 85;

/** Trend forecasts before this share of the window has passed are noise: half a day of a week, about 20 minutes of 5 hours. */
const MIN_TREND_SHARE = 1 / 14;
/** Bootstrap resamples of the sum over the periods left. */
const RESAMPLES = 1000;
/** Fixed seed: the same data gives the same forecast on every refresh. */
const RESAMPLE_SEED = 20_261_026;

/**
 * Cost over `periodsLeft` periods (25th, 50th, 75th percentile): each resample sums
 * whole periods drawn with replacement, plus the fraction of one more draw.
 */
function resampledSums(samples: readonly number[], periodsLeft: number): [number, number, number] {
  const random = seeded(RESAMPLE_SEED);
  const draw = () => samples[Math.floor(random() * samples.length)]!;
  const whole = Math.floor(periodsLeft);
  const fraction = periodsLeft - whole;
  const sums: number[] = [];
  for (let i = 0; i < RESAMPLES; i++) {
    let sum = 0;
    for (let j = 0; j < whole; j++)
      sum += draw();
    if (fraction > 0)
      sum += fraction * draw();
    sums.push(sum);
  }
  return [0.25, 0.5, 0.75].map(q => quantile(sums, q)!) as [number, number, number];
}

/**
 * Moves the centre of the typical rates toward the window's own pace (`used` over the
 * `elapsed` periods), fully once `ownAfter` periods have passed. The spread around the
 * centre stays the typical one, floored at 0, so the band does not collapse to a line.
 */
function blendOwnPace(typical: [number, number, number], used: number, elapsed: number, ownAfter: number): [number, number, number] {
  const ownRate = elapsed > 0 ? used / elapsed : 0;
  const weight = ownAfter > 0 ? Math.min(1, elapsed / ownAfter) : 1;
  const center = weight * ownRate + (1 - weight) * typical[1];
  return typical.map(rate => Math.max(0, center + rate - typical[1])) as [number, number, number];
}

/** A past window's final %, never below what is already used. No cap time: past weeks give no pace. */
function typicalForecast(typical: NonNullable<ForecastInput['typical']>, used: number, asOf: number, scale: number): WindowForecast {
  const forecast: WindowForecast = {
    high: Math.max(used, typical.high * scale),
    low: Math.max(used, typical.low * scale),
    median: Math.max(used, typical.median * scale),
    method: 'typical',
  };
  if (used >= 100)
    forecast.capAt = asOf;
  return forecast;
}

/** Expected active hours below which the week's own pace is not trusted: it is measured as if this many had passed. */
const MIN_OWN_HOURS = 1;

const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

/**
 * Each past week's active hours in the slice left, times each recent day's pace: the quartiles
 * of those projections are the band. The week's own pace, per active hour the profile expected
 * so far, moves the centre as `blendOwnPace` does, fully once the expected active hours of the
 * window's first `ownPaceAfterMs`, and at least one, have passed. The median spreads over the hours left as
 * the profile's mean week does, which gives the cap time. An active hour in a usage offer counts
 * `1 / multiplier` in all of these.
 */
function scheduledForecast({ asOf, credit, k, offers, ownPaceAfterMs, schedule, startsAt, until, used }: { asOf: number; credit: number; k: number; offers: readonly Offer[]; ownPaceAfterMs?: number; schedule: NonNullable<ForecastInput['schedule']>; startsAt: number; until: number; used: number }): WindowForecast {
  const { paces, profile } = schedule;
  const left = asOf < until ? sliceHours(profile, asOf, until, offers) : profile.weeks.map(() => 0);
  const adds = left.flatMap(hours => paces.map(pace => hours * pace * k));
  let [low, middle, high] = [0.25, 0.5, 0.75].map(q => quantile(adds, q)!) as [number, number, number];
  const meanLeft = mean(left);
  const meanElapsed = asOf > startsAt ? mean(sliceHours(profile, startsAt, asOf, offers)) : 0;
  if (ownPaceAfterMs !== undefined && meanLeft > 0 && meanElapsed > 0) {
    // A week busier than its profile so far keeps its own pace: % per active hour the profile expected, not per hour of the clock.
    // Both count in expected active hours, at least one: a start the profile expects to be idle cannot turn a few % into hundreds.
    const ownAdd = (used + credit) / Math.max(MIN_OWN_HOURS, meanElapsed) * meanLeft;
    const handover = ownPaceAfterMs > 0 ? mean(sliceHours(profile, startsAt, startsAt + ownPaceAfterMs, offers)) : 0;
    const weight = Math.min(1, meanElapsed / Math.max(MIN_OWN_HOURS, handover));
    const center = weight * ownAdd + (1 - weight) * middle;
    [low, middle, high] = [low, middle, high].map(add => Math.max(0, center + add - middle)) as [number, number, number];
  }

  const forecast: WindowForecast = { high: used + high, low: used + low, median: used + middle, method: 'scheduled' };
  if (used >= 100)
    forecast.capAt = asOf;
  else if (forecast.median >= 100 && meanLeft > 0)
    forecast.capAt = timeAfterActiveHours(profile, asOf, until, (100 - used) / middle * meanLeft, offers) ?? until;
  return forecast;
}

/** Projects a limit window (weekly or 5-hour) to its reset. */
export function forecastWindow({ asOf, credit = 0, k, offers = OFFERS, ownPaceAfterMs, paceSamples = [], resampleSum, resetsAt, sampleMs, schedule, startsAt: restartedAt, tailCosts = [], typical, until: projectedTo, used, windowMs }: ForecastInput): WindowForecast | undefined {
  const startsAt = restartedAt ?? resetsAt - windowMs;
  const until = Math.min(resetsAt, projectedTo ?? resetsAt);
  if (k !== undefined && schedule && schedule.paces.length > 0)
    return scheduledForecast({ asOf, credit, k, offers, ownPaceAfterMs, schedule, startsAt, until, used });
  const clockPeriodsLeft = Math.max(0, (until - asOf) / sampleMs);
  // The rates below are % per period at the normal rate, so every period they meet is counted as the limits count it.
  let periodsLeft = Math.max(0, limitMs(asOf, until, offers) / sampleMs);
  const ownPeriods = Math.max(0, limitMs(startsAt, asOf, offers)) / sampleMs;
  const ownAfter = ownPaceAfterMs === undefined ? undefined : limitMs(startsAt, startsAt + ownPaceAfterMs, offers) / sampleMs;
  let capAfter = (ms: number) => afterLimitMs(asOf, ms, offers);
  let method: WindowForecast['method'];
  let rates: [number, number, number];

  if (k !== undefined && tailCosts.length > 0) {
    method = 'calibrated';
    // As rates per period, so the cap time below stays shared: the tail is spent evenly over the clock time left, whatever each hour of it counts for.
    rates = periodsLeft > 0
      ? [0.25, 0.5, 0.75].map(q => quantile(tailCosts, q)! * k / clockPeriodsLeft) as [number, number, number]
      : [0, 0, 0];
    if (ownAfter !== undefined && periodsLeft > 0)
      rates = blendOwnPace(rates, used + credit, ownPeriods, ownAfter);
  }
  else if (k !== undefined && paceSamples.length > 0 && resampleSum) {
    method = 'calibrated';
    // As rates per period, so the projection and the cap time below stay shared; no periods left projects nothing.
    rates = periodsLeft > 0
      ? resampledSums(paceSamples, periodsLeft).map(sum => sum / periodsLeft * k) as [number, number, number]
      : [0, 0, 0];
    if (ownAfter !== undefined && periodsLeft > 0)
      rates = blendOwnPace(rates, used + credit, ownPeriods, ownAfter);
  }
  else if (k !== undefined && paceSamples.length > 0) {
    method = 'calibrated';
    rates = [0.25, 0.5, 0.75].map(q => quantile(paceSamples, q)! * k) as [number, number, number];
  }
  else {
    const elapsed = asOf - startsAt;
    if (elapsed < windowMs * MIN_TREND_SHARE)
      return typical && typicalForecast(typical, used, asOf, (resetsAt - startsAt) / windowMs);
    method = 'trend';
    // The window's own % over its own time: no dollars in it, so it runs on the clock.
    periodsLeft = clockPeriodsLeft;
    capAfter = ms => asOf + ms;
    const rate = (used + credit) / (elapsed / sampleMs);
    rates = [rate, rate, rate];
  }

  const [low, median, high] = rates.map(rate => used + rate * periodsLeft) as [number, number, number];
  const forecast: WindowForecast = { high, low, median, method };
  if (used >= 100)
    forecast.capAt = asOf;
  else if (median >= 100)
    forecast.capAt = capAfter((100 - used) / rates[1] * sampleMs);
  return forecast;
}
