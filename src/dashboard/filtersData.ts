import type { UsageAnswers, UsageQueryName } from '@/core/usageQueries';
import type { HistoryView } from '@/dashboard/history';
import type { PickedFilters } from '@/dashboard/tabs';

import { modelLabel } from '@/dashboard/models';
import { tokensOf } from '@/dashboard/usageData';

export type FilterKind = 'branches' | 'models' | 'projects';

/** The filters in the order shown; `search` words the search field of a list long enough to need one. */
const FILTER_KINDS: readonly { kind: FilterKind; label: string; search?: string }[] = [
  { kind: 'projects', label: 'Project', search: 'Search projects' },
  { kind: 'models', label: 'Model' },
  { kind: 'branches', label: 'Branch', search: 'Search branches' },
];

const OPTION_QUERIES: Record<FilterKind, UsageQueryName> = { branches: 'branchOptions', models: 'modelOptions', projects: 'projectOptions' };

/** What a picked value the range lacks reads. */
export const NOT_IN_RANGE = 'Not in this range';

/** A project's or a branch's name, as an earlier range showed it. */
export interface SeenName {
  name: string;
  /** A project's path. */
  path?: string;
  /** The project a branch belongs to. */
  project?: string;
}

export interface FilterOption {
  key: string;
  /** Absent for a value the range lacks whose name was not seen. */
  name?: string;
  path?: string;
  project?: string;
  /** Absent for a picked value the range lacks. */
  tokens?: number;
}

/** Keeps the names of the range's projects and branches, so that a value picked stays named over a range that lacks it. Only unmasked answers belong here. */
export function rememberNames(seen: Map<string, SeenName>, usage: UsageAnswers): void {
  for (const { name, key, path } of usage.projectOptions ?? []) {
    if (key && name !== undefined)
      seen.set(key, { name, path });
  }
  for (const { name, key, projectName } of usage.branchOptions ?? []) {
    if (key && name !== undefined)
      seen.set(key, { name, project: projectName });
  }
}

/** The filters of a view: a project page is one project, so it has no Project filter, and Models no Model filter. */
export const filterKinds = (projectPage = false, modelsPage = false) => FILTER_KINDS.filter(({ kind }) => !(projectPage && kind === 'projects') && !(modelsPage && kind === 'models'));

/**
 * A filter's options: the range's values by tokens, then the picked values it lacks, named from `seen`. A call without
 * a branch gives no option. Undefined while the range's values have not arrived. On a project page the range's
 * branches are all the page's, so none names its project.
 */
export function filterOptions(kind: FilterKind, usage: UsageAnswers | undefined, picked: readonly string[], seen?: ReadonlyMap<string, SeenName>, projectPage = false): FilterOption[] | undefined {
  const rows = usage?.[OPTION_QUERIES[kind]];
  if (!rows)
    return undefined;
  const options: FilterOption[] = rows
    .filter(row => row.key)
    .map(row => ({
      name: kind === 'models' ? modelLabel(row.key!) : row.name,
      key: row.key!,
      path: row.path,
      project: kind === 'branches' && !projectPage ? row.projectName : undefined,
      tokens: tokensOf(row),
    }))
    .sort((a, b) => b.tokens - a.tokens || (a.name ?? '').localeCompare(b.name ?? ''));
  const inRange = new Set(options.map(option => option.key));
  const absent = picked
    .filter(key => !inRange.has(key))
    .map(key => (kind === 'models' ? { name: modelLabel(key), key } : { key, ...seen?.get(key) }));
  return [...options, ...absent];
}

/** The options with those of `first` moved to the top, both parts keeping their order. */
export function firstOf(options: readonly FilterOption[], first: readonly string[]): FilterOption[] {
  const top = new Set(first);
  return [...options.filter(option => top.has(option.key)), ...options.filter(option => !top.has(option.key))];
}

/** What a filter holds, in a few words. The count stands apart from the name, so that a long name can give way to it. */
export interface PickedText {
  /** "All", or the largest value picked. */
  name: string;
  /** How many values are picked besides it, as "+2". */
  more?: string;
}

export function pickedText(options: readonly FilterOption[] | undefined, picked: readonly string[]): PickedText {
  if (picked.length === 0)
    return { name: 'All' };
  if (!options)
    return { name: '…' };
  const first = options.find(option => picked.includes(option.key));
  const name = first?.name ?? NOT_IN_RANGE;
  return picked.length > 1 ? { name, more: `+${picked.length - 1}` } : { name };
}

/** Drops every filter the view shows; the unit stays, as do the filters it carries without showing them. */
export function clearFilters({ filters, modelsPage, onFilter, projectPage }: Pick<HistoryView, 'filters' | 'modelsPage' | 'onFilter' | 'projectPage'>) {
  const unit = filters?.unit;
  if (modelsPage)
    onFilter?.({ models: filters?.models, unit });
  else
    onFilter?.(projectPage ? { projects: filters?.projects, unit } : { unit });
}

/** How many values are picked, over all the filters a view shows. */
export const pickedCount = (filters: PickedFilters | undefined, projectPage = false, modelsPage = false) => filterKinds(projectPage, modelsPage).reduce((count, { kind }) => count + (filters?.[kind]?.length ?? 0), 0);
