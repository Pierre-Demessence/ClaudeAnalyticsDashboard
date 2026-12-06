import type { FitSession, PlanFitInput } from '@/core/planFit';
import type { FiveHourSpan, FiveHourWindow } from '@/core/sessions';
import type { Plan } from '@/core/types';

import { dayKey, startOfDay } from '@/core/aggregate';
import { DAY_MS, HOUR_MS } from '@/core/calibration';
import { convertPercent, PLAN_LABELS } from '@/core/plans';
import { formatDuration, formatPercent } from '@/dashboard/format';
import { differs } from '@/dashboard/plansData';

/** One window's piece on a day row, in % of the day. */
export interface TimelinePart {
  /** The window continues from the previous day: this piece's left edge is mid-window. */
  continuesLeft: boolean;
  /** The window continues onto the next day: this piece's right edge is mid-window. */
  continuesRight: boolean;
  /** The peak fill clipped to this piece, as a % of its width; absent without a peak. */
  fillWidth?: number;
  /** Whether this piece carries the window's label: the wider piece, so a window starting just before midnight is not labelled in a sliver. */
  hasLabel: boolean;
  left: number;
  width: number;
  window: FiveHourWindow;
}

const shiftDay = (day: string, offset: number) => new Date(Date.parse(`${day}T12:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
const nextDay = (day: string) => shiftDay(day, 1);

/**
 * The peak fill, one continuous bar of `peak%` across the whole window, clipped
 * to one piece and returned as a % of that piece; undefined without a peak. A
 * window split at midnight keeps a single fill: the later piece stays empty
 * until the fill reaches it.
 */
function fillWithin(window: FiveHourWindow, begin: number, end: number, start: number, finish: number): number | undefined {
  if (window.peak === undefined)
    return undefined;
  const fillEnd = start + Math.min(window.peak, 100) / 100 * (finish - start);
  return Math.max(0, Math.min(end, fillEnd) - begin) / (end - begin) * 100;
}

/** Each day's window pieces; a window crossing midnight is split over both rows. */
export function timelineRows(windows: readonly FiveHourWindow[], days: readonly string[], timeZone: string): { day: string; parts: TimelinePart[] }[] {
  return days.map((day) => {
    const from = startOfDay(day, timeZone);
    const to = startOfDay(nextDay(day), timeZone);
    const parts = windows.flatMap((window) => {
      const start = Date.parse(window.start);
      const finish = Date.parse(window.end);
      const begin = Math.max(start, from);
      const end = Math.min(finish, to);
      if (end <= begin)
        return [];
      const share = (end - begin) / (finish - start);
      // The other piece has no row when the window runs past the shown days.
      const hasLabel = start >= from
        ? share >= 0.5 || !days.includes(nextDay(day))
        : share > 0.5 || !days.includes(shiftDay(day, -1));
      return [{ continuesLeft: start < from, continuesRight: finish > to, fillWidth: fillWithin(window, begin, end, start, finish), hasLabel, left: (begin - from) / (to - from) * 100, width: (end - begin) / (to - from) * 100, window }];
    });
    return { day, parts };
  });
}

/** The local day of `now` and its position on that day's row, in % of the day (DST days run 23 or 25 hours). */
export function nowMark(now: number, timeZone: string): { day: string; left: number } {
  const day = dayKey(now, timeZone);
  const from = startOfDay(day, timeZone);
  return { day, left: (now - from) / (startOfDay(nextDay(day), timeZone) - from) * 100 };
}

const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC', weekday: 'short' });

/** "Fri 25 Sept" for a local day `YYYY-MM-DD`. */
export const formatSessionDay = (day: string) => dayFormat.format(new Date(`${day}T12:00:00Z`));

const timeFormats = new Map<string, Intl.DateTimeFormat>();

export function formatTime(iso: string | number, timeZone: string): string {
  let format = timeFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', minute: '2-digit', timeZone });
    timeFormats.set(timeZone, format);
  }
  return format.format(new Date(iso));
}

/** "10:12–15:12". */
export const formatSpan = (window: FiveHourWindow, timeZone: string) => `${formatTime(window.start, timeZone)}–${formatTime(window.end, timeZone)}`;

/** "47%", "~47%" when estimated, "–" without a peak. */
export function peakText(window: FiveHourWindow): string {
  if (window.peak === undefined)
    return '–';
  return `${window.peakEstimated ? '~' : ''}${formatPercent(window.peak)}`;
}

/** Up to two project names, then "+n". */
export function projectsText(window: FiveHourWindow): string {
  const names = window.projects.map(p => p.name);
  if (names.length === 0)
    return '–';
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
}

/**
 * The Plans tab's estimate for a finished window of the compared weeks or of the week in progress, when it exceeds
 * the peak at the displayed precision. On the plan the window ran on like its peak, whatever the current plan is.
 */
export function uncappedSessionOf(planFit: PlanFitInput, window: FiveHourWindow): FitSession | undefined {
  if (window.inProgress || window.peak === undefined)
    return undefined;
  const fit = [...planFit.sessions, ...planFit.thisWeekSessions].find(s => s.start === window.start);
  if (!fit)
    return undefined;
  const demand = convertPercent(fit.demand, planFit.plan, fit.plan, 'fiveHour');
  const floor = convertPercent(fit.floor, planFit.plan, fit.plan, 'fiveHour');
  if (demand === undefined || floor === undefined)
    return undefined;
  return differs(demand, window.peak) ? { ...fit, demand, floor } : undefined;
}

/** Why a window's estimate (from `uncappedSessionOf`) is above its peak: how long the limit hid and since when. */
export function uncappedSessionTip(window: FiveHourWindow, fit: FitSession, plan: Plan, timeZone: string): string {
  const since = window.cappedAt === undefined ? '' : ` at ${formatTime(window.cappedAt, timeZone)}`;
  return `At least ${formatPercent(fit.floor)}${fit.plan === plan ? '' : ` of ${PLAN_LABELS[fit.plan]}`}: ${formatDuration(Math.round(fit.hiddenHours * HOUR_MS))} after the limit${since} were filled at ${fit.pace === 'own' ? 'this session\'s pace, slowed as your busiest sessions slow.' : 'your typical pace.'}`;
}

/** The windows that overlap any of the local `days` (a contiguous run, newest first), in the order given. */
export function windowsOnDays<T extends FiveHourSpan>(windows: readonly T[], days: readonly string[], timeZone: string): T[] {
  if (days.length === 0)
    return [];
  const from = startOfDay(days.at(-1)!, timeZone);
  const to = startOfDay(nextDay(days[0]!), timeZone);
  return windows.filter(w => Date.parse(w.end) > from && Date.parse(w.start) < to);
}
