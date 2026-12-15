/**
 * Adds a friend's `cca-share-<id>.json.gz` (from `share-export.mts`) to the collection of
 * everyone's data, `share-data/<name>/` (git-ignored): one data dir per person, which
 * `npm run backtest:shared` scores together. A person's folder is only ever replaced by a
 * newer import of theirs. Never run `npm run dev` or `collect` on one: the collector would
 * add the maintainer's own transcripts to the friend's data.
 */
import type { Buffer } from 'node:buffer';

import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { gunzipSync } from 'node:zlib';

import type { ShareBundle } from './share-export.mts';

import { DEFAULT_SETTINGS, Store } from '../src/collector/store.ts';
import { SHARE_FORMAT } from './share-export.mts';

/** The collection: one folder per person. */
export const SHARED_DIR = join(import.meta.dirname, '..', 'share-data');
/** Written last in a person's folder: it marks the folder as an import, which a newer one may replace. */
export const SHARE_INFO = 'share.json';

export interface ShareInfo {
  importedAt: string;
  /** The sender's IANA time zone, which their backtest runs in. */
  timeZone: string;
}

export interface Person {
  name: string;
  dir: string;
  timeZone: string;
}

export function parseBundle(bytes: Buffer): ShareBundle {
  const text = bytes[0] === 0x1F && bytes[1] === 0x8B ? gunzipSync(bytes).toString('utf8') : bytes.toString('utf8');
  const bundle = JSON.parse(text) as ShareBundle;
  if (bundle.format !== SHARE_FORMAT)
    throw new Error(`Unknown share format ${String(bundle.format)}; this script reads format ${SHARE_FORMAT}.`);
  // The time zone becomes the backtest's TZ, and a record's month goes into a file name:
  // a crafted `ts` such as `/../../` would write outside the folder.
  const lists = [bundle.records, bundle.events, bundle.snapshots];
  const valid = lists.every(list => Array.isArray(list) && list.every(item => typeof item?.ts === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(item.ts)))
    && bundle.records.every(record => typeof record.key === 'string') && bundle.events.every(event => typeof event.key === 'string')
    && Array.isArray(bundle.settings?.planHistory) && typeof bundle.timeZone === 'string' && /^[\w+\-/]+$/.test(bundle.timeZone);
  if (!valid)
    throw new Error('Not a valid share file.');
  return bundle;
}

export async function writeBundle(bundle: ShareBundle, dir: string, now = new Date()): Promise<void> {
  const existing = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT')
      return [];
    throw error;
  });
  if (existing.length > 0)
    throw new Error(`${dir} is not empty: pick a new folder.`);
  await mkdir(dir, { recursive: true });

  const store = new Store(dir);
  const records = new Map(bundle.records.map(record => [record.key, record]));
  await store.saveRecords(records, new Set(bundle.records.map(record => record.ts.slice(0, 7))));
  await store.saveEvents(new Map(bundle.events.map(event => [event.key, event])));
  for (const snapshot of bundle.snapshots)
    await store.appendSnapshot(snapshot);
  // Only what the export writes: the file must not turn on the endpoint or any other setting.
  const { limitThreshold, planHistory, weekLimitThreshold } = bundle.settings;
  await store.saveSettings({
    ...DEFAULT_SETTINGS,
    limitThreshold: limitThreshold ?? DEFAULT_SETTINGS.limitThreshold,
    planHistory,
    weekLimitThreshold: weekLimitThreshold ?? DEFAULT_SETTINGS.weekLimitThreshold,
  });
  await store.saveStatus(bundle.subscriptionStartedAt ? { subscriptionStartedAt: bundle.subscriptionStartedAt } : {});
  const info: ShareInfo = { importedAt: now.toISOString(), timeZone: bundle.timeZone };
  await writeFile(join(dir, SHARE_INFO), `${JSON.stringify(info, null, 2)}\n`);
}

/**
 * Writes the bundle as `<collection>/<name>/`, replacing an earlier import of that person. It is
 * written beside it first and the earlier one is moved aside, not deleted, until the new one is in
 * place, so a failure leaves the earlier one whole. Returns the person's folder.
 */
export async function importBundle(bundle: ShareBundle, collection: string, name: string, now = new Date()): Promise<string> {
  if (!/^[\w-]{1,40}$/.test(name))
    throw new Error(`"${name}" cannot name a folder: use letters, digits, - and _.`);
  await mkdir(collection, { recursive: true });
  const target = join(collection, name);
  const existing: string[] = await readdir(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT')
      return [];
    throw error;
  });
  if (existing.length > 0 && !existing.includes(SHARE_INFO))
    throw new Error(`${target} holds something other than an import: pick another name.`);

  const id = randomUUID();
  const temp = join(collection, `.${name}.${id}.tmp`);
  const old = existing.length > 0 ? join(collection, `.${name}.${id}.old`) : undefined;
  try {
    await writeBundle(bundle, temp, now);
  }
  catch (error) {
    await rm(temp, { force: true, recursive: true }).catch(() => {});
    throw error;
  }
  if (old)
    await rename(target, old);
  try {
    await rename(temp, target);
  }
  catch (error) {
    if (old)
      await rename(old, target);
    await rm(temp, { force: true, recursive: true }).catch(() => {});
    throw error;
  }
  // The new import is in place: a leftover old copy is only clutter, which `listPeople` skips.
  if (old)
    await rm(old, { force: true, recursive: true }).catch(() => {});
  return target;
}

/**
 * The people of the collection, by name. A folder without its `share.json` is not one; one whose
 * `share.json` is unreadable is listed in `skipped` rather than stopping everyone's run.
 */
export async function listPeople(collection: string): Promise<{ people: Person[]; skipped: string[] }> {
  const names = (await readdir(collection).catch(() => [])).filter(name => !name.startsWith('.')).sort();
  const people: Person[] = [];
  const skipped: string[] = [];
  for (const name of names) {
    const dir = join(collection, name);
    const text = await readFile(join(dir, SHARE_INFO), 'utf8').catch(() => undefined);
    if (text === undefined)
      continue;
    try {
      const { timeZone } = JSON.parse(text) as Partial<ShareInfo>;
      if (typeof timeZone !== 'string')
        throw new Error('no time zone');
      people.push({ name, dir, timeZone });
    }
    catch {
      skipped.push(name);
    }
  }
  return { people, skipped };
}

async function main(): Promise<void> {
  const [file, name] = process.argv.slice(2);
  if (!file || !name)
    throw new Error('Usage: npm run share:import -- <cca-share file> <name of the person>');
  const bundle = parseBundle(await readFile(file));
  const dir = await importBundle(bundle, SHARED_DIR, name);
  console.log(`Wrote ${bundle.records.length} messages and ${bundle.snapshots.length} readings to ${dir} (time zone ${bundle.timeZone}).`);
  console.log('Score everyone with: npm run backtest:shared');
}

if (import.meta.main) {
  try {
    await main();
  }
  catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
