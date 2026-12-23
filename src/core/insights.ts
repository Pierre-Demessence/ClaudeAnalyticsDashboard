/**
 * What Insights works out from single calls, whole conversations and events over a range, under the filters: the tips,
 * the cache writes by cause, the first call of a conversation, what was far above the usual, the savings, what stays in
 * the context and the server overloads. The range and the filters pick the calls summed; a call's cause and the reads
 * of what it added come from its whole chain (`cacheWrites.ts`), past the range's end too. Amounts are API-equivalent
 * USD.
 */
import type { CacheWriteCause, CacheWrites } from './cacheWrites.ts';
import type { ListedConversation, Project } from './conversations.ts';
import type { CostParts } from './pricing.ts';
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { ApiEvent, UsageRecord } from './types.ts';
import type { QueryContext, UsageFilter } from './usageQuery.ts';

import { dayKey } from './aggregate.ts';
import { sessionProjects, TEMP_PROJECT } from './breakdown.ts';
import { cacheWrites, contextOf } from './cacheWrites.ts';
import { contextTokens, IMAGE_TOKENS } from './contextAdded.ts';
import { conversationOrigin, conversationTable, usualCacheHit, usualFigures } from './conversations.ts';
import { dedupeHits } from './events.ts';
import { familyOf } from './family.ts';
import { toolLabel } from './outputSplit.ts';
import { cacheReadPrice, cacheWritePrice, costAt, costParts, NEWEST_MODEL, priceOf } from './pricing.ts';
import { DAILY_RANGE_MAX_DAYS, rangeDays } from './range.ts';
import { median } from './stats.ts';
import { matchingCalls, projectKey } from './usageQuery.ts';
import { weekBucketer, weekValidUntil } from './weekWindows.ts';

/** A tool result over this many tokens is large. */
const LARGE_RESULT_TOKENS = 10_000;
/** A prompt of at most this many main-thread calls, which wrote at most `SMALL_PROMPT_OUTPUT` tokens, is small. */
const SMALL_PROMPT_CALLS = 2;
const SMALL_PROMPT_OUTPUT = 1000;
/** A project of fewer calls is not compared with the usual cache hit. */
const PROJECT_CALLS = 100;
/** A project's cache hit is told from this far under the usual one. */
const PROJECT_HIT_GAP = 0.03;
/** A tip shows from this amount (USD) and from `TIP_SHARE` of the range's cost. */
const TIP_USD = 1;
const TIP_SHARE = 0.005;
/** A call is far above the usual from this cost (USD)… */
const FEED_CALL_USD = 1;
/** …and a conversation from this many times the median cost of the stored ones. */
const FEED_MEDIANS = 20;

/** A conversation a row or a tip opens, with what names it. */
export type ConversationRef = Pick<ListedConversation, 'branch' | 'project' | 'sessionId' | 'title'>;

export interface CauseTotal {
  /** The calls of the cause that wrote to the cache. */
  calls: number;
  /** What those writes cost. */
  cost: number;
}

/** What one bucket's cache writes cost: `fresh` was new to the cache, `again` was written again. */
export interface BucketWrites {
  again: number;
  /** A day (`YYYY-MM-DD`) or a weekly window, keyed as the usage queries key theirs. */
  bucket: string;
  fresh: number;
}

/** The median prompt of the first main call of the conversations; absent when none started. */
export interface FirstCalls {
  /** What that prompt cost, over the priced calls. */
  cost?: number;
  tokens?: number;
}

/** Over the conversations that start in the range. */
export interface Baseline extends FirstCalls {
  /** The days, or weekly windows past 62 days, that have a conversation starting, oldest first. */
  buckets: (FirstCalls & { bucket: string })[];
  /** Over the period the range is compared with; absent without one. */
  previous?: FirstCalls;
}

/** A call's cause as a cache write when those are its largest cost, else its largest kind of token by cost. */
export type FeedReason = CacheWriteCause | 'cacheRead' | 'input' | 'output';

