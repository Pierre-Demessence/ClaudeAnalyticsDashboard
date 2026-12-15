/**
 * Unpacks a friend's `cca-share-<id>.json.gz` (from `share-export.mts`) into a new data dir, so the
 * backtest runs on it with `CCA_DATA_DIR`. Refuses a folder that holds anything: it must never write
 * over a real history. Never run `npm run dev` or `collect` on it: the collector would add the
 * maintainer's own transcripts to the friend's data.
 */
import type { Buffer } from 'node:buffer';

import { mkdir, readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import process from 'node:process';
import { gunzipSync } from 'node:zlib';

import type { ShareBundle } from './share-export.mts';

import { DEFAULT_SETTINGS, Store } from '../src/collector/store.ts';
import { SHARE_FORMAT } from './share-export.mts';

export function parseBundle(bytes: Buffer): ShareBundle {
  const text = bytes[0] === 0x1F && bytes[1] === 0x8B ? gunzipSync(bytes).toString('utf8') : bytes.toString('utf8');
  const bundle = JSON.parse(text) as ShareBundle;
  if (bundle.format !== SHARE_FORMAT)
    throw new Error(`Unknown share format ${String(bundle.format)}; this script reads format ${SHARE_FORMAT}.`);
  // The time zone goes into the commands printed for the maintainer to paste, and a record's
  // month into a file name: a crafted `ts` such as `/../../` would write outside the folder.
  const lists = [bundle.records, bundle.events, bundle.snapshots];
  const valid = lists.every(list => Array.isArray(list) && list.every(item => typeof item?.ts === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(item.ts)))
    && bundle.records.every(record => typeof record.key === 'string') && bundle.events.every(event => typeof event.key === 'string')
    && Array.isArray(bundle.settings?.planHistory) && typeof bundle.timeZone === 'string' && /^[\w+\-/]+$/.test(bundle.timeZone);
  if (!valid)
    throw new Error('Not a valid share file.');
  return bundle;
}

export async function writeBundle(bundle: ShareBundle, dir: string): Promise<void> {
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
}

async function main(): Promise<void> {
  const [file, target] = process.argv.slice(2);
  if (!file || !target)
    throw new Error('Usage: npm run share:import -- <cca-share file> <new folder>');
  const dir = resolve(target);
  const bundle = parseBundle(await readFile(file));
  await writeBundle(bundle, dir);
  console.log(`Wrote ${bundle.records.length} messages and ${bundle.snapshots.length} readings to ${dir}`);
  console.log(`The sender's time zone is ${bundle.timeZone}. Run the backtest in it:`);
  // PowerShell keeps `$env:` changes for the session: unset them, or a later `npm run dev` would collect into this folder.
  console.log(`  PowerShell: try { $env:TZ = '${bundle.timeZone}'; $env:CCA_DATA_DIR = '${dir.replaceAll('\'', '\'\'')}'; npm run backtest } finally { Remove-Item Env:TZ, Env:CCA_DATA_DIR }`);
  console.log(`  sh:         TZ='${bundle.timeZone}' CCA_DATA_DIR='${dir.replaceAll('\'', '\'\\\'\'')}' npm run backtest`);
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
