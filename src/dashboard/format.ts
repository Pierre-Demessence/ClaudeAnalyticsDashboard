// The UI is in English, so dates and numbers follow one English locale rather
// than mixing with the browser's language.
const LOCALE = 'en-GB';

const percent = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
const percentFine = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 });
// narrowSymbol: en-GB writes "US$" otherwise.
const integer = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
const usd = new Intl.NumberFormat(LOCALE, { currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 2, style: 'currency' });
const usdShort = new Intl.NumberFormat(LOCALE, { currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 0, style: 'currency' });
const compact = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1, notation: 'compact' });
const compactFigures = new Intl.NumberFormat(LOCALE, { maximumSignificantDigits: 3, minimumSignificantDigits: 3, notation: 'compact' });
const figures = new Intl.NumberFormat(LOCALE, { maximumSignificantDigits: 3, notation: 'compact' });
const figuresCut = new Intl.NumberFormat(LOCALE, { maximumSignificantDigits: 3, notation: 'compact', roundingMode: 'trunc' });
const fullDate = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
const dateTime = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', hour: '2-digit', minute: '2-digit', month: 'short', weekday: 'short' });
const date = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });
const weekdayDate = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', weekday: 'short' });
const time = new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit' });
const localDay = new Intl.DateTimeFormat('en-CA');
const dayTime = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', hour: '2-digit', minute: '2-digit', month: 'short' });
const weekday = new Intl.DateTimeFormat(LOCALE, { weekday: 'short' });
const month = new Intl.DateTimeFormat(LOCALE, { month: 'short' });
const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: 'auto' });

export const formatPercent = (value: number) => `${percent.format(value)}%`;
/** A reading as stored, with at most one decimal: "22.6%", and "23%" for a whole one. */
export const formatReadingPercent = (value: number) => `${percentFine.format(value)}%`;
/**
 * A window's used share: whole, except from 99 to under 100, where it keeps one decimal rounded
 * down ("99.9%"), so a window that has not reached its limit never reads 100%.
 */
export function formatLimitPercent(value: number) {
  // The epsilon keeps a float like 99.6 * 10 = 995.9999… from losing a tenth.
  return value >= 99 && value < 100 ? formatReadingPercent(Math.floor(value * 10 + 1e-9) / 10) : formatPercent(value);
}
/** A daily share of a limit in running text: "12% a day", with one decimal under 10 ("3.4% a day"). */
export const formatPercentPerDay = (value: number) => `${(value < 10 ? percentFine : percent).format(value)}% a day`;
/** A room left per day rounded down to what `formatPercentPerDay` shows, so the advice errs on the safe side. */
export const floorPercentPerDay = (value: number) => (value < 10 ? Math.floor(value * 10) / 10 : Math.floor(value));
export const formatInteger = (value: number) => integer.format(value);
/** "1 day", "12 days". */
export const formatDayCount = (count: number) => (count === 1 ? '1 day' : `${count} days`);
export const formatUsd = (value: number) => usd.format(value);
/** Whole dollars in running text: "$46". */
export const formatDollars = (value: number) => `$${Math.round(value)}`;
/** Whole dollars, for axis ticks. */
export const formatUsdShort = (value: number) => usdShort.format(value);
/** A figure shown in API dollars in place of tokens: cents under $100 ("$14.80"), whole dollars from there ("$1,496"). */
export const formatUsdAmount = (value: number) => (value < 100 ? usd.format(value) : usdShort.format(value));
export const formatTokens = (value: number) => compact.format(value);
/** A headline token count, to three figures ("3.21m", "24.8m"); under a thousand, the number itself. */
export const formatTokenCount = (value: number) => (value < 1000 ? integer.format(value) : compactFigures.format(value));
/** A count of millions or more, in three figures at most: "1.58bn", "100m". Cut off where rounding would read as `goal`, not yet reached. */
export function formatFigureCount(value: number, goal?: number) {
  const rounded = figures.format(value);
  return goal !== undefined && value < goal && rounded === figures.format(goal) ? figuresCut.format(value) : rounded;
}
/** A local day (`YYYY-MM-DD`) with its year. */
export const formatFullDay = (day: string) => fullDate.format(new Date(`${day}T12:00:00`));
export const formatDateTime = (value: string | number) => dateTime.format(new Date(value));
/** "Fri 13 Nov", of an instant. */
export const formatWeekdayDate = (value: string | number) => weekdayDate.format(new Date(value));
/** `formatWeekdayDate`, `today` for an instant of the same local day as `now`. */
export const formatLastDay = (value: number, now: number, today = 'Today') => (localDay.format(value) === localDay.format(now) ? today : weekdayDate.format(value));
/** "4 Jan, 01:00". */
export const formatDayTime = (value: string | number) => dayTime.format(new Date(value));

/** "Fri". */
export const formatWeekday = (value: string | number) => weekday.format(new Date(value));

/** "Mon 17:27". */
export const formatWeekdayTime = (value: string | number) => `${weekday.format(new Date(value))} ${time.format(new Date(value))}`;

/** `2026-10-02` (a local day) or an ISO instant, as a short date. */
export function formatDay(value: string): string {
  return date.format(/^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value));
}

/** "Tue 17 Nov", of a local day. */
export const formatWeekdayDay = (day: string) => weekdayDate.format(new Date(`${day}T12:00:00`));

/** "Sept", of a local day. */
export const formatMonth = (day: string) => month.format(new Date(`${day}T12:00:00`));

/** "in 3 days", "5 minutes ago". */
export function formatRelative(value: string | number, now = Date.now()): string {
  const seconds = (new Date(value).getTime() - now) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [['day', 86_400], ['hour', 3_600], ['minute', 60]];
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size)
      return relative.format(Math.round(seconds / size), unit);
  }
  return relative.format(Math.round(seconds), 'second');
}

/** "in 4 h 12 min" under a day ahead, "in 2 d 23 h" beyond, otherwise like `formatRelative` (past). */
export function formatCountdown(value: string | number, now = Date.now()): string {
  const ms = new Date(value).getTime() - now;
  if (ms <= 0)
    return formatRelative(value, now);
  if (ms < 86_400_000)
    return `in ${formatDuration(ms)}`;
  const hours = Math.ceil(ms / 3_600_000);
  const days = Math.floor(hours / 24);
  return `in ${days} d${hours % 24 > 0 ? ` ${hours % 24} h` : ''}`;
}

/** "17:50" (local time). */
export const formatClock = (value: string | number) => time.format(new Date(value));

/** "today, 17:50" for an instant later today, otherwise "Fri 2 Oct, 09:00" (local time). */
export function formatResets(value: string | number, now = Date.now()): string {
  const at = new Date(value);
  const day = localDay.format(at) === localDay.format(new Date(now)) ? 'today' : weekdayDate.format(at);
  return `${day}, ${time.format(at)}`;
}

/** "2 h 10 min" or "45 min", rounded up so a countdown never reads "0 min" before its end. */
export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}