export type FeedCall = Omit<ConversationRef, 'sessionId'> & {
  cost: number;
  /** The model switched to; present on the `model` reason. */
  model?: string;
  /** The pause (ms) before the call; present on the `idle` reason. */
  pauseMs?: number;
  reason: FeedReason;
  /** Absent on a call of no conversation, which opens no page. */
  sessionId?: string;
  /** Time (ms) of the call. */
  ts: number;
};

export type FeedConversation = ConversationRef & {
  /** Over its matching calls of the range. */
  cost: number;
  /** How many times the median cost of the stored conversations that is. */
  times: number;
  /** Time (ms) of the first of those calls. */
  ts: number;
};

/**
 * What would save money, with what it is about: the calls rewritten after a pause or a model switch, the large tool
 * results, the small prompts on Opus or Fable, or the project whose cache hit is under the usual one.
 */
export type Tip
  = | { amount: number; conversation?: ConversationRef; count: number; kind: 'pauses' | 'results' | 'switches' }
    | { amount: number; count: number; kind: 'prompts' }
    | { amount: number; hit: number; kind: 'project'; project: Project & { key: string }; usual: number };

/** What one tool's results (an MCP server's tools as one) added to the context, estimated. */
export interface CarriedTool {
  name: string;
  /** What reading them again cost. */
  cost: number;
  images: number;
  /** Tokens read again because of them. */
  readTokens: number;
  /** Tokens they added. */
  tokens: number;
}

/** The requests the server was too busy for, one per conversation and 15 minutes. */
export interface Overloads {
  count: number;
  /** Time (ms) of the last one. */
  last: number;
}

/** What the same tokens cost, over the priced calls. */
export interface Savings {
  actual: number;
  /** On today's Opus without a cache. */
  opus: number;
  /** On the models used without a cache. */
  uncached: number;
}

export interface Insights {
  baseline: Baseline;
  /** Most tokens read again first. */
  carrying: CarriedTool[];
  causes: Record<CacheWriteCause, CauseTotal>;
  /** Cost of the calls summed. */
  cost: number;
  /** Both costliest first. */
  feed: { calls: FeedCall[]; conversations: FeedConversation[] };
  /** Absent without one, and under a Model or Branch filter: an event has neither. */
  overloads?: Overloads;
  savings: Savings;
  /** Largest amount first. */
  tips: Tip[];
  /** "Your usual" cache hit (0–1): that of every stored call, whatever is picked; absent without any input. */
  usualHit?: number;
  /** The buckets that have a cache write, oldest first. */
  writes: BucketWrites[];
}

export interface InsightsOptions {
  filter?: UsageFilter;
  /** The period the baseline's change compares with. */
  previous?: Range;
}

/** What every part reads. */
interface Source {
  index: RecordIndex;
  /** The bucket of a time, for calls read oldest first. */
  bucketer: () => (ms: number) => string;
  /** Positions of the matching calls of the range, oldest first. */
  calls: readonly number[];
  writes: CacheWrites;
  refOf: (sessionId: string) => ConversationRef;
}

/** Positions of the calls with `from <= ts < to` that match the filter, oldest first. */
function callsIn(index: RecordIndex, range: Range, filter: UsageFilter | undefined): number[] {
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

function weeklyBuckets({ resets, timeZone }: QueryContext): (ms: number) => string {
  const bucketOf = weekBucketer(resets, timeZone);
  let until = -Infinity;
  let bucket = '';
  return (ms) => {
    if (ms >= until) {
      bucket = bucketOf(ms);
      until = weekValidUntil(ms, resets);
    }
    return bucket;
  };
}

function causesOf({ bucketer, calls, index, writes }: Source): Pick<Insights, 'causes' | 'writes'> {
  const none = (): CauseTotal => ({ calls: 0, cost: 0 });
  const causes: Insights['causes'] = { compaction: none(), first: none(), growth: none(), idle: none(), model: none(), unexplained: none() };
  const buckets = new Map<string, BucketWrites>();
  const bucketOf = bucketer();
  for (const i of calls) {
    const cause = writes.causes[i];
    if (!cause)
      continue;
    const parts = costParts(index.records[i]!);
    const cost = parts ? parts.cacheWrite5m + parts.cacheWrite1h : 0;
    causes[cause].calls++;
    causes[cause].cost += cost;

    const key = bucketOf(index.times[i]!);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { again: 0, bucket: key, fresh: 0 };
      buckets.set(key, bucket);
    }
    if (cause === 'first' || cause === 'compaction' || cause === 'growth')
      bucket.fresh += cost;
    else
      bucket.again += cost;
  }
  return { causes, writes: [...buckets.values()] };
}

