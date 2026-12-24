import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { SessionInfo, UsageRecord } from './types.ts';

import { IDLE_GAP_MS } from './activeTime.ts';
import { localTimeOf } from './activity.ts';
import { dayKey } from './aggregate.ts';
import { sessionProjects, sessionSkills } from './breakdown.ts';
import { conversationTable } from './conversations.ts';
import { costParts } from './pricing.ts';
import { eachToolOutcome, hasQualityFields, userPrompt } from './quality.ts';
import { weekBucketer, weekValidUntil } from './weekWindows.ts';

/**
 * What a row adds up. `conversations`, `prompts`, `activeMs`, `activeDays`, `firstCall` and `lastCall` are the ones
 * that are not a plain sum over calls: `prompts` counts the distinct turns the user started (main-thread calls
 * without `auto`), `activeDays` the local days with a call, and `firstCall` and `lastCall` are times (ms).
 * `uncovered` counts the calls read without the quality fields, whose turns are unknown. The `cost…` kinds split
 * `cost` by token kind; the `subagent…` ones are the part of subagents' calls. `toolCalls` counts the tool calls of
 * every call; `toolResults` and `toolErrors`, the results back and the failed ones, only those of calls with the
 * quality fields, so that one over the other is a share of failures. `thinking` is the part of `output` spent thinking.
 */
export type Measure = 'activeDays' | 'activeMs' | 'cacheRead' | 'cacheWrite' | 'calls' | 'conversations' | 'cost' | 'costCacheRead' | 'costCacheWrite' | 'costInput' | 'costOutput' | 'firstCall' | 'input' | 'interrupted' | 'lastCall' | 'linesAdded' | 'linesRemoved' | 'output' | 'prompts' | 'subagentCost' | 'subagentTokens' | 'thinking' | 'toolCalls' | 'toolErrors' | 'toolResults' | 'uncovered';

/** What a call is told apart by; each call has one value of each. */
export type Dimension = 'agent' | 'branch' | 'conversation' | 'effort' | 'entrypoint' | 'model' | 'project' | 'skill' | 'version';

/**
 * The `agent` of a subagent's call whose type was not recorded; no type can be named so. The main agent's calls have
 * the key `''`, a subagent's its type.
 */
export const UNKNOWN_AGENT = '?';

/** `hour` is a local weekday and hour (`<weekday, Monday 0>-<HH>`), summed over every week of the range. */
export type Grain = 'day' | 'hour' | 'week';

