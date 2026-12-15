/**
 * Exports what the forecasts learn from, without names, for a friend to send to the maintainer:
 * `node share-export.mts` reads the data dir (`CCA_DATA_DIR` or `~/.claude-code-analytics`) and
 * writes one `cca-share-<id>.json.gz` in the current folder. Self-contained on purpose: it is sent
 * as a single file and runs on Node 22.18 or later, with nothing else installed. Read-only on the data dir.
 */
import { randomBytes } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import process from 'node:process';
import { gzipSync } from 'node:zlib';

import type { ApiEvent, PlanPeriod, Snapshot, UsageRecord } from '../src/core/types.ts';

/** Bumped when the bundle's shape changes, so the import can refuse one it does not know. */
export const SHARE_FORMAT = 1;

/**
 * A message without anything that names the user's work: its project, conversation and subagent
 * are labels, the same label for the same original within one bundle.
 */
export type SharedRecord = Pick<UsageRecord, 'agentId' | 'cacheRead' | 'cacheWrite1h' | 'cacheWrite5m' | 'effort' | 'entrypoint' | 'input' | 'key' | 'model' | 'output' | 'project' | 'sessionId' | 'sidechain' | 'speed' | 'thinking' | 'ts' | 'version'>;

export interface ShareBundle {
  events: ApiEvent[];
  format: number;
  records: SharedRecord[];
  settings: { limitThreshold?: number; planHistory: PlanPeriod[]; weekLimitThreshold?: number };
  snapshots: Snapshot[];
  /** The first day of the subscription's month, as an ISO timestamp. */
  subscriptionStartedAt?: string;
  /** The sender's IANA time zone: the forecasts learn the hours of the day in it. */
  timeZone: string;
}

/** The raw files the bundle is built from, parsed. */
export interface DataDirContents {
  events: ApiEvent[];
  records: UsageRecord[];
  settings: Record<string, unknown>;
  snapshots: Snapshot[];
  status: Record<string, unknown>;
}

/** Hands out `<prefix>1`, `<prefix>2`, … in order of first sight. */
function labeler(prefix: string): (value: string | undefined) => string | undefined {
  const labels = new Map<string, string>();
  return (value) => {
    if (value === undefined)
      return undefined;
    let label = labels.get(value);
    if (!label) {
      label = `${prefix}${labels.size + 1}`;
      labels.set(value, label);
    }
    return label;
  };
}

/** Copies only the listed keys that are set: anything else a file holds stays out of the bundle. */
function pick<T extends object, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
  const result = {} as Pick<T, K>;
  for (const key of keys) {
    if (source[key] !== undefined)
      result[key] = source[key];
  }
  return result;
}

const RECORD_KEYS = ['cacheRead', 'cacheWrite1h', 'cacheWrite5m', 'effort', 'entrypoint', 'input', 'model', 'output', 'sidechain', 'speed', 'thinking', 'ts', 'version'] as const;
const SNAPSHOT_KEYS = ['claudeCodeShare', 'fiveHour', 'fiveHourResetsAt', 'rateLimitTier', 'source', 'subscriptionType', 'ts', 'weekly', 'weeklyResetsAt'] as const;

/**
 * Model names, versions and tiers are Anthropic's own short names, but a gateway can put anything
 * there (a cloud ARN holds an account id): a value of another shape becomes `other`.
 */
const NAME_SHAPE = /^[\w .\-[\]<>]{1,80}$/;

function cleanNames<T extends object>(value: T, keys: readonly (keyof T)[]): T {
  for (const key of keys) {
    const name = value[key];
    if (typeof name === 'string' && !NAME_SHAPE.test(name))
      (value[key] as string) = 'other';
  }
  return value;
}

function monthStart(iso: unknown): string | undefined {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}/.test(iso))
    return undefined;
  return `${iso.slice(0, 7)}-01T00:00:00.000Z`;
}