/** The positions among `calls` of a conversation's first main call. */
function firstMainCalls(index: RecordIndex, calls: readonly number[]): number[] {
  return calls.filter((i) => {
    const { sessionId, sidechain } = index.records[i]!;
    return sessionId && !sidechain && index.sessionPositions(sessionId).find(other => !index.records[other]!.sidechain) === i;
  });
}

/** What the prompt of a call cost; undefined when its model has no price. */
function promptCost(parts: CostParts | undefined): number | undefined {
  return parts && parts.input + parts.cacheRead + parts.cacheWrite5m + parts.cacheWrite1h;
}

function medianFirstCall(index: RecordIndex, positions: readonly number[]): FirstCalls {
  const costs = positions.map(i => promptCost(costParts(index.records[i]!))).filter(cost => cost !== undefined);
  const cost = median(costs);
  const tokens = median(positions.map(i => contextOf(index.records[i]!)));
  return { ...cost === undefined ? {} : { cost }, ...tokens === undefined ? {} : { tokens } };
}

function baselineOf({ bucketer, calls, index }: Source, previous: readonly number[] | undefined): Baseline {
  const firsts = firstMainCalls(index, calls);
  const byBucket = new Map<string, number[]>();
  const bucketOf = bucketer();
  for (const i of firsts) {
    const key = bucketOf(index.times[i]!);
    const list = byBucket.get(key);
    if (list)
      list.push(i);
    else
      byBucket.set(key, [i]);
  }
  return {
    ...medianFirstCall(index, firsts),
    buckets: [...byBucket].map(([bucket, positions]) => ({ bucket, ...medianFirstCall(index, positions) })),
    ...previous && { previous: medianFirstCall(index, firstMainCalls(index, previous)) },
  };
}

function reasonOf(parts: CostParts, cause: CacheWriteCause | undefined): FeedReason {
  if (cause && parts.cacheWrite5m + parts.cacheWrite1h >= Math.max(parts.input, parts.output, parts.cacheRead))
    return cause;
  return (['output', 'cacheRead', 'input'] as const).reduce((a, b) => (parts[b] > parts[a] ? b : a));
}

function feedOf({ calls, index, refOf, writes }: Source): Insights['feed'] {
  const projectFor = sessionProjects(index);
  const dear: FeedCall[] = [];
  const sessions = new Map<string, { cost: number; ts: number }>();
  for (const i of calls) {
    const record = index.records[i]!;
    const { sessionId } = record;
    const cost = index.costs[i]!;
    const ts = index.times[i]!;
    if (sessionId) {
      const session = sessions.get(sessionId);
      if (session)
        session.cost += cost;
      else
        sessions.set(sessionId, { cost, ts });
    }
    if (cost < FEED_CALL_USD)
      continue;
    // A call that costs anything has a price.
    const reason = reasonOf(costParts(record)!, writes.causes[i]);
    dear.push({
      ...sessionId ? refOf(sessionId) : { project: projectFor(record) },
      cost,
      reason,
      ts,
      ...reason === 'model' ? { model: record.model } : {},
      ...reason === 'idle' ? { pauseMs: writes.pauses[i]! } : {},
    });
  }

  const usual = usualFigures(index).cost;
  const conversations = usual
    ? [...sessions]
        .filter(([, { cost }]) => cost >= FEED_MEDIANS * usual)
        .map(([sessionId, { cost, ts }]): FeedConversation => ({ ...refOf(sessionId), cost, times: cost / usual, ts }))
    : [];
  return { calls: dear.sort((a, b) => b.cost - a.cost), conversations: conversations.sort((a, b) => b.cost - a.cost) };
}