export interface UsageQuery {
  /** One row per value of this dimension; none gives one row per bucket. */
  by?: Dimension;
  /** One row per day, weekday hour or weekly window; none puts the whole range in one row per value. */
  grain?: Grain;
  measures: readonly Measure[];
  /** A second dimension inside `by`: one row per pair of values, with the second in `splitKey`. Names stay those of `by`. */
  split?: Dimension;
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

/** The most values of one kind a request takes, and the longest one. */
export const MAX_FILTER_VALUES = 100;
export const MAX_FILTER_VALUE_LENGTH = 200;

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
  /** The branch most of a conversation's stored calls ran on, the range and the filters aside; absent when none ran on one. */
  branch?: string;
  /** Day (`YYYY-MM-DD`), weekday hour or the weekly window's start; absent without a grain. */
  bucket?: string;
  /** The value of the dimension: a model, entrypoint, skill (or slash command) or version as it is, or a key (`textKey`) of a project or branch, or a conversation's session id. */
  key?: string;
  /** The models of a conversation's calls summed here, sorted by id. */
  models?: string[];
  /** A project's, a branch's or a conversation's title; absent when it has none. */
  name?: string;
  /** A project's path. */
  path?: string;
  /** The project a branch or a conversation belongs to. */
  projectName?: string;
  projectPath?: string;
  /** The value of the second dimension, as `key` gives that of the first. */
  splitKey?: string;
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

/** The key of a project, by its path. */
export function projectKey(path: string): string {
  let key = projectKeys.get(path);
  if (key === undefined) {
    key = textKey(path);
    projectKeys.set(path, key);
  }
  return key;
}

/** The key of a branch of one project. */
export function branchKey(path: string, branch: string): string {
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
  days?: Set<string>;
  /** A conversation's models. */
  models?: Set<string>;
  prompts?: Set<string>;
  row: UsageQueryRow;
  sessions?: Set<string>;
}

const compare = (a: string | undefined, b: string | undefined) => (a ?? '').localeCompare(b ?? '');

/**
 * Positions in the index, in time order, of the calls with `from <= ts < to` that match the filter; undefined when
 * the filter keeps every call. Queries over one span and filter can share them.
 */
export function matchingCalls(index: RecordIndex, range: Range, filter: UsageFilter | undefined): number[] | undefined {
  const models = filter?.models?.length ? new Set(filter.models) : undefined;
  const projects = filter?.projects?.length ? new Set(filter.projects) : undefined;
  const branches = filter?.branches?.length ? new Set(filter.branches) : undefined;
  if (!models && !projects && !branches)
    return undefined;
  const projectFor = sessionProjects(index);
  const calls: number[] = [];
  for (let i = index.lowerBound(range.from), end = range.to <= range.from ? 0 : index.lowerBound(range.to); i < end; i++) {
    const record = index.records[i]!;
    if ((!models || models.has(record.model))
      && (!projects || projects.has(projectKey(projectFor(record).path)))
      && (!branches || branches.has(record.gitBranch ? branchKey(projectFor(record).path, record.gitBranch) : ''))) {
      calls.push(i);
    }
  }
  return calls;
}

/** Positions of the calls with `from <= ts < to` that match the filter, oldest first: `matchingCalls`, spelled out when the filter keeps every call. */
export function callsIn(index: RecordIndex, range: Range, filter: UsageFilter | undefined): number[] {
  const matched = matchingCalls(index, range, filter);
  if (matched)
    return matched;
  const start = index.lowerBound(range.from);
  const end = range.to <= range.from ? start : index.lowerBound(range.to);
  const positions = Array.from<number>({ length: end - start });
  for (let n = 0; n < positions.length; n++)
    positions[n] = start + n;
  return positions;
}

/**
 * The calls of the index with `from <= ts < to` that match the filter, summed per `query`: per value of its
 * dimension (and of its split), per bucket of its grain, or both. Reads `times` and `costs` by position, and looks
 * a bucket up once for the span it is valid for, not per call. `matched` is `matchingCalls` of the same span and
 * filter, when the caller already has it. Rows come sorted by bucket, then key, then split key.
 */
export function runQuery(index: RecordIndex, range: Range, query: UsageQuery, filter: UsageFilter | undefined, ctx: QueryContext, matched = matchingCalls(index, range, filter)): UsageQueryRow[] {
  const { by, grain, split } = query;
  const asked = new Set(query.measures);
  const [wantActive, wantCacheRead, wantCacheWrite, wantCalls, wantCost, wantInput, wantOutput, wantUncovered] = (['activeMs', 'cacheRead', 'cacheWrite', 'calls', 'cost', 'input', 'output', 'uncovered'] as const).map(measure => asked.has(measure));
  const [wantCostCacheRead, wantCostCacheWrite, wantCostInput, wantCostOutput] = (['costCacheRead', 'costCacheWrite', 'costInput', 'costOutput'] as const).map(measure => asked.has(measure));
  const wantParts = wantCostCacheRead || wantCostCacheWrite || wantCostInput || wantCostOutput;
  const [wantFirst, wantLast, wantSubagentCost, wantSubagentTokens] = (['firstCall', 'lastCall', 'subagentCost', 'subagentTokens'] as const).map(measure => asked.has(measure));
  const [wantInterrupted, wantLinesAdded, wantLinesRemoved, wantThinking] = (['interrupted', 'linesAdded', 'linesRemoved', 'thinking'] as const).map(measure => asked.has(measure));
  const [wantToolCalls, wantToolErrors, wantToolResults] = (['toolCalls', 'toolErrors', 'toolResults'] as const).map(measure => asked.has(measure));
  const projectFor = sessionProjects(index);
  const skillFor = sessionSkills(index);
  const conversations = by === 'conversation' ? conversationTable(index).sessions : undefined;

  const valueOf = (dimension: Dimension): ((record: UsageRecord) => string) => ({
    agent: (record: UsageRecord) => (record.sidechain ? record.agentType ?? UNKNOWN_AGENT : ''),
    branch: (record: UsageRecord) => (record.gitBranch ? branchKey(projectFor(record).path, record.gitBranch) : ''),
    conversation: (record: UsageRecord) => record.sessionId ?? '',
    effort: (record: UsageRecord) => record.effort ?? '',
    entrypoint: (record: UsageRecord) => record.entrypoint ?? '',
    model: (record: UsageRecord) => record.model,
    project: (record: UsageRecord) => projectKey(projectFor(record).path),
    skill: (record: UsageRecord) => skillFor(record) ?? '',
    version: (record: UsageRecord) => record.version ?? '',
  })[dimension];
  const keyOf = by && valueOf(by);
  const splitOf = split && valueOf(split);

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
    const branch = conversations!.get(key)?.branch;
    return { ...branch === undefined ? {} : { branch }, ...title === undefined ? {} : { name: title }, projectName, projectPath };
  };

  const hourBucket = () => {
    const localTime = localTimeOf(ctx.timeZone);
    return (ms: number) => {
      const { hour, weekday } = localTime(ms);
      return `${weekday}-${String(hour).padStart(2, '0')}`;
    };
  };
  const bucketOf = grain === 'day'
    ? (ms: number) => dayKey(ms, ctx.timeZone)
    : grain === 'week' ? weekBucketer(ctx.resets, ctx.timeZone) : grain === 'hour' ? hourBucket() : undefined;
  // Every time zone offset is a multiple of 15 minutes: no local hour changes inside one.
  const validUntil = grain === 'week'
    ? (ms: number) => weekValidUntil(ms, ctx.resets)
    : grain === 'hour' ? (ms: number) => (Math.floor(ms / 900_000) + 1) * 900_000 : (ms: number) => ms + 1;

