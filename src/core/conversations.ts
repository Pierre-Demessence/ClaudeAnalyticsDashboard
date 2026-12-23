/**
 * Every stored conversation summed over all its calls, and every project, kept with the record index like the days
 * table. What reads all of time (the usual figures, a project page's name) reads it without a pass over the records.
 * Titles are not in it: they change without a record changing, so a reader joins them by session id.
 */
import type { Derived, RecordIndex } from './recordIndex.ts';
import type { SessionInfo, UsageRecord } from './types.ts';

import { sessionProjects } from './breakdown.ts';
import { median } from './stats.ts';

export interface Project {
  name: string;
  path: string;
}

export interface Conversation {
  /** The branch most of its calls ran on, the first reached on a tie; absent when none ran on one. */
  branch?: string;
  cost: number;
  /** Time (ms) of its first call. */
  first: number;
  /** Time (ms) of its last call. */
  last: number;
  /** The one its first directory belongs to. */
  project: Project;
  sessionId: string;
  /** Tokens of every kind. */
  tokens: number;
}

export interface ConversationTable {
  /** Every project with a stored call, by path, those of calls without a session included. */
  projects: ReadonlyMap<string, Project>;
  /** By session id; a call without one belongs to no conversation. */
  sessions: ReadonlyMap<string, Conversation>;
}

/** A conversation as Summary and Browse's search list it: over all its calls. */
export type ListedConversation = Pick<Conversation, 'branch' | 'last' | 'project' | 'sessionId' | 'tokens'> & { title?: string };

/** What one conversation, or one call, is compared with. */
export interface UsualFigures {
  /** Share of the input read from the prompt cache over every stored call, 0–1; absent without any input. */
  cacheHit?: number;
  /** Median cost of the stored conversations; absent without one. */
  cost?: number;
  /** Median tokens of the stored conversations; absent without one. */
  tokens?: number;
}

/** Tokens of every kind. */
const tokensOf = (record: UsageRecord) => record.input + record.output + record.cacheRead + record.cacheWrite5m + record.cacheWrite1h;

function countBranch(counts: Map<string, number>, { gitBranch }: UsageRecord): void {
  if (gitBranch)
    counts.set(gitBranch, (counts.get(gitBranch) ?? 0) + 1);
}

/** The branch most calls ran on, the first reached on a tie. */
function mainBranch(counts: ReadonlyMap<string, number>): string | undefined {
  let main: string | undefined;
  let most = 0;
  for (const [branch, count] of counts) {
    if (count > most) {
      most = count;
      main = branch;
    }
  }
  return main;
}

/** A session's branch and project, as the table has them, from its own calls alone: what needs a few builds no table. */
export function conversationOrigin(index: RecordIndex, sessionId: string): Pick<Conversation, 'branch' | 'project'> {
  const positions = index.sessionPositions(sessionId);
  const branches = new Map<string, number>();
  for (const i of positions)
    countBranch(branches, index.records[i]!);
  const branch = mainBranch(branches);
  return { ...branch === undefined ? {} : { branch }, project: sessionProjects(index)(index.records[positions[0]!]!) };
}

/**
 * The `count` conversations whose last call is latest, latest first, each summed from its own calls alone: the
 * summary, which reads no other, builds no table.
 */
export function latestConversations(index: RecordIndex, count: number, titles: Readonly<Record<string, SessionInfo>>): ListedConversation[] {
  const ids = new Set<string>();
  for (let i = index.records.length - 1; i >= 0 && ids.size < count; i--) {
    const id = index.records[i]!.sessionId;
    if (id)
      ids.add(id);
  }
  return [...ids].map((sessionId) => {
    const positions = index.sessionPositions(sessionId);
    let tokens = 0;
    for (const i of positions)
      tokens += tokensOf(index.records[i]!);
    const title = titles[sessionId]?.title;
    return { ...conversationOrigin(index, sessionId), last: index.times[positions.at(-1)!]!, sessionId, ...title === undefined ? {} : { title }, tokens };
  });
}

/**
 * The table of every record. With `previous`, only the conversations with a call at or after the first change are
 * summed again, each from its first call.
 */
function buildTable(index: RecordIndex, previous?: Derived<ConversationTable>): ConversationTable {
  if (previous?.since === Infinity)
    return previous.value;
  const changed = previous ? index.lowerBound(previous.since) : 0;
  const sessions = new Map(previous?.value.sessions);
  const projects = new Map(previous?.value.projects);

  // The conversations to sum again; every one without a table to start from.
  let redo: Set<string> | undefined;
  let from = changed;
  if (previous) {
    redo = new Set();
    for (const { last, sessionId } of sessions.values()) {
      if (last >= previous.since)
        redo.add(sessionId);
    }
    for (let i = changed; i < index.records.length; i++) {
      const id = index.records[i]!.sessionId;
      if (id)
        redo.add(id);
    }
    for (const id of redo) {
      const known = sessions.get(id);
      if (known)
        from = Math.min(from, index.lowerBound(known.first));
      sessions.delete(id);
    }
  }

  const projectFor = sessionProjects(index);
  const branches = new Map<string, Map<string, number>>();
  const summed = new Map<string, Conversation>();
  for (let i = from; i < index.records.length; i++) {
    const record = index.records[i]!;
    const id = record.sessionId;
    if (!id) {
      if (i >= changed) {
        const project = projectFor(record);
        projects.set(project.path, project);
      }
      continue;
    }
    if (redo && !redo.has(id))
      continue;
    const ms = index.times[i]!;
    let conversation = summed.get(id);
    if (!conversation) {
      const project = projectFor(record);
      projects.set(project.path, project);
      conversation = { cost: 0, first: ms, last: ms, project, sessionId: id, tokens: 0 };
      summed.set(id, conversation);
      branches.set(id, new Map());
    }
    conversation.last = ms;
    conversation.cost += index.costs[i]!;
    conversation.tokens += tokensOf(record);
    countBranch(branches.get(id)!, record);
  }

  for (const [id, conversation] of summed) {
    const branch = mainBranch(branches.get(id)!);
    if (branch !== undefined)
      conversation.branch = branch;
    sessions.set(id, conversation);
  }
  return { projects, sessions };
}

/** The index's table, built on its first use. */
export function conversationTable(index: RecordIndex): ConversationTable {
  return index.derived<ConversationTable>('conversations', previous => buildTable(index, previous));
}

/** The share (0–1) of the input read from the prompt cache over every stored call; absent without any input. */
export function usualCacheHit(index: RecordIndex): number | undefined {
  // Boxed: `derived` would work an absent share out again on each call.
  return index.derived('usual cache hit', () => {
    let cacheRead = 0;
    let input = 0;
    for (const record of index.records) {
      cacheRead += record.cacheRead;
      input += record.input + record.cacheRead + record.cacheWrite5m + record.cacheWrite1h;
    }
    return { share: input > 0 ? cacheRead / input : undefined };
  }).share;
}

/** Over every stored call and conversation, whatever range and filters are picked. */
export function usualFigures(index: RecordIndex): UsualFigures {
  return index.derived<UsualFigures>('usual figures', () => {
    const conversations = [...conversationTable(index).sessions.values()];
    return {
      cacheHit: usualCacheHit(index),
      cost: median(conversations.map(conversation => conversation.cost)),
      tokens: median(conversations.map(conversation => conversation.tokens)),
    };
  });
}