/** What a tip sums, and by conversation to link where it is largest. */
function tally() {
  let amount = 0;
  let count = 0;
  const sessions = new Map<string, number>();
  return {
    add(value: number, counted: number, sessionId: string | undefined) {
      amount += value;
      count += counted;
      if (sessionId)
        sessions.set(sessionId, (sessions.get(sessionId) ?? 0) + value);
    },
    tip(kind: 'pauses' | 'results' | 'switches', refOf: Source['refOf']): Tip {
      let most: string | undefined;
      for (const [sessionId, value] of sessions) {
        if (value > 0 && (most === undefined || value > sessions.get(most)!))
          most = sessionId;
      }
      return { amount, count, kind, ...most === undefined ? {} : { conversation: refOf(most) } };
    },
  };
}

/** What stays in the context. */
function carryingOf({ calls, index, writes }: Source): CarriedTool[] {
  const tools = new Map<string, CarriedTool>();
  for (const i of calls) {
    const { context, model } = index.records[i]!;
    if (!context)
      continue;
    for (const [name, size] of Object.entries(context)) {
      const tokens = contextTokens(size, model);
      const cost = tokens * writes.readPrices[i]!;
      const label = toolLabel(name);
      let tool = tools.get(label);
      if (!tool) {
        tool = { name: label, cost: 0, images: 0, readTokens: 0, tokens: 0 };
        tools.set(label, tool);
      }
      tool.cost += cost;
      tool.images += size.images;
      tool.readTokens += tokens * writes.reads[i]!;
      tool.tokens += tokens;
    }
  }
  return [...tools.values()]
    .map(tool => ({ ...tool, readTokens: Math.round(tool.readTokens), tokens: Math.round(tool.tokens) }))
    .sort((a, b) => b.readTokens - a.readTokens || b.tokens - a.tokens || a.name.localeCompare(b.name));
}

/** The tip on the results too large to carry. */
function largeResultsTip({ calls, index, refOf, writes }: Source): Tip {
  const large = tally();
  for (const i of calls) {
    const { context, model, sessionId } = index.records[i]!;
    if (!context)
      continue;
    // No array per call: the summary runs this on every build.
    for (const name in context) {
      const size = context[name]!;
      // A token is more than one character: the sizes too small in characters need no estimate.
      if (size.results <= 0 || size.chars + size.images * IMAGE_TOKENS <= LARGE_RESULT_TOKENS * size.results)
        continue;
      // A call's results are summed per tool: their average stands for each.
      const tokens = contextTokens(size, model);
      if (tokens / size.results > LARGE_RESULT_TOKENS)
        large.add(tokens * writes.readPrices[i]!, size.results, sessionId);
    }
  }
  return large.tip('results', refOf);
}

function rewriteTips({ calls, index, refOf, writes }: Source): Tip[] {
  const pauses = tally();
  const switches = tally();
  for (const i of calls) {
    const cause = writes.causes[i];
    if (cause === 'idle')
      pauses.add(writes.extra[i]!, 1, index.records[i]!.sessionId);
    else if (cause === 'model')
      switches.add(writes.extra[i]!, 1, index.records[i]!.sessionId);
  }
  return [pauses.tip('pauses', refOf), switches.tip('switches', refOf)];
}

/**
 * The prompts the user typed that took little work, at Sonnet's price instead of Opus's or Fable's. A prompt's size is
 * that of all its main-thread calls; what it saves is that of its matching ones, its subagents' aside.
 */
