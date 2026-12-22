import type { UsageQueryRow } from '@/core/usageQuery';
import type { HistoryView } from '@/dashboard/history';
import type { Sort } from '@/dashboard/listSort';
import type { PageState } from '@/dashboard/usePage';

import { dayKey } from '@/core/aggregate';
import { MAX_FILTER_VALUE_LENGTH } from '@/core/usageQuery';
import { csvText } from '@/dashboard/csv';
import { formatInteger, formatLastDay } from '@/dashboard/format';
import { cacheHitOf, tokensOf } from '@/dashboard/usageData';

/** A project as the list shows it, over the calls of the range that match the filters. */
export interface ProjectRow {
  id: string;
  name: string;
  activeDays: number;
  /** Share (0–1) of the input read from the cache; absent without any input. */
  cacheHit?: number;
  conversations: number;
  cost: number;
  /** Time (ms) of its last call. */
  lastCall: number;
  /** Its directory. */
  path: string;
  tokens: number;
}

export function projectRows(rows: readonly UsageQueryRow[]): ProjectRow[] {
  return rows.map(row => ({
    id: row.key!,
    name: row.name ?? '',
    activeDays: row.activeDays ?? 0,
    cacheHit: cacheHitOf(row),
    conversations: row.conversations ?? 0,
    cost: row.cost ?? 0,
    lastCall: row.lastCall ?? 0,
    path: row.path ?? '',
    tokens: tokensOf(row),
  }));
}

/** What a phone row says under a project's name: "142 conversations · today". */
export function projectLine(conversations: number, lastCall: number, now: number): string {
  return `${formatInteger(conversations)} ${conversations === 1 ? 'conversation' : 'conversations'} · ${formatLastDay(lastCall, now, 'today')}`;
}

/** When the project was last used and on which branch, from rows keyed by branch. */
export function lastActive(rows: readonly UsageQueryRow[]): { at: number; branch?: string } | undefined {
  let last: UsageQueryRow | undefined;
  for (const row of rows) {
    if (!last || (row.lastCall ?? 0) > (last.lastCall ?? 0))
      last = row;
  }
  return last && { at: last.lastCall ?? 0, branch: last.name };
}

/** No project has this key: the server's answer names none, or the key is longer than any it takes. */
export function isMissingProject(key: string, { history }: Pick<HistoryView, 'history'>): boolean {
  return key.length > MAX_FILTER_VALUE_LENGTH || (history !== undefined && history.project === undefined);
}

export type ProjectSortId = 'cache' | 'conversations' | 'cost' | 'days' | 'last' | 'name' | 'tokens';

const NUMBERS: Record<Exclude<ProjectSortId, 'name'>, (row: ProjectRow) => number> = {
  cache: row => row.cacheHit ?? -1,
  conversations: row => row.conversations,
  cost: row => row.cost,
  days: row => row.activeDays,
  last: row => row.lastCall,
  tokens: row => row.tokens,
};

/** A sorted copy; equal rows come latest active first whatever the direction. */
export function sortProjects(rows: readonly ProjectRow[], { by, up }: Sort<ProjectSortId>): ProjectRow[] {
  const compare = by === 'name'
    ? (a: ProjectRow, b: ProjectRow) => a.name.localeCompare(b.name)
    : (a: ProjectRow, b: ProjectRow) => NUMBERS[by](a) - NUMBERS[by](b);
  return [...rows].sort((a, b) => (up ? compare(a, b) : compare(b, a)) || b.lastCall - a.lastCall);
}

/** The list's rows as CSV, in the order given. */
export function projectsCsv(rows: readonly ProjectRow[], timeZone: string): string {
  const head = ['project', 'path', 'conversations', 'active_days', 'tokens', 'api_cost_usd', 'cache_hit_percent', 'last_active'];
  const lines = rows.map(row => [row.name, row.path, row.conversations, row.activeDays, row.tokens, row.cost.toFixed(4), row.cacheHit === undefined ? '' : (row.cacheHit * 100).toFixed(1), dayKey(row.lastCall, timeZone)]);
  return csvText([head, ...lines]);
}

/** The list's sort and page: held outside the tab, so that coming back to it finds them. */
export interface ProjectListState {
  page: PageState;
  /** Absent until one is picked: largest first in the unit. */
  sort?: Sort<ProjectSortId>;
}

export const NEW_PROJECT_LIST: ProjectListState = { page: { key: '', page: 0 } };
