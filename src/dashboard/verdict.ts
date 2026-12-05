import type { WindowForecast } from '@/core/forecast';

import { TIGHT_FROM } from '@/core/forecast';
import { floorPercentPerDay, formatDuration, formatPercent, formatPercentPerDay, formatResets } from '@/dashboard/format';

/** Drives the verdict icon, the card's color band and the verdict box's tint. */
export type VerdictKind = 'cap' | 'good' | 'info' | 'tight';

export interface Verdict {
  detail?: string;
  kind: VerdictKind;
  title: string;
}

interface VerdictInput {
  forecast?: WindowForecast;
  now: number;
  /** ISO time or ms. */
  resetsAt: number | string;
  /** % of the weekly limit per day left to reach 100 % at reset (weekly window). */
  roomPerDay?: number;
  used: number;
  /** % of the weekly limit used per day so far (weekly window). */
  usedPerDay?: number;
  window: 'fiveHour' | 'week';
}

/** Readings older than this get a warning icon by the number. */
export const STALE_WARNING_MS = 6 * 3_600_000;

/** The weekly room left a day, as advice; undefined when none is left. */
export function roomAdvice(roomPerDay: number | undefined): string | undefined {
  if (roomPerDay === undefined)
    return undefined;
  const room = floorPercentPerDay(roomPerDay);
  return room > 0 ? `Use under ${formatPercentPerDay(room)} to last until the reset.` : undefined;
}

function capAdvice(roomPerDay: number | undefined, usedPerDay: number | undefined): string | undefined {
  const advice = roomAdvice(roomPerDay);
  if (advice === undefined)
    return undefined;
  return usedPerDay === undefined ? advice : `${advice} So far: ${formatPercentPerDay(usedPerDay)}.`;
}

/** The short status of a window: what the status bar's pill says. */
export function statusLabel(kind: VerdictKind, used: number): string {
  if (kind === 'cap')
    return used >= 100 ? 'Limit reached' : 'Cap likely';
  return { good: 'On track', info: 'Not enough history', tight: 'Tight' }[kind];
}

/** One-line verdict of a limit card: will the window last until its reset? */
export function limitVerdict({ forecast, now, resetsAt, roomPerDay, used, usedPerDay, window }: VerdictInput): Verdict {
  const week = window === 'week';
  if (!forecast)
    return { detail: 'The first projection comes after a few readings.', kind: 'info', title: 'Not enough history to project yet.' };

  if (used >= 100)
    return { detail: `Resets ${formatResets(resetsAt, now)}.`, kind: 'cap', title: 'Limit reached.' };
  if (forecast.capAt !== undefined || forecast.median >= 100) {
    const title = forecast.capAt === undefined
      ? 'Likely to hit the limit before the reset.'
      : `Likely to hit the limit around ${formatResets(forecast.capAt, now)}.`;
    return { detail: week ? capAdvice(roomPerDay, usedPerDay) : undefined, kind: 'cap', title };
  }

  const busy = forecast.high >= 100 ? `A busy pace could reach ${formatPercent(forecast.high)}.` : `Even a busy pace ends around ${formatPercent(forecast.high)}.`;
  if (forecast.median >= TIGHT_FROM) {
    return {
      detail: `A busy pace could reach ${formatPercent(forecast.high)}.`,
      kind: 'tight',
      title: week ? 'Tight, but you should last the week.' : 'Tight, but this session should last.',
    };
  }
  return week
    ? { detail: busy, kind: 'good', title: 'You should last the week.' }
    : { detail: `${formatDuration(new Date(resetsAt).getTime() - now)} left in the window.`, kind: 'good', title: 'No cap expected this session.' };
}
