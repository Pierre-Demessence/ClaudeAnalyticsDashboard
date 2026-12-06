import type { WindowForecast } from '@/core/forecast';

import { TIGHT_FROM } from '@/core/forecast';
import { floorPercentPerDay, formatPercentPerDay, formatResets } from '@/dashboard/format';

/** Drives the verdict icon, the card's color band and the verdict box's tint. */
export type VerdictKind = 'cap' | 'good' | 'info' | 'tight';

export interface Verdict {
  detail?: string;
  kind: VerdictKind;
}

interface VerdictInput {
  forecast?: WindowForecast;
  used: number;
}

/** Readings older than this get a warning icon by the number. */
export const STALE_WARNING_MS = 6 * 3_600_000;

const ROOM_REST = 'to last until the reset.';

/** "Use under 22% a day": the weekly room left a day; undefined when none is left. */
function roomLead(roomPerDay: number | undefined): string | undefined {
  if (roomPerDay === undefined)
    return undefined;
  const room = floorPercentPerDay(roomPerDay);
  return room > 0 ? `Use under ${formatPercentPerDay(room)}` : undefined;
}

/** The weekly room left a day, as advice; undefined when none is left. */
export function roomAdvice(roomPerDay: number | undefined): string | undefined {
  const lead = roomLead(roomPerDay);
  return lead === undefined ? undefined : `${lead} ${ROOM_REST}`;
}

/** The line under a limit card's meter: its bold lead, then the rest. */
export interface LimitAdvice {
  lead: string;
  rest?: string;
}

/** What to do about a window expected to hit its limit; undefined when there is nothing to do. */
export function limitAdvice({ kind, roomPerDay, used, usedPerDay, window }: { kind: VerdictKind; roomPerDay?: number; used: number; usedPerDay?: number; window: 'fiveHour' | 'week' }): LimitAdvice | undefined {
  if (kind !== 'cap' || used >= 100)
    return undefined;
  if (window === 'fiveHour')
    return { lead: 'Slow down or switch to a lighter model.' };
  const lead = roomLead(roomPerDay);
  if (lead === undefined)
    return undefined;
  return { lead, rest: usedPerDay === undefined ? ROOM_REST : `${ROOM_REST} So far: ${formatPercentPerDay(usedPerDay)}.` };
}

/** The short status of a window: what the status bar's pill says. */
export function statusLabel(kind: VerdictKind, used: number): string {
  if (kind === 'cap')
    return used >= 100 ? 'Limit reached' : 'Cap likely';
  return { good: 'On track', info: 'Not enough history', tight: 'Tight' }[kind];
}

/** What the status tile says under its title: when the cap is expected, or that the window lasts. */
export function statusFoot({ forecast, now, used }: { forecast?: WindowForecast; now: number; used: number }): string | undefined {
  if (!forecast || used >= 100)
    return undefined;
  if (forecast.capAt !== undefined)
    return `around ${formatResets(forecast.capAt, now)}`;
  return forecast.median >= 100 ? 'before the reset' : 'lasts the window';
}

/** Will the window last until its reset? Only a window without a projection has a detail to show. */
export function limitVerdict({ forecast, used }: VerdictInput): Verdict {
  if (!forecast)
    return { detail: 'The first projection comes after a few readings.', kind: 'info' };
  if (used >= 100 || forecast.capAt !== undefined || forecast.median >= 100)
    return { kind: 'cap' };
  return { kind: forecast.median >= TIGHT_FROM ? 'tight' : 'good' };
}
