import type { ListedConversation } from '@/core/conversations';
import type { UsageQueryRow } from '@/core/usageQuery';
import type { ListRow } from '@/dashboard/ListRows';
import type { Sort } from '@/dashboard/listSort';
import type { Metric } from '@/dashboard/usageData';
import type { PageState } from '@/dashboard/usePage';

import { familyOf } from '@/core/family';
import { formatClock, formatDuration, formatInteger, formatLastDay, formatPercent, formatTokenCount, formatUsdAmount } from '@/dashboard/format';
import { SERIES } from '@/dashboard/models';
import { cacheHitOf, cacheHitText, tokensOf } from '@/dashboard/usageData';

/** A conversation as the list shows it, over the calls of the range that match the filters. */
export interface ConversationRow {
  id: string;
  activeMs: number;
  branch?: string;
  /** Share (0–1) of the input read from the cache; absent without any input. */
  cacheHit?: number;
  calls: number;
  cost: number;
  /** The model families, in their fixed order: "Opus, Sonnet". */
  models: string;
  /** The title, else where it ran. */
  name: string;
  /** The project's directory. */
  path?: string;
  /** Where it ran, shown under a title: the project and the branch. */
  place?: string;
  project: string;
  /** Time (ms) of its first call. */
  started: number;
  /** Share (0–1) of its tokens, or of its cost, spent by subagents. */
  subagents: number;
  tokens: number;
}

/** Where a conversation ran: the project and, when it has one, the branch. */
const placeText = (project: string, branch: string | undefined) => (branch ? `${project} · ${branch}` : project);

/** The title, else where it ran, of a conversation listed by Summary or the search. */
export const listedName = ({ branch, project, title }: Pick<ListedConversation, 'branch' | 'project' | 'title'>) => title ?? placeText(project.name, branch);

/** Summary's and the search's rows: the name, when it last ran (after its project, under a title) and its tokens. */
export function listedRows(conversations: readonly ListedConversation[], now: number, href: (sessionId: string) => string): ListRow[] {
  return conversations.map((conversation) => {
    const { last, project, sessionId, title, tokens } = conversation;
    const when = formatLastDay(last, now, `today, ${formatClock(last)}`);
    return {
      id: sessionId,
      name: listedName(conversation),
      href: href(sessionId),
      sub: title === undefined ? when : `${project.name} · ${when}`,
      value: formatTokenCount(tokens),
    };
  });
}

export function conversationRows(rows: readonly UsageQueryRow[], metric: Metric): ConversationRow[] {
  return rows.map((row) => {
    const tokens = tokensOf(row);
    const cost = row.cost ?? 0;
    const whole = metric === 'cost' ? cost : tokens;
    const families = new Set((row.models ?? []).map(familyOf));
    const project = row.projectName ?? '';
    const place = placeText(project, row.branch);
    return {
      id: row.key!,
      name: row.name ?? place,
      activeMs: row.activeMs ?? 0,
      branch: row.branch,
      cacheHit: cacheHitOf(row),
      calls: row.calls ?? 0,
      cost,
      models: SERIES.filter(series => families.has(series.family)).map(series => series.label).join(', '),
      path: row.projectPath,
      place: row.name === undefined ? undefined : place,
      project,
      started: row.firstCall ?? 0,
      subagents: whole > 0 ? (metric === 'cost' ? row.subagentCost ?? 0 : row.subagentTokens ?? 0) / whole : 0,
      tokens,
    };
  });
}

export type SortId = 'active' | 'cache' | 'calls' | 'cost' | 'models' | 'name' | 'started' | 'subagents' | 'tokens';

export const SORT_LABELS: Record<SortId, string> = {
  name: 'Name',
  active: 'Active time',
  cache: 'Cache hit',
  calls: 'Calls',
  cost: 'Cost',
  models: 'Models',
  started: 'Started',
  subagents: 'Subagents',
  tokens: 'Tokens',
};

/** The phone's "Sort by" rows: its list has no models to sort. */
export const PHONE_SORTS: readonly SortId[] = ['tokens', 'cost', 'started', 'active', 'calls', 'cache', 'subagents', 'name'];

/** What a direction is called: "Largest first". */
export function sortWay({ by, up }: Sort<SortId>): string {
  if (by === 'name' || by === 'models')
    return up ? 'A to Z' : 'Z to A';
  if (by === 'started')
    return up ? 'Oldest first' : 'Latest first';
  return up ? 'Smallest first' : 'Largest first';
}

const NUMBERS: Record<Exclude<SortId, 'models' | 'name'>, (row: ConversationRow) => number> = {
  active: row => row.activeMs,
  cache: row => row.cacheHit ?? -1,
  calls: row => row.calls,
  cost: row => row.cost,
  started: row => row.started,
  subagents: row => row.subagents,
  tokens: row => row.tokens,
};

/** A sorted copy; equal rows come latest first whatever the direction. */
export function sortConversations(rows: readonly ConversationRow[], { by, up }: Sort<SortId>): ConversationRow[] {
  const compare = by === 'name' || by === 'models'
    ? (a: ConversationRow, b: ConversationRow) => a[by].localeCompare(b[by])
    : (a: ConversationRow, b: ConversationRow) => NUMBERS[by](a) - NUMBERS[by](b);
  return [...rows].sort((a, b) => (up ? compare(a, b) : compare(b, a)) || b.started - a.started);
}

/** A share of 0–1: nothing for none, "<1%" under half a percent. */
export function shareText(share: number, none = ''): string {
  if (share === 0)
    return none;
  return share < 0.005 ? '<1%' : formatPercent(share * 100);
}

/** The figure a phone row shows: the sorted one, or the unit's when the sort is by a text or by the day already there. */
export function sortedFigure(row: ConversationRow, by: SortId, metric: Metric): string {
  switch (by === 'name' || by === 'models' || by === 'started' ? metric : by) {
    case 'active': return formatDuration(row.activeMs);
    case 'cache': return cacheHitText(row);
    case 'calls': return formatInteger(row.calls);
    case 'cost': return formatUsdAmount(row.cost);
    case 'subagents': return shareText(row.subagents, '—');
    default: return formatTokenCount(row.tokens);
  }
}

/** The list's search, sort and page: held outside the tab, so that coming back to it finds them. */
export interface ConversationListState {
  page: PageState;
  query: string;
  /** Absent until one is picked: largest first in the unit. */
  sort?: Sort<SortId>;
}

export const NEW_LIST: ConversationListState = { page: { key: '', page: 0 }, query: '' };
