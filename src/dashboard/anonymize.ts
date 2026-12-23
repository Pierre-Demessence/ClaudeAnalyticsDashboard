import { useCallback, useState } from 'react';

import type { ConversationPage } from '@/core/conversation';
import type { Project } from '@/core/conversations';
import type { Tip } from '@/core/insights';
import type { RangedSummary } from '@/core/ranged';
import type { SearchAnswer } from '@/core/search';
import type { UsageQueryName } from '@/core/usageQueries';
import type { Dimension, UsageQueryRow } from '@/core/usageQuery';
import type { Summary } from '@/dashboard/api';

import { USAGE_QUERIES } from '@/core/usageQueries';

const STORAGE_KEY = 'cca-anonymize';

/** Hands out `<prefix> 1`, `<prefix> 2`… by first appearance, the same one for the same value. */
function labeler(prefix: string) {
  const labels = new Map<string, string>();
  return (value: string) => {
    let label = labels.get(value);
    if (label === undefined) {
      label = `${prefix} ${labels.size + 1}`;
      labels.set(value, label);
    }
    return label;
  };
}

/** What the masking reads of the named queries: the dimension whose names a row carries. */
type MaskedQueries = Record<string, { query: { by?: Dimension; measures?: readonly string[] } }>;

// One set of labels for the life of the page, shared by every masker: a project (by its directory), a branch and a
// conversation (by its session id) read the same in every answer, whichever came first.
const project = labeler('Project');
const conversation = labeler('Conversation');
const branch = labeler('branch');

/** The masking of each kind of section. */
function masker(queries: MaskedQueries = USAGE_QUERIES) {
  // A project is identified by its directory; its name and path both become its label.
  const mask = <T extends { name: string; path: string }>(item: T): T => {
    const label = project(item.path);
    return { ...item, name: label, path: label };
  };
  const maskAll = <T extends { name: string; path: string }>(items: T[]): T[] => items.map(mask);
  // A row's names are those of its query's dimension; a row without a name stays without one.
  const maskRow = (by: Dimension | undefined, row: UsageQueryRow): UsageQueryRow => {
    const masked = { ...row };
    if (by === 'project') {
      const id = row.path ?? row.name;
      if (id !== undefined) {
        const label = project(id);
        if (row.name !== undefined)
          masked.name = label;
        if (row.path !== undefined)
          masked.path = label;
      }
    }
    else if (by === 'branch' || by === 'conversation') {
      const id = row.projectPath ?? row.projectName;
      if (id !== undefined) {
        const label = project(id);
        if (row.projectName !== undefined)
          masked.projectName = label;
        if (row.projectPath !== undefined)
          masked.projectPath = label;
      }
      if (row.name !== undefined)
        masked.name = by === 'branch' ? branch(row.name) : conversation(row.key ?? row.name);
      if (row.branch !== undefined)
        masked.branch = branch(row.branch);
    }
    return masked;
  };

  // A conversation as Summary, the search, and a tip or the feed of Insights name it; a call of none has no title.
  const listed = <T extends { branch?: string; project: Project; sessionId?: string; title?: string }>(item: T): T => ({
    ...item,
    project: mask(item.project),
    ...(item.branch === undefined ? {} : { branch: branch(item.branch) }),
    ...(item.title === undefined ? {} : { title: conversation(item.sessionId ?? item.title) }),
  });
  const tip = (item: Tip): Tip => {
    if (item.kind === 'project')
      return { ...item, project: mask(item.project) };
    return 'conversation' in item && item.conversation ? { ...item, conversation: listed(item.conversation) } : item;
  };

  return {
    listed,
    project: mask,
    projectPage: (page: RangedSummary['project']): RangedSummary['project'] => page && mask(page),
    activity: (activity: RangedSummary['activity']): RangedSummary['activity'] => ({
      ...activity,
      messageCost: { ...activity.messageCost, outliers: maskAll(activity.messageCost.outliers) },
    }),
    conversationPage: (page: ConversationPage): ConversationPage => ({
      ...page,
      project: mask(page.project),
      ...(page.branch === undefined ? {} : { branch: branch(page.branch) }),
      ...(page.title === undefined ? {} : { title: conversation(page.sessionId) }),
    }),
    insights: (insights: RangedSummary['insights']): RangedSummary['insights'] => insights && {
      ...insights,
      feed: { calls: insights.feed.calls.map(listed), conversations: insights.feed.conversations.map(listed) },
      tips: insights.tips.map(tip),
    },
    sessions: (sessions: RangedSummary['sessions']): RangedSummary['sessions'] => ({
      ...sessions,
      windows: sessions.windows.map(w => ({ ...w, projects: maskAll(w.projects) })),
    }),
    usage: (usage: RangedSummary['usage']): RangedSummary['usage'] => {
      const masked: RangedSummary['usage'] = {};
      for (const [name, rows] of Object.entries(usage) as [UsageQueryName, UsageQueryRow[]][]) {
        // A name this client does not know (a newer server) has an unknown dimension: dropped rather than shown unmasked.
        const named = queries[name] as MaskedQueries[string] | undefined;
        if (named === undefined)
          continue;
        masked[name] = rows.map(row => maskRow(named.query.by, row));
      }
      return masked;
    },
    weekHistory: (weekHistory: Summary['weekHistory']): Summary['weekHistory'] => ({
      ...weekHistory,
      weeks: weekHistory.weeks.map(w => ({ ...w, projects: maskAll(w.projects) })),
    }),
  };
}

/**
 * A copy of `summary` without project names, directories, branches or
 * conversation titles. Display only: the API and the data dir keep the real
 * values.
 */
export function anonymizeSummary(summary: Summary): Summary {
  const masks = masker();
  return {
    ...summary,
    // Node file errors quote absolute paths (user name, project folders).
    status: { ...summary.status, lastError: undefined },
    // Its queries take no `by`: the recent conversations alone carry names.
    usage: { ...summary.usage, recent: summary.usage.recent.map(masks.listed) },
    weekHistory: masks.weekHistory(summary.weekHistory),
  };
}

/** The same masking, with the same labels, for what Browse's search names. */
export function anonymizeSearch({ conversations, projects }: SearchAnswer): SearchAnswer {
  const masks = masker();
  return { conversations: conversations.map(masks.listed), projects: projects.map(masks.project) };
}

/** The same masking, with the same labels, for a conversation's page. */
export const anonymizeConversation = (page: ConversationPage): ConversationPage => masker().conversationPage(page);

/** The same masking, with the same labels, for the views of a range. */
export function anonymizeRanged(ranged: RangedSummary, queries?: MaskedQueries): RangedSummary {
  const masks = masker(queries);
  return {
    ...ranged,
    activity: masks.activity(ranged.activity),
    insights: masks.insights(ranged.insights),
    project: masks.projectPage(ranged.project),
    sessions: masks.sessions(ranged.sessions),
    usage: masks.usage(ranged.usage),
    weekHistory: masks.weekHistory(ranged.weekHistory),
  };
}

function readStored(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on';
  }
  catch {
    return false;
  }
}

/** Whether the dashboard hides names, and a toggle; the choice survives a reload. */
export function useAnonymize(): { anonymous: boolean; toggle: () => void } {
  const [anonymous, setAnonymous] = useState(readStored);
  const toggle = useCallback(() => {
    const next = !anonymous;
    try {
      if (next)
        localStorage.setItem(STORAGE_KEY, 'on');
      else
        localStorage.removeItem(STORAGE_KEY);
    }
    catch {}
    setAnonymous(next);
  }, [anonymous]);
  return { anonymous, toggle };
}
