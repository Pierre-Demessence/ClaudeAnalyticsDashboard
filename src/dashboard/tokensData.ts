/** Lowest share the cache chart's scale reaches (0–1): the scale is zoomed on the top, since a good day sits near 90%. */
export const CACHE_SCALE_LOW = 0.5;
/** Shares labelled on the cache chart's scale, bottom to top; the fixed reference is the 90% one. */
export const CACHE_TICKS = [0.5, 0.75, 0.9, 1];

/** Most buckets the cache chart's axis labels by their day number alone; beyond that, or for weeks, a label is a date and fewer fit. */
const MAX_DAY_NUMBERS = 14;
const MAX_DATES = 7;

/** Whether the cache chart's axis prints each bucket's day number (a short run of days) instead of dates. */
export const usesDayNumbers = (count: number, bucket: 'day' | 'week') => bucket === 'day' && count <= MAX_DAY_NUMBERS;

/** Where a share stands on the cache chart, in % from its top: 0 at 100%, 100 at the scale's low end; a share below the scale sits on its floor. */
export const cacheTop = (share: number) => (1 - (Math.min(1, Math.max(CACHE_SCALE_LOW, share)) - CACHE_SCALE_LOW) / (1 - CACHE_SCALE_LOW)) * 100;

/** How many buckets apart the axis prints a label: every one of a short run of days, else enough to leave about 7 dates. */
export const labelStep = (count: number, bucket: 'day' | 'week') => (usesDayNumbers(count, bucket) ? 1 : Math.ceil(count / MAX_DATES));

/** Messages of the cost-per-message chart: the bar of a bin, as a log scale so a single outlier stays visible next to thousands of cheap messages. */
export const logHeight = (count: number, max: number) => (count > 0 ? Math.max(2, Math.log10(count + 1) / Math.log10(max + 1) * 100) : 0);
