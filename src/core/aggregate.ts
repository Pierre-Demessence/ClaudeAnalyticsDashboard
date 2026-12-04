import type { RecordIndex } from './recordIndex.ts';
import type { UsageRecord } from './types.ts';

import { messageCost } from './pricing.ts';
import { createRecordIndex } from './recordIndex.ts';

export interface UsageRow {
  bucket: string;
  cacheRead: number;
  cacheWrite: number;
  cost: number;
  input: number;
  messages: number;
  model: string;
  output: number;
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

// Every real time zone changes date only on a 15-minute boundary (offsets such
// as +5:30, +5:45 and Lord Howe's 30-minute DST shift are multiples of 15
// minutes), so one result serves a whole 15-minute slot. Grows by about 96
// entries per day of history per zone.
const SLOT_MS = 900_000;
const daySlots = new Map<string, Map<number, string>>();

/** `YYYY-MM-DD` of an instant in a time zone. */
export function dayKey(ms: number, timeZone: string): string {
  let slots = daySlots.get(timeZone);
  if (!slots) {
    slots = new Map();
    daySlots.set(timeZone, slots);
  }
  const slot = Math.floor(ms / SLOT_MS);
  let day = slots.get(slot);
  if (day === undefined) {
    let format = dayFormats.get(timeZone);
    if (!format) {
      // en-CA formats dates as YYYY-MM-DD.
      format = new Intl.DateTimeFormat('en-CA', { day: '2-digit', month: '2-digit', timeZone, year: 'numeric' });
      dayFormats.set(timeZone, format);
    }
    day = format.format(ms);
    slots.set(slot, day);
  }
  return day;
}

/** First instant of a local day (`YYYY-MM-DD`) in a time zone. */
export function startOfDay(day: string, timeZone: string): number {
  const utcMidnight = Date.parse(`${day}T00:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-CA', { day: '2-digit', hour: '2-digit', hourCycle: 'h23', minute: '2-digit', month: '2-digit', timeZone, year: 'numeric' }).formatToParts(utcMidnight);
  const part = (type: string) => parts.find(p => p.type === type)!.value;
  const wallClock = Date.parse(`${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:00Z`);
  return utcMidnight - (wallClock - utcMidnight);
}

/** Totals per (bucket, model), sorted by bucket then model. */
export function aggregate(records: readonly UsageRecord[], bucketOf: (ms: number) => string): UsageRow[] {
  const rows = new Map<string, UsageRow>();
  for (const record of records) {
    const bucket = bucketOf(Date.parse(record.ts));
    const id = `${bucket}\u0000${record.model}`;
    let row = rows.get(id);
    if (!row) {
      row = { bucket, cacheRead: 0, cacheWrite: 0, cost: 0, input: 0, messages: 0, model: record.model, output: 0 };
      rows.set(id, row);
    }
    row.cost += messageCost(record).cost;
    row.input += record.input;
    row.output += record.output;
    row.cacheWrite += record.cacheWrite5m + record.cacheWrite1h;
    row.cacheRead += record.cacheRead;
    row.messages++;
  }
  return [...rows.values()].sort((a, b) => a.bucket.localeCompare(b.bucket) || a.model.localeCompare(b.model));
}

/**
 * `aggregate` over the records of an index with `from <= ts < to`, reading their costs from it. A bucket
 * known to hold every record until `validUntil(ms)` is looked up once for the run, not per record.
 */
export function aggregateIndexed(index: RecordIndex, from: number, to: number, bucketOf: (ms: number) => string, validUntil: (ms: number) => number = ms => ms + 1): UsageRow[] {
  const rows = new Map<string, UsageRow>();
  let runEnd = -Infinity;
  let runBucket = '';
  let lastModel: string | undefined;
  let lastRow: UsageRow | undefined;
  let run = new Map<string, UsageRow>();
  for (let i = index.lowerBound(from), end = to <= from ? 0 : index.lowerBound(to); i < end; i++) {
    const ms = index.times[i]!;
    if (ms >= runEnd) {
      const bucket = bucketOf(ms);
      runEnd = validUntil(ms);
      if (bucket !== runBucket) {
        runBucket = bucket;
        run = new Map();
        lastModel = undefined;
      }
    }
    const record = index.records[i]!;
    // Neighbours mostly share a model.
    let row = record.model === lastModel ? lastRow : run.get(record.model);
    if (!row) {
      const id = `${runBucket}\u0000${record.model}`;
      row = rows.get(id);
      if (!row) {
        row = { bucket: runBucket, cacheRead: 0, cacheWrite: 0, cost: 0, input: 0, messages: 0, model: record.model, output: 0 };
        rows.set(id, row);
      }
      run.set(record.model, row);
    }
    lastModel = record.model;
    lastRow = row;
    row.cost += index.costs[i]!;
    row.input += record.input;
    row.output += record.output;
    row.cacheWrite += record.cacheWrite5m + record.cacheWrite1h;
    row.cacheRead += record.cacheRead;
    row.messages++;
  }
  return [...rows.values()].sort((a, b) => a.bucket.localeCompare(b.bucket) || a.model.localeCompare(b.model));
}

/** Returns a function giving the total cost of records with `from <= ts < to`. */
export function createCostIndex(records: readonly UsageRecord[]): (from: number, to: number) => number {
  return createRecordIndex(records).costBetween;
}

/** Cost per local day from `fromDay` to `toDay` inclusive, zero-filled. */
export function dailyCostSeries(records: readonly UsageRecord[], timeZone: string, fromDay: string, toDay: string): { day: string; cost: number }[] {
  const totals = new Map<string, number>();
  for (const record of records) {
    const day = dayKey(Date.parse(record.ts), timeZone);
    totals.set(day, (totals.get(day) ?? 0) + messageCost(record).cost);
  }
  return zeroFilled(totals, fromDay, toDay);
}

/**
 * `dailyCostSeries` over the records of an index with `from <= ts < to`; the days `fromDay` to
 * `toDay` count whichever records are in that span.
 */
export function dailyCostSeriesIndexed(index: RecordIndex, from: number, to: number, timeZone: string, fromDay: string, toDay: string): { day: string; cost: number }[] {
  const totals = new Map<string, number>();
  for (let i = index.lowerBound(from), end = to <= from ? 0 : index.lowerBound(to); i < end; i++) {
    const day = dayKey(index.times[i]!, timeZone);
    totals.set(day, (totals.get(day) ?? 0) + index.costs[i]!);
  }
  return zeroFilled(totals, fromDay, toDay);
}

function zeroFilled(totals: ReadonlyMap<string, number>, fromDay: string, toDay: string): { day: string; cost: number }[] {
  const series: { day: string; cost: number }[] = [];
  // Step through calendar days at UTC noon so DST never skips or repeats a day.
  for (let ms = Date.parse(`${fromDay}T12:00:00Z`); ; ms += 86_400_000) {
    const day = new Date(ms).toISOString().slice(0, 10);
    if (day > toDay)
      break;
    series.push({ cost: totals.get(day) ?? 0, day });
  }
  return series;
}