  const rows = new Map<string, Accumulator>();
  // The previous matching call of each value, for the gaps of `activeMs`.
  const lastOf = new Map<string, number>();
  let runEnd = bucketOf ? -Infinity : Infinity;
  let runBucket: string | undefined;
  let run = new Map<string, Accumulator>();
  let lastKey: string | undefined;
  let lastSplitKey = '';
  let lastAccumulator: Accumulator | undefined;
  const start = index.lowerBound(range.from);
  const end = range.to <= range.from ? start : index.lowerBound(range.to);
  for (let n = 0, count = matched ? matched.length : end - start; n < count; n++) {
    const i = matched ? matched[n]! : start + n;
    const record = index.records[i]!;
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
    const splitKey = splitOf ? splitOf(record) : '';
    // Neighbours mostly share a value.
    const same = key === lastKey && splitKey === lastSplitKey;
    const value = same || !splitOf ? key : `${key}\u0000${splitKey}`;
    let accumulator = same ? lastAccumulator : run.get(value);
    if (!accumulator) {
      const id = `${runBucket ?? ''}\u0000${value}`;
      accumulator = rows.get(id);
      if (!accumulator) {
        const row: UsageQueryRow = { ...(runBucket === undefined ? {} : { bucket: runBucket }), ...(by ? { key, ...names(record, key) } : {}), ...(splitOf ? { splitKey } : {}) };
        for (const measure of asked)
          row[measure] = 0;
        // The calls come in time order, so the one that opens a row is its first.
        if (wantFirst)
          row.firstCall = ms;
        accumulator = { days: asked.has('activeDays') ? new Set() : undefined, models: by === 'conversation' && key ? new Set() : undefined, prompts: asked.has('prompts') ? new Set() : undefined, row, sessions: asked.has('conversations') ? new Set() : undefined };
        rows.set(id, accumulator);
      }
      run.set(value, accumulator);
    }
    lastKey = key;
    lastSplitKey = splitKey;
    lastAccumulator = accumulator;

    const { row } = accumulator;
    if (wantCost)
      row.cost! += index.costs[i]!;
    if (wantInput)
      row.input! += record.input;
    if (wantOutput)
      row.output! += record.output;
    if (wantThinking)
      row.thinking! += Math.min(Math.max(record.thinking ?? 0, 0), record.output);
    if (wantCacheWrite)
      row.cacheWrite! += record.cacheWrite5m + record.cacheWrite1h;
    if (wantCacheRead)
      row.cacheRead! += record.cacheRead;
    if (wantCalls)
      row.calls!++;
    if (wantUncovered && !hasQualityFields(record))
      row.uncovered!++;
    if (wantInterrupted && record.interrupted)
      row.interrupted!++;
    if (wantLinesAdded)
      row.linesAdded! += record.linesAdded ?? 0;
    if (wantLinesRemoved)
      row.linesRemoved! += record.linesRemoved ?? 0;
    if (wantToolCalls) {
      for (const name in record.tools)
        row.toolCalls! += record.tools[name]!;
    }
    if (wantToolErrors || wantToolResults) {
      eachToolOutcome(record, (_name, results, failed) => {
        if (wantToolErrors)
          row.toolErrors! += failed;
        if (wantToolResults)
          row.toolResults! += results;
      });
    }
    const parts = wantParts ? costParts(record) : undefined;
    if (parts) {
      if (wantCostInput)
        row.costInput! += parts.input;
      if (wantCostOutput)
        row.costOutput! += parts.output;
      if (wantCostCacheRead)
        row.costCacheRead! += parts.cacheRead;
      if (wantCostCacheWrite)
        row.costCacheWrite! += parts.cacheWrite5m + parts.cacheWrite1h;
    }
    if (wantLast)
      row.lastCall = ms;
    if (record.sidechain) {
      if (wantSubagentCost)
        row.subagentCost! += index.costs[i]!;
      if (wantSubagentTokens)
        row.subagentTokens! += record.input + record.output + record.cacheRead + record.cacheWrite5m + record.cacheWrite1h;
    }
    accumulator.days?.add(dayKey(ms, ctx.timeZone));
    accumulator.models?.add(record.model);
    if (record.sessionId)
      accumulator.sessions?.add(record.sessionId);
    const prompt = userPrompt(record);
    if (prompt)
      accumulator.prompts?.add(prompt);
    if (wantActive) {
      const pair = splitOf ? `${key}\u0000${splitKey}` : key;
      const previous = lastOf.get(pair);
      if (previous !== undefined && ms - previous <= IDLE_GAP_MS)
        row.activeMs! += ms - previous;
      lastOf.set(pair, ms);
    }
  }

  return [...rows.values()]
    .map(({ days, models, prompts, row, sessions }) => {
      if (days)
        row.activeDays = days.size;
      if (models)
        row.models = [...models].sort();
      if (sessions)
        row.conversations = sessions.size;
      if (prompts)
        row.prompts = prompts.size;
      return row;
    })
    .sort((a, b) => compare(a.bucket, b.bucket) || compare(a.key, b.key) || compare(a.splitKey, b.splitKey));
}