function smallPromptTip({ calls, index }: Source): Tip {
  /** Whether the call is one the tip counts for its prompt. */
  const counted = ({ auto, model, sessionId, sidechain }: UsageRecord) => {
    if (!sessionId || sidechain || auto)
      return false;
    const family = familyOf(model);
    return family === 'opus' || family === 'fable';
  };
  const prompts = new Map<string, { calls: number; output: number; saving: number; sessionId: string }>();
  for (const i of calls) {
    const record = index.records[i]!;
    const { promptId } = record;
    if (promptId && !prompts.has(promptId) && counted(record))
      prompts.set(promptId, { calls: 0, output: 0, saving: 0, sessionId: record.sessionId! });
  }

  for (const sessionId of new Set([...prompts.values()].map(prompt => prompt.sessionId))) {
    for (const i of index.sessionPositions(sessionId)) {
      const { output, promptId, sidechain } = index.records[i]!;
      const prompt = promptId && !sidechain ? prompts.get(promptId) : undefined;
      if (!prompt)
        continue;
      prompt.calls++;
      prompt.output += output;
    }
  }
  for (const [promptId, prompt] of prompts) {
    if (prompt.calls > SMALL_PROMPT_CALLS || prompt.output > SMALL_PROMPT_OUTPUT)
      prompts.delete(promptId);
  }

  // Priced once the sizes are known: pricing a call on another model costs, and few prompts are small.
  for (const i of calls) {
    const record = index.records[i]!;
    const prompt = record.promptId ? prompts.get(record.promptId) : undefined;
    if (prompt && counted(record))
      prompt.saving += index.savings(i).sonnet;
  }
  const amount = [...prompts.values()].reduce((sum, prompt) => sum + prompt.saving, 0);
  return { amount, count: prompts.size, kind: 'prompts' };
}

/** The project whose cache hit, under the usual one, cost the most; none when no project is that far under. */
function projectTip({ calls, index }: Source): Tip | undefined {
  const usual = usualCacheHit(index);
  if (usual === undefined)
    return undefined;
  const projectFor = sessionProjects(index);
  const projects = new Map<string, { name: string; calls: number; input: number; read: number }>();
  for (const i of calls) {
    const record = index.records[i]!;
    const { name, path } = projectFor(record);
    // Many throwaway folders under one name: no CLAUDE.md or server of theirs to look at.
    if (name === TEMP_PROJECT)
      continue;
    let project = projects.get(path);
    if (!project) {
      project = { name, calls: 0, input: 0, read: 0 };
      projects.set(path, project);
    }
    project.calls++;
    project.input += contextOf(record);
    project.read += record.cacheRead;
  }

  // The projects far enough under the usual hit; `dearer` sums, over each of their calls' prompt, what writing a token
  // cost more than reading it. Prices are read for their calls alone.
  const under = new Map<string, { name: string; dearer: number; hit: number }>();
  for (const [path, { name, calls, input, read }] of projects) {
    // A gap of just 3 points must not fall under it by the floats' rounding.
    if (calls >= PROJECT_CALLS && input > 0 && usual - read / input >= PROJECT_HIT_GAP - 1e-9)
      under.set(path, { name, dearer: 0, hit: read / input });
  }
  if (under.size === 0)
    return undefined;
  for (const i of calls) {
    const record = index.records[i]!;
    const project = under.get(projectFor(record).path);
    if (project)
      project.dearer += contextOf(record) * (cacheWritePrice(record) - cacheReadPrice(record));
  }

  let worst: Extract<Tip, { kind: 'project' }> | undefined;
  for (const [path, { name, dearer, hit }] of under) {
    const amount = (usual - hit) * dearer;
    if (!worst || amount > worst.amount)
      worst = { amount, hit, kind: 'project', project: { name, key: projectKey(path), path }, usual };
  }
  return worst;
}

