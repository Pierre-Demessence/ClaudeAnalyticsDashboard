import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { SessionInfo, UsageRecord } from './types.ts';

import { IDLE_GAP_MS } from './activeTime.ts';
import { dayKey } from './aggregate.ts';
import { sessionProjects } from './breakdown.ts';
import { weekBucketer, weekValidUntil } from './weekWindows.ts';

/** What a row adds up. `conversations` and `activeMs` are the ones that are not a plain sum over calls. */
export type Measure = 'activeMs' | 'cacheRead' | 'cacheWrite' | 'calls' | 'conversations' | 'cost' | 'input' | 'output';

/** What a call is told apart by; each call has one value of each. */
export type Dimension = 'branch' | 'conversation' | 'entrypoint' | 'model' | 'project' | 'version';

export type Grain = 'day' | 'week';

export interface UsageQuery {
  /** One row per value of this dimension; none gives one row per bucket. */
  by?: Dimension;
  /** One row per day or weekly window; none puts the whole range in one row per value. */
  grain?: Grain;
  measures: readonly Measure[];
}

/**
 * Keys of the values to keep. Values of one kind match any of them, kinds combine; an absent or empty kind
 * keeps everything. A branch key names a branch of one project.
 */
export interface UsageFilter {
  branches?: readonly string[];
  models?: readonly string[];
  projects?: readonly string[];
}

/** What the grains and the names need besides the records. */
export interface QueryContext {
  /** Weekly reset times seen in readings, sorted. */
  resets: readonly number[];
  timeZone: string;
  titles: Readonly<Record<string, SessionInfo>>;
}

/**
 * One answer row. Only the measures asked are present. `key` is `''` for a call without the dimension's value.
 * The names are those the dimension shows, never part of the key.
 */
export interface UsageQueryRow extends Partial<Record<Measure, number>> {
  /** Day (`YYYY-MM-DD`) or the weekly window's start; absent without a grain. */
  bucket?: string;
  /** The value of the dimension: a model, entrypoint or version as it is, or a key (`textKey`) of a project or branch, or a conversation's session id. */
  key?: string;
  /** A project's, a branch's or a conversation's title; absent when it has none. */
  name?: string;
  /** A project's path. */
  path?: string;
  /** The project a branch or a conversation belongs to. */
  projectName?: string;
  projectPath?: string;
}

/**
 * A short key for a text, a 53-bit hash in base 36 (1 to 11 characters of `0-9a-z`): the same text always gives
 * the same key, and the key holds none of it. Pure, so the browser can use it. Two texts colliding would merge
 * two rows, which is negligible at hundreds of values.
 */
