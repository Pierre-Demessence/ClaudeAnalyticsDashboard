/**
 * One conversation call by call, for its page: the whole of it, whatever range and filters are picked.
 */
import type { Project, UsualFigures } from './conversations.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { ApiEvent, UsageRecord } from './types.ts';
import type { UsageQueryRow } from './usageQuery.ts';

import { sessionSkills } from './breakdown.ts';
import { conversationTable, usualFigures } from './conversations.ts';
import { toolLabel } from './outputSplit.ts';
import { runQuery } from './usageQuery.ts';

/** From this multiple of the median of the stored conversations, a conversation's tokens or cost is said to be over it. */
const OVER_MEDIAN = 2;

/** The measures of the list's rows, summed by the same query so that the page and its row agree. */
const TOTALS = ['activeMs', 'cacheRead', 'cacheWrite', 'calls', 'cost', 'firstCall', 'input', 'lastCall', 'output', 'prompts', 'uncovered'] as const;

export type ConversationTotals = Required<Pick<UsageQueryRow, typeof TOTALS[number]>>;

/**
 * One call, as a tuple since a conversation holds thousands: its time (ms), tokens of every kind, cost (USD), and its
 * agent and model as positions in `agents` and `models`.
 */
export type ConversationCall = [ms: number, tokens: number, cost: number, agent: number, model: number];

/** The main agent, or the subagents of one type. */
export interface ConversationAgent {
  /** The distinct subagents of the type; absent on the main agent, and when a call of the type has no agent id. */
  runs?: number;
  /** Present on subagents. */
  subagent?: true;
  /** The subagents' type; absent on the main agent, and when it was not recorded. */
  type?: string;
}

export interface ConversationPage {
  /** The agents that ran, in the order of their first call. */
  agents: ConversationAgent[];
  /** The branch most of its calls ran on; absent when none ran on one. */
  branch?: string;
  /** Every call, oldest first. */
  calls: ConversationCall[];
  /** Positions in `calls` of the main agent's first call after each compaction of its context. */
  compactions: number[];
  /** Model ids. */
  models: string[];
  /** The project of the directory it started in. */
  project: Project;
  sessionId: string;
  /** What ran under each skill or slash command, most tokens first. */
  skills: { cost: number; name: string; tokens: number }[];
  /** Absent when it has none. */
  title?: string;
  /** Calls per tool (an MCP server's tools as one), most called first; empty without a tool record. */
  tools: { calls: number; name: string }[];
  totals: ConversationTotals;
  /** What it is compared with: over everything stored. */
  usual: UsualFigures;
}

const contextOf = (record: UsageRecord) => record.input + record.cacheRead + record.cacheWrite5m + record.cacheWrite1h;

/**
 * Where the main conversation of `records` (one session's, oldest first) was compacted: the positions of its first
 * main call after each compaction. `times` are those (ms) of the session's compaction events. A transcript gives two
 * events per compaction, and an event does not say whether a subagent compacted, so a compaction is two consecutive
 * main calls with an event between them and a smaller context on the second.
 */
export function compactedCalls(records: readonly UsageRecord[], times: readonly number[]): number[] {
  const positions: number[] = [];
  if (times.length === 0)
    return positions;
  let previousMs = Infinity;
  let previousContext = 0;
  for (const [position, record] of records.entries()) {
    if (record.sidechain)
      continue;
    const ms = Date.parse(record.ts);
    const context = contextOf(record);
    const since = previousMs;
    if (context < previousContext && times.some(time => time > since && time <= ms))
      positions.push(position);
    previousMs = ms;
    previousContext = context;
  }
  return positions;
}

/** How many times the stored conversations' median `value` is, from 2×; absent under that, and without a median. */
export function timesMedian(value: number, median: number | undefined): number | undefined {
  return median && value >= OVER_MEDIAN * median ? value / median : undefined;
}

/** The page of a session; nothing when no stored call is of it. */
export function buildConversation(index: RecordIndex, sessionId: string, events: readonly ApiEvent[], title?: string): ConversationPage | undefined {
  const positions = index.sessionPositions(sessionId);
  if (positions.length === 0)
    return undefined;
  const { branch, project } = conversationTable(index).sessions.get(sessionId)!;
  // No grain and no names are asked, so the query reads nothing of its context.
  const [totals] = runQuery(index, { from: -Infinity, to: Infinity }, { measures: TOTALS }, undefined, { resets: [], timeZone: 'UTC', titles: {} }, positions.slice());

  const skillFor = sessionSkills(index);
  // By subagent type, the main agent under `null`.
  const agents = new Map<null | string | undefined, { ids: Set<string>; position: number; unnumbered?: true }>();
  const models = new Map<string, number>();
  const tools = new Map<string, number>();
  const skills = new Map<string, ConversationPage['skills'][number]>();
  const records: UsageRecord[] = [];

  const calls = positions.map((i): ConversationCall => {
    const record = index.records[i]!;
    records.push(record);
    const cost = index.costs[i]!;
    const tokens = contextOf(record) + record.output;

    const type = record.sidechain ? record.agentType : null;
    let agent = agents.get(type);
    if (!agent) {
      agent = { ids: new Set(), position: agents.size };
      agents.set(type, agent);
    }
    if (record.sidechain) {
      if (record.agentId)
        agent.ids.add(record.agentId);
      else
        agent.unnumbered = true;
    }

    let model = models.get(record.model);
    if (model === undefined) {
      model = models.size;
      models.set(record.model, model);
    }

    for (const [name, count] of Object.entries(record.tools ?? {})) {
      const label = toolLabel(name);
      tools.set(label, (tools.get(label) ?? 0) + count);
    }

    const name = skillFor(record);
    if (name) {
      const skill = skills.get(name) ?? { name, cost: 0, tokens: 0 };
      skill.cost += cost;
      skill.tokens += tokens;
      skills.set(name, skill);
    }

    return [index.times[i]!, tokens, cost, agent.position, model];
  });

  const times = events.filter(event => event.kind === 'compaction' && event.sessionId === sessionId).map(event => Date.parse(event.ts));
  return {
    agents: [...agents].map(([type, { ids, unnumbered }]) => (type === null ? {} : { ...unnumbered ? {} : { runs: ids.size }, subagent: true, ...type === undefined ? {} : { type } })),
    ...branch === undefined ? {} : { branch },
    calls,
    compactions: compactedCalls(records, times),
    models: [...models.keys()],
    project,
    sessionId,
    skills: [...skills.values()].sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name)),
    ...title === undefined ? {} : { title },
    tools: [...tools].map(([name, count]) => ({ name, calls: count })).sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name)),
    totals: totals as ConversationTotals,
    usual: usualFigures(index),
  };
}
