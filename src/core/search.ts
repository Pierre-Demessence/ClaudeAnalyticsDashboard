/** What Browse's search names: every stored project and conversation, whatever range and filters are picked. */
import type { ListedConversation, Project } from './conversations.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { SessionInfo } from './types.ts';

import { conversationTable } from './conversations.ts';
import { runQuery } from './usageQuery.ts';

export interface ListedProject extends Project {
  conversations: number;
  /** Its key, as `#/projects/<key>` has it. */
  key: string;
  /** Time (ms) of its last call. */
  last: number;
  /** Tokens of every kind. */
  tokens: number;
}

/** Both lists latest first, by last call. */
export interface SearchAnswer {
  conversations: ListedConversation[];
  projects: ListedProject[];
}

export function buildSearch(index: RecordIndex, titles: Readonly<Record<string, SessionInfo>>): SearchAnswer {
  // No grain, no active days and no titles are asked, so the query reads nothing of its context.
  const rows = runQuery(index, { from: -Infinity, to: Infinity }, { by: 'project', measures: ['cacheRead', 'cacheWrite', 'conversations', 'input', 'lastCall', 'output'] }, undefined, { resets: [], timeZone: 'UTC', titles: {} });
  const projects = rows.map((row): ListedProject => ({
    name: row.name!,
    conversations: row.conversations!,
    key: row.key!,
    last: row.lastCall!,
    path: row.path!,
    tokens: row.cacheRead! + row.cacheWrite! + row.input! + row.output!,
  }));
  const conversations = [...conversationTable(index).sessions.values()]
    // By session id on a tie: the table's own order depends on what it was built from.
    .sort((a, b) => b.last - a.last || a.sessionId.localeCompare(b.sessionId))
    .map(({ branch, last, project, sessionId, tokens }): ListedConversation => {
      const title = titles[sessionId]?.title;
      return { ...branch === undefined ? {} : { branch }, last, project, sessionId, ...title === undefined ? {} : { title }, tokens };
    });
  return { conversations, projects: projects.sort((a, b) => b.last - a.last) };
}
