import { OFF_THRESHOLD } from '@/core/limits';
import { median } from '@/core/stats';

/** The vertical scale of the Limit drift chart, in % of the weekly limit per $100. */
export interface DriftScale {
  hi: number;
  lo: number;
  /** Whole steps of the scale, from `lo` to `hi`, for the labels at the left of the plot. */
  ticks: number[];
}

/** Steps a scale can take, so its labels read as round figures. */
const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50];
/** The scale has at most this many intervals between its first and last label. */
const MAX_INTERVALS = 4;

/**
 * A scale zoomed around the usual ratio (the median of the points when there is none yet):
 * the band of ±15% and every point fit inside it, with a little room, so a drift of a few points reads at a glance.
 */
export function driftScale(ratios: readonly number[], usual: number | undefined): DriftScale {
  if (ratios.length === 0)
    return { hi: 10, lo: 0, ticks: [0, 5, 10] };
  const center = usual ?? median(ratios)!;
  const values = [...ratios, center * (1 + OFF_THRESHOLD), center * (1 - OFF_THRESHOLD)];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = Math.max((high - low) * 0.1, center * 0.03);
  const span = high - low + 2 * pad;
  const step = STEPS.find(s => span / s <= MAX_INTERVALS) ?? STEPS.at(-1)!;
  const lo = Math.max(0, Math.floor((low - pad) / step) * step);
  const hi = Math.ceil((high + pad) / step) * step;
  const ticks: number[] = [];
  for (let tick = lo; tick <= hi + step / 1000; tick += step)
    ticks.push(Math.round(tick / step) * step);
  return { hi, lo, ticks };
}

/** "8%", or "7.5%" for a scale finer than whole points. */
export const tickText = (tick: number): string => `${Number(tick.toFixed(2))}%`;
