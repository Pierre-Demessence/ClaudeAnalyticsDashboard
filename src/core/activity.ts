import type { RecordIndex } from './recordIndex.ts';
import type { UsageRecord } from './types.ts';

import { createRecordIndex } from './recordIndex.ts';
import { compareVersions } from './versions.ts';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** When the usage happens. */
export interface Activity {
  /** Local days, within the usage chart, on which the highest Claude Code version seen rose. */
  upgrades: { day: string; version: string }[];
}

export interface ActivityInput {
  /** First local day of the usage chart. */
  chartFrom: string;
  /** Last local day of the usage chart; open by default. */
  chartTo?: string;
  /** The records sorted and priced once, when the caller has them: `records` is then not read. */
  index?: RecordIndex;
  records: readonly UsageRecord[];
  timeZone: string;
}

const localTimes = new Map<string, (ms: number) => { day: string; hour: number; weekday: number }>();

/**
 * Local day, weekday (Monday = 0) and hour of an instant, memoized per 15-minute slot and time zone: a range's
 * queries and its upgrades read the same slots.
 */
export function localTimeOf(timeZone: string): (ms: number) => { day: string; hour: number; weekday: number } {
  let lookup = localTimes.get(timeZone);
  if (lookup)
    return lookup;
  const format = new Intl.DateTimeFormat('en-US', { day: '2-digit', hour: '2-digit', hourCycle: 'h23', month: '2-digit', timeZone, weekday: 'short', year: 'numeric' });
  // Every time zone offset is a multiple of 15 minutes, so a slot never straddles a local hour.
  const slots = new Map<number, { day: string; hour: number; weekday: number }>();
  lookup = (ms) => {
    const slot = Math.floor(ms / 900_000);
    let local = slots.get(slot);
    if (!local) {
      const parts = format.formatToParts(ms);
      const part = (type: string) => parts.find(p => p.type === type)!.value;
      local = { day: `${part('year')}-${part('month')}-${part('day')}`, hour: Number(part('hour')), weekday: WEEKDAYS.indexOf(part('weekday')) };
      slots.set(slot, local);
    }
    return local;
  };
  localTimes.set(timeZone, lookup);
  return lookup;
}

interface VersionChange { time: number; version: string }

/** The version changes of an index depend on its records only, so a build in any time zone shares them. */
const versionChanges = new WeakMap<RecordIndex, VersionChange[]>();

function versionChangesOf(index: RecordIndex): VersionChange[] {
  const kept = versionChanges.get(index);
  if (kept)
    return kept;
  const changes: VersionChange[] = [];
  let highest: string | undefined;
  // Versions known to be below the highest so far, so a message of an older install is not compared again.
  const lower = new Set<string>();
  for (const record of index.records) {
    const version = record.version;
    // Most messages carry the version already highest: nothing to compare.
    if (!version || version === highest || lower.has(version))
      continue;
    const against = highest ? compareVersions(version, highest) : Infinity;
    // A version that is no higher stays out, also one that does not compare (not numeric); only a lower one is remembered.
    if (!(against > 0)) {
      if (against <= 0)
        lower.add(version);
      continue;
    }
    if (highest) {
      changes.push({ time: Date.parse(record.ts), version });
      lower.add(highest);
    }
    highest = version;
  }
  versionChanges.set(index, changes);
  return changes;
}

function upgradesOf(index: RecordIndex, localTime: ReturnType<typeof localTimeOf>, chartFrom: string, chartTo: string): Activity['upgrades'] {
  const byDay = new Map<string, string>();
  for (const { time, version } of versionChangesOf(index))
    byDay.set(localTime(time).day, version);
  return [...byDay].filter(([day]) => day >= chartFrom && day <= chartTo).map(([day, version]) => ({ day, version }));
}

/** The Claude Code upgrades. */
export function buildActivity({ chartFrom, chartTo = '9999-12-31', index: given, records, timeZone }: ActivityInput): Activity {
  const index = given ?? createRecordIndex(records);
  return { upgrades: upgradesOf(index, localTimeOf(timeZone), chartFrom, chartTo) };
}