function savingsOf({ calls, index }: Source): Savings {
  const savings: Savings = { actual: 0, opus: 0, uncached: 0 };
  for (const i of calls) {
    const record = index.records[i]!;
    const price = priceOf(record);
    if (!price)
      continue;
    const plain = { cacheRead: 0, cacheWrite1h: 0, cacheWrite5m: 0, input: contextOf(record), model: record.model, output: record.output, speed: record.speed };
    const uncached = costParts(plain, price)!;
    savings.actual += index.costs[i]!;
    savings.opus += costAt(plain, NEWEST_MODEL.opus)!;
    savings.uncached += uncached.input + uncached.output;
  }
  return savings;
}

/** The overloads of the range; under a Project filter, those of its conversations. */
function overloadsOf(index: RecordIndex, range: Range, events: readonly ApiEvent[], filter: UsageFilter | undefined): Overloads | undefined {
  if (filter?.models?.length || filter?.branches?.length)
    return undefined;
  const projects = filter?.projects?.length ? new Set(filter.projects) : undefined;
  const { sessions } = conversationTable(index);
  const ofProjects = ({ sessionId }: ApiEvent) => {
    const path = sessionId === undefined ? undefined : sessions.get(sessionId)?.project.path;
    return path !== undefined && projects!.has(projectKey(path));
  };
  // Merged over every stored one before the range picks, so a burst across its start is not counted again.
  const times = dedupeHits(events.filter(event => event.kind === 'overload'))
    .filter(event => !projects || ofProjects(event))
    .map(event => Date.parse(event.ts))
    .filter(ms => ms >= range.from && ms < range.to);
  return times.length > 0 ? { count: times.length, last: times.at(-1)! } : undefined;
}

/** What every part of the range's Insights reads. */
function sourceOf(index: RecordIndex, range: Range, events: readonly ApiEvent[], ctx: QueryContext, filter?: UsageFilter): Source {
  // From the session's own calls: a summary's tips build no conversation table.
  const refOf = (sessionId: string): ConversationRef => {
    const title = ctx.titles[sessionId]?.title;
    return { ...conversationOrigin(index, sessionId), sessionId, ...title === undefined ? {} : { title } };
  };
  const daily = rangeDays(range) <= DAILY_RANGE_MAX_DAYS;
  return {
    calls: callsIn(index, range, filter),
    index,
    refOf,
    writes: cacheWrites(index, events),
    bucketer: () => (daily ? ms => dayKey(ms, ctx.timeZone) : weeklyBuckets(ctx)),
  };
}

const costOf = ({ calls, index }: Source) => calls.reduce((sum, i) => sum + index.costs[i]!, 0);

/** The tips worth telling of a range that cost `cost`, largest first. */
function tipsOf(source: Source, cost: number): Tip[] {
  const project = projectTip(source);
  return [...rewriteTips(source), smallPromptTip(source), largeResultsTip(source), ...project ? [project] : []]
    .filter(tip => tip.amount >= TIP_USD && tip.amount >= TIP_SHARE * cost)
    .sort((a, b) => b.amount - a.amount);
}

/** The tips of a range over every call, as its Insights have them without a filter: what Summary and Browse tell. */
export function buildTips(index: RecordIndex, range: Range, events: readonly ApiEvent[], ctx: QueryContext): Tip[] {
  const source = sourceOf(index, range, events, ctx);
  return tipsOf(source, costOf(source));
}

/** The Insights of a range. Titles and reset times come from `ctx`, compactions and overloads from `events`. */
export function buildInsights(index: RecordIndex, range: Range, events: readonly ApiEvent[], ctx: QueryContext, { filter, previous }: InsightsOptions = {}): Insights {
  const source = sourceOf(index, range, events, ctx, filter);
  const cost = costOf(source);
  const overloads = overloadsOf(index, range, events, filter);
  const tips = tipsOf(source, cost);
  const usualHit = usualCacheHit(index);

  return {
    ...causesOf(source),
    baseline: baselineOf(source, previous && callsIn(index, previous, filter)),
    carrying: carryingOf(source),
    cost,
    feed: feedOf(source),
    ...overloads && { overloads },
    savings: savingsOf(source),
    tips,
    ...usualHit !== undefined && { usualHit },
  };
}