export function textKey(text: string): string {
  let h1 = 0xDEADBEEF;
  let h2 = 0x41C6CE57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// A project's path and a branch of it are hashed once, not per call.
const projectKeys = new Map<string, string>();
const branchKeys = new Map<string, Map<string, string>>();

function projectKey(path: string): string {
  let key = projectKeys.get(path);
  if (key === undefined) {
    key = textKey(path);
    projectKeys.set(path, key);
  }
  return key;
}

function branchKey(path: string, branch: string): string {
  let ofProject = branchKeys.get(path);
  if (!ofProject) {
    ofProject = new Map();
    branchKeys.set(path, ofProject);
  }
  let key = ofProject.get(branch);
  if (key === undefined) {
    key = textKey(`${path}\0${branch}`);
    ofProject.set(branch, key);
  }
  return key;
}

/** A row being filled, with what its non-sum measures need. */
interface Accumulator {
  row: UsageQueryRow;
  sessions?: Set<string>;
}

const compare = (a: string | undefined, b: string | undefined) => (a ?? '').localeCompare(b ?? '');

/**
 * The calls of the index with `from <= ts < to` that match the filter, summed per `query`: per value of its
 * dimension, per bucket of its grain, or both. Reads `times` and `costs` by position, and looks a bucket up once
 * for the span it is valid for, not per call. Rows come sorted by bucket, then key.
 */
export function runQuery(index: RecordIndex, range: Range, query: UsageQuery, filter: UsageFilter | undefined, ctx: QueryContext): UsageQueryRow[] {
  const { by, grain } = query;
  const asked = new Set(query.measures);
  const [wantActive, wantCacheRead, wantCacheWrite, wantCalls, wantCost, wantInput, wantOutput] = (['activeMs', 'cacheRead', 'cacheWrite', 'calls', 'cost', 'input', 'output'] as const).map(measure => asked.has(measure));
  const projectFor = sessionProjects(index);

  const keyOf: ((record: UsageRecord) => string) | undefined = by && {
    branch: (record: UsageRecord) => (record.gitBranch ? branchKey(projectFor(record).path, record.gitBranch) : ''),
    conversation: (record: UsageRecord) => record.sessionId ?? '',
    entrypoint: (record: UsageRecord) => record.entrypoint ?? '',
    model: (record: UsageRecord) => record.model,
    project: (record: UsageRecord) => projectKey(projectFor(record).path),
    version: (record: UsageRecord) => record.version ?? '',
  }[by];

  const names = (record: UsageRecord, key: string): Partial<UsageQueryRow> => {
    if (by === 'project') {
      const { name, path } = projectFor(record);
      return { name, path };
    }
    if (!key || (by !== 'branch' && by !== 'conversation'))
      return {};
    const { name: projectName, path: projectPath } = projectFor(record);
    if (by === 'branch')
      return { name: record.gitBranch, projectName, projectPath };
    const title = ctx.titles[key]?.title;
    return title === undefined ? { projectName, projectPath } : { name: title, projectName, projectPath };
  };

  const models = filter?.models?.length ? new Set(filter.models) : undefined;
  const projects = filter?.projects?.length ? new Set(filter.projects) : undefined;
  const branches = filter?.branches?.length ? new Set(filter.branches) : undefined;
  const matches = models || projects || branches
    ? (record: UsageRecord) => (!models || models.has(record.model))
      && (!projects || projects.has(projectKey(projectFor(record).path)))
      && (!branches || branches.has(record.gitBranch ? branchKey(projectFor(record).path, record.gitBranch) : ''))
    : undefined;

  const bucketOf = grain === 'day' ? (ms: number) => dayKey(ms, ctx.timeZone) : grain === 'week' ? weekBucketer(ctx.resets, ctx.timeZone) : undefined;
  const validUntil = grain === 'week' ? (ms: number) => weekValidUntil(ms, ctx.resets) : (ms: number) => ms + 1;

  const rows = new Map<string, Accumulator>();
  // The previous matching call of each value, for the gaps of `activeMs`.
  const lastOf = new Map<string, number>();
  let runEnd = bucketOf ? -Infinity : Infinity;
  let runBucket: string | undefined;
  let run = new Map<string, Accumulator>();
  let lastKey: string | undefined;
  let lastAccumulator: Accumulator | undefined;
  for (let i = index.lowerBound(range.from), end = range.to <= range.from ? 0 : index.lowerBound(range.to); i < end; i++) {
    const record = index.records[i]!;
    if (matches && !matches(record))
      continue;
    const ms = index.times[i]!;
    if (bucketOf && ms >= runEnd) {
      const bucket = bucketOf(ms);
      runEnd = validUntil(ms);
      if (bucket !== runBucket) {
        runBucket = bucket;
        run = new Map();
        lastKey = undefined;
      }
    }
    const key = keyOf ? keyOf(record) : '';
    // Neighbours mostly share a value.
    let accumulator = key === lastKey ? lastAccumulator : run.get(key);
    if (!accumulator) {
      const id = `${runBucket ?? ''}\u0000${key}`;
      accumulator = rows.get(id);
      if (!accumulator) {
        const row: UsageQueryRow = { ...(runBucket === undefined ? {} : { bucket: runBucket }), ...(by ? { key, ...names(record, key) } : {}) };
        for (const measure of asked)
          row[measure] = 0;
        accumulator = { row, sessions: asked.has('conversations') ? new Set() : undefined };
        rows.set(id, accumulator);
      }
      run.set(key, accumulator);
    }
    lastKey = key;
    lastAccumulator = accumulator;

    const { row } = accumulator;
    if (wantCost)
      row.cost! += index.costs[i]!;
    if (wantInput)
      row.input! += record.input;
    if (wantOutput)
      row.output! += record.output;
    if (wantCacheWrite)
      row.cacheWrite! += record.cacheWrite5m + record.cacheWrite1h;
    if (wantCacheRead)
      row.cacheRead! += record.cacheRead;
    if (wantCalls)
      row.calls!++;
    if (record.sessionId)
      accumulator.sessions?.add(record.sessionId);
    if (wantActive) {
      const previous = lastOf.get(key);
      if (previous !== undefined && ms - previous <= IDLE_GAP_MS)
        row.activeMs! += ms - previous;
      lastOf.set(key, ms);
    }
  }

  return [...rows.values()]
    .map(({ row, sessions }) => {
      if (sessions)
        row.conversations = sessions.size;
      return row;
    })
    .sort((a, b) => compare(a.bucket, b.bucket) || compare(a.key, b.key));
}
