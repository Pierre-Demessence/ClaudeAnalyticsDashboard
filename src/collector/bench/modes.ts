import type { UsageRecord } from '../../core/types.ts';

/**
 * What the bench times a build in: `new data` is every record read again (a server start),
 * `after a write` the newest month's records replaced and the rest kept (a collector run),
 * `kept` the same array again (a page load or widget poll between runs).
 */
export const MODES = ['new data', 'after a write', 'kept'] as const;
export type Mode = typeof MODES[number];

/** Every record as a new object, as a build of freshly read messages gets them. */
export function copyRecords(records: readonly UsageRecord[]): UsageRecord[] {
  return records.map(record => ({ ...record }));
}

/**
 * The array a collector run leaves: the records of the newest UTC month replaced by copies,
 * every other record the same object in the same place.
 */
export function afterWrite(records: readonly UsageRecord[]): UsageRecord[] {
  const times = records.map(record => Date.parse(record.ts));
  let newest = -Infinity;
  for (const ms of times) {
    if (ms > newest)
      newest = ms;
  }
  const date = new Date(newest);
  const monthStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  return records.map((record, i) => times[i]! >= monthStart ? { ...record } : record);
}

/**
 * The names of the builds whose results are not the same in every mode, compared as JSON:
 * the modes only change how long a build takes.
 */
export function differingBuilds(builds: Record<string, Record<Mode, unknown>>): string[] {
  return Object.entries(builds)
    .filter(([, results]) => new Set(MODES.map(mode => JSON.stringify(results[mode]))).size > 1)
    .map(([name]) => name);
}
