import type { UsageQueryRow } from '@/core/usageQuery';
import type { Sort } from '@/dashboard/listSort';
import type { PageState } from '@/dashboard/usePage';

import { dayKey } from '@/core/aggregate';
import { csvText } from '@/dashboard/csv';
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