export function buildBundle(contents: DataDirContents, timeZone: string): ShareBundle {
  const project = labeler('p');
  const session = labeler('s');
  const agent = labeler('a');
  const message = labeler('m');
  const event = labeler('e');

  const records = [...contents.records]
    .sort((a, b) => a.ts.localeCompare(b.ts))
    .map((record): SharedRecord => {
      const shared: SharedRecord = cleanNames({ ...pick(record, RECORD_KEYS), key: message(record.key)!, project: project(record.project)! }, ['effort', 'entrypoint', 'model', 'version']);
      if (record.sessionId !== undefined)
        shared.sessionId = session(record.sessionId);
      if (record.agentId !== undefined)
        shared.agentId = agent(record.agentId);
      return shared;
    });

  const events = contents.events.map((source) => {
    const shared: ApiEvent = cleanNames({ ...pick(source, ['kind', 'limitType', 'resetsAt', 'ts'] as const), key: event(source.key)! }, ['limitType']);
    if (source.sessionId !== undefined)
      shared.sessionId = session(source.sessionId);
    return shared;
  });

  const snapshots = contents.snapshots.map((source) => {
    const shared: Snapshot = cleanNames(pick(source, SNAPSHOT_KEYS), ['rateLimitTier', 'subscriptionType']);
    if (source.modelCaps)
      shared.modelCaps = source.modelCaps.map(cap => cleanNames(pick(cap, ['allowance', 'model', 'percent'] as const), ['model']));
    return shared;
  });

  const planHistory = Array.isArray(contents.settings.planHistory)
    ? (contents.settings.planHistory as PlanPeriod[]).map(period => pick(period, ['from', 'plan', 'source'] as const))
    : [];
  const threshold = (key: string) => typeof contents.settings[key] === 'number' ? contents.settings[key] : undefined;

  const bundle: ShareBundle = {
    events,
    format: SHARE_FORMAT,
    records,
    settings: { planHistory },
    snapshots,
    timeZone,
  };
  const limitThreshold = threshold('limitThreshold');
  const weekLimitThreshold = threshold('weekLimitThreshold');
  if (limitThreshold !== undefined)
    bundle.settings.limitThreshold = limitThreshold;
  if (weekLimitThreshold !== undefined)
    bundle.settings.weekLimitThreshold = weekLimitThreshold;
  const subscriptionStartedAt = monthStart(contents.status.subscriptionStartedAt);
  if (subscriptionStartedAt)
    bundle.subscriptionStartedAt = subscriptionStartedAt;
  return bundle;
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return undefined;
    throw error;
  }
}

/** A torn last line (a crash mid-append) is skipped, as the collector does. */
function parseLines<T>(text: string | undefined): T[] {
  const values: T[] = [];
  for (const line of (text ?? '').split('\n')) {
    try {
      if (line.trim())
        values.push(JSON.parse(line) as T);
    }
    catch {}
  }
  return values;
}

export async function readDataDir(dir: string): Promise<DataDirContents> {
  const files = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT')
      throw new Error(`No dashboard data found at ${dir}. If it keeps its data elsewhere, set CCA_DATA_DIR to that folder and run this again.`);
    throw error;
  });
  const names = files.filter(name => /^messages-\d{4}-\d{2}\.jsonl$/.test(name)).sort();
  const byKey = new Map<string, UsageRecord>();
  for (const name of names) {
    for (const record of parseLines<UsageRecord>(await readText(join(dir, name))))
      byKey.set(record.key, record);
  }
  const json = async (name: string) => JSON.parse(await readText(join(dir, name)) ?? '{}') as Record<string, unknown>;
  return {
    events: parseLines<ApiEvent>(await readText(join(dir, 'events.jsonl'))),
    records: [...byKey.values()],
    settings: await json('settings.json'),
    snapshots: parseLines<Snapshot>(await readText(join(dir, 'snapshots.jsonl'))),
    status: await json('status.json'),
  };
}

function day(iso: string | undefined): string {
  return iso ? iso.slice(0, 10) : 'none';
}

async function main(): Promise<void> {
  const dir = process.env.CCA_DATA_DIR ?? join(homedir(), '.claude-code-analytics');
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  const bundle = buildBundle(await readDataDir(dir), timeZone);
  if (bundle.records.length === 0)
    throw new Error(`No messages found in ${dir}: nothing to share. Open the dashboard once so it reads your Claude Code history, then run this again.`);
  const file = resolve(`cca-share-${randomBytes(4).toString('hex')}.json.gz`);
  await writeFile(file, gzipSync(JSON.stringify(bundle)));

  const plans = [...new Set(bundle.settings.planHistory.map(period => period.plan))];
  console.log(`Read ${dir}`);
  console.log(`Wrote ${file}`);
  console.log(`  Messages: ${bundle.records.length}, from ${day(bundle.records[0]?.ts)} to ${day(bundle.records.at(-1)?.ts)}`);
  console.log(`  Limit readings: ${bundle.snapshots.length}`);
  console.log(`  Plans: ${plans.length > 0 ? plans.join(', ') : 'none recorded'}`);
  console.log(`Included: when each message was sent (time zone ${timeZone}), its model, token counts, Claude Code version and client, your limit readings, plans and rate-limit events.`);
  console.log('Not included: project names, folders, branches, conversation titles, tool and skill names.');
  if (bundle.snapshots.length === 0)
    console.log('Warning: no limit readings. The forecasts cannot learn from this file without them.');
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
