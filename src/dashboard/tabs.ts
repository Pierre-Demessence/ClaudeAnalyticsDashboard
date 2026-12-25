import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import type { PresetId, RangeChoice } from '@/core/range';
import type { UsageFilter } from '@/core/usageQuery';

import { formatRangeQuery, parseRangeQuery } from '@/core/range';
import { MAX_FILTER_VALUE_LENGTH, MAX_FILTER_VALUES } from '@/core/usageQuery';

export const TABS = [
  { id: 'overview', group: 'limits', label: 'Overview' },
  { id: 'weeks', group: 'limits', label: 'Weeks' },
  { id: 'sessions', group: 'limits', label: '5-hour sessions' },
  { id: 'plans', group: 'limits', label: 'Plans' },
  { id: 'calibration', group: 'limits', label: 'Calibration' },
  { id: 'tokens', group: 'usage', label: 'Tokens' },
  { id: 'activity', group: 'usage', label: 'Activity' },
  { id: 'projects', group: 'usage', label: 'Projects' },
  { id: 'models', group: 'usage', label: 'Models' },
  { id: 'conversations', group: 'usage', label: 'Conversations' },
  { id: 'tools', group: 'usage', label: 'Tools' },
  { id: 'insights', group: 'usage', label: 'Insights' },
  { id: 'year', group: 'usage', label: 'Year in review' },
  { id: 'achievements', group: 'usage', label: 'Achievements' },
] as const;

export type TabId = (typeof TABS)[number]['id'];

/** What the app can open: a tab, or Summary and Browse, the phone's pages that are no tab. */
export type ViewId = 'browse' | 'summary' | TabId;

const PHONE_PAGES = { browse: 'Browse', summary: 'Summary' } as const;

/** The name of a view, in the menu, the bar and the phone's title. */
export const viewLabel = (id: ViewId): string => (id === 'summary' || id === 'browse' ? PHONE_PAGES[id] : TABS.find(tab => tab.id === id)!.label);

/** The menu's two groups, in order: where the plan's limits stand, and what the usage was. */
export const TAB_GROUPS = [
  { id: 'limits', label: 'Limits' },
  { id: 'usage', label: 'Usage' },
] as const;

/** The tabs that read a history range; their links and hashes carry it. */
export const HISTORY_TABS = ['weeks', 'tokens', 'activity', 'projects', 'models', 'conversations', 'tools', 'insights'] as const;

export type HistoryTabId = (typeof HISTORY_TABS)[number];

/** The usage tabs share one range; Weeks keeps its own, never carried to or from them. */
export type RangeGroup = 'usage' | 'weeks';

/** The ranges picked so far, one per group. */
export type PickedRanges = Partial<Record<RangeGroup, RangeChoice>>;

const GROUPS: Record<HistoryTabId, RangeGroup> = {
  activity: 'usage',
  conversations: 'usage',
  insights: 'usage',
  models: 'usage',
  projects: 'usage',
  tokens: 'usage',
  tools: 'usage',
  weeks: 'weeks',
};

/** The preset a group opens on while the hash names no range. */
const DEFAULT_PRESETS: Record<RangeGroup, PresetId> = {
  usage: '4weeks',
  weeks: '3months',
};

export const hasRange = (id: ViewId): id is HistoryTabId => (HISTORY_TABS as readonly ViewId[]).includes(id);

/** The range group of a tab; undefined for a tab without a range. */
export const rangeGroupOf = (id: ViewId): RangeGroup | undefined => (hasRange(id) ? GROUPS[id] : undefined);

/** What a history tab shows while the hash names no range. */
export const defaultChoice = (id: HistoryTabId): RangeChoice => ({ back: 0, kind: 'preset', preset: DEFAULT_PRESETS[GROUPS[id]] });

/** The history tabs the filters and the unit apply to; their links and hashes carry both. */
export const FILTER_TABS = ['tokens', 'activity', 'projects', 'models', 'conversations', 'tools', 'insights'] as const satisfies readonly HistoryTabId[];

/** The filters and the unit picked, one set for every filter tab. */
export interface PickedFilters extends UsageFilter {
  /** `usd`: usage at API prices; absent: in tokens. */
  unit?: 'usd';
}

export const hasFilters = (id: ViewId): boolean => (FILTER_TABS as readonly ViewId[]).includes(id);

/** The hash's query parameter of each filter. */
const FILTER_PARAMS = [['project', 'projects'], ['branch', 'branches'], ['model', 'models']] as const;

/** The hash query of the filters and the unit, without the `?`; empty for none. */
function formatFilterQuery(filters: PickedFilters): string {
  const params = new URLSearchParams();
  for (const [name, kind] of FILTER_PARAMS) {
    for (const value of filters[kind] ?? [])
      params.append(name, value);
  }
  if (filters.unit)
    params.set('unit', filters.unit);
  return params.toString();
}

/** The tabs whose rows open a page, at `#/<id>/<key>`. */
const PAGE_TABS: readonly string[] = ['conversations', 'projects'];

/**
 * `#/<id>`, followed by the range its group picked, for a history tab, and by the filters and the unit, for a filter
 * tab. With `page`, the link of the page that the key opens under the tab.
 */
export function tabHref(id: ViewId, picked?: PickedRanges, filters?: PickedFilters, page?: string): string {
  const group = rangeGroupOf(id);
  const range = group && picked?.[group];
  const path = page === undefined ? id : `${id}/${encodeURIComponent(page)}`;
  const query = [range && formatRangeQuery(range), filters && hasFilters(id) && formatFilterQuery(filters)].filter(Boolean).join('&');
  return query ? `#/${path}?${query}` : `#/${path}`;
}

/** The path and the query of a hash, without the `#/` and the `?`. */
function splitHash(hash: string): { path: string; query: string } {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  return { path, query };
}

/** A key as the hash writes it; a hand-typed one that does not decode stays as it is. */
function decodeKey(key: string): string {
  try {
    return decodeURIComponent(key);
  }
  catch {
    return key;
  }
}

/** The view's name in the hash's path and, under a tab with pages, the key of the page opened. */
function viewPath(hash: string): { id: string; page?: string } {
  const { path } = splitHash(hash);
  const slash = path.indexOf('/');
  const id = path.slice(0, slash);
  if (slash < 0 || !PAGE_TABS.includes(id))
    return { id: path };
  const key = path.slice(slash + 1);
  return key ? { id, page: decodeKey(key) } : { id };
}

/** The year in review of one year, at `#/year?year=2025`; `#/year` opens on the one the review picks. */
export const yearHref = (year: number) => `#/year?year=${year}`;

/** The year the hash asks the review for; undefined for none or one that is no four-digit year. */
export function yearFromHash(hash: string): number | undefined {
  const year = new URLSearchParams(splitHash(hash).query).get('year');
  return year !== null && /^\d{4}$/.test(year) ? Number(year) : undefined;
}

/** The key of the page the hash opens; undefined on a tab itself. */
export const pageFromHash = (hash: string): string | undefined => viewPath(hash).page;

/** The tab named by a `#/<id>` hash, its pages included, whatever follows a `?`; Overview for anything else (the range code reads tabs only). `#/costs`, the old Costs tab's link, opens Tokens. */
export function tabFromHash(hash: string): TabId {
  const view = viewFromHash(hash, false);
  return view === 'summary' || view === 'browse' ? 'overview' : view;
}

/** The range named by the hash's query; undefined for none or an invalid one. */
export function rangeFromHash(hash: string): RangeChoice | undefined {
  return parseRangeQuery(splitHash(hash).query);
}

/** The filters and the unit named by the hash's query. A value the server would refuse is left out, so that an edited link still loads. */
export function filtersFromHash(hash: string): PickedFilters {
  const params = new URLSearchParams(splitHash(hash).query);
  const filters: PickedFilters = {};
  for (const [name, kind] of FILTER_PARAMS) {
    const values = [...new Set(params.getAll(name))]
      .filter(value => value !== '' && value.length <= MAX_FILTER_VALUE_LENGTH)
      .slice(0, MAX_FILTER_VALUES);
    if (values.length > 0)
      filters[kind] = values;
  }
  if (params.get('unit') === 'usd')
    filters.unit = 'usd';
  return filters;
}

/** What a hash opens: Summary or Browse on a phone for `#/summary` and `#/browse`, else the tab it names; with no view in the hash, or an unknown one, the device's landing: Summary on a phone, Overview on a desktop. */
export function viewFromHash(hash: string, phone: boolean): ViewId {
  const path = viewPath(hash).id;
  if (phone && (path === 'summary' || path === 'browse'))
    return path;
  const id = path === 'costs' ? 'tokens' : path;
  return TABS.find(tab => tab.id === id)?.id ?? (phone ? 'summary' : 'overview');
}

function onHashChange(changed: () => void): () => void {
  window.addEventListener('hashchange', changed);
  return () => window.removeEventListener('hashchange', changed);
}

/**
 * The URL's hash, kept up to date. Read at render, so the view and the page key agree: a browser renders between two
 * listeners of one change, and a state of each would pair a tab with the page of another.
 */
const useHash = (): string => useSyncExternalStore(onHashChange, () => location.hash);

/** Active view, kept in the URL hash so the back button and bookmarks work. */
export const useView = (phone: boolean): ViewId => viewFromHash(useHash(), phone);

/** The year asked of the year in review, kept in the URL hash like the view. */
export const useHashYear = (): number | undefined => yearFromHash(useHash());

/** The key of the open page, kept in the URL hash like the view. */
export const usePageKey = (): string | undefined => pageFromHash(useHash());

/** `picked` with the open tab's group read from `hash`; the other group is untouched. */
function pickedFromHash(picked: PickedRanges, hash: string): PickedRanges {
  const group = rangeGroupOf(tabFromHash(hash));
  if (!group)
    return picked;
  const choice = rangeFromHash(hash);
  if (!choice) {
    const { [group]: _dropped, ...rest } = picked;
    return rest;
  }
  return { ...picked, [group]: choice };
}

/** `filters` as `hash` names them when it opens a filter tab; any other tab has none in its hash and leaves them. */
function filtersPickedFrom(filters: PickedFilters, hash: string): PickedFilters {
  return hasFilters(tabFromHash(hash)) ? filtersFromHash(hash) : filters;
}

/**
 * Writes a new range or new filters into the open tab's hash, keeping what is not given. The hashchange event is
 * what updates the states, so the back button follows the same path.
 */
function writeHash({ filters, range }: { filters?: PickedFilters; range?: RangeChoice }): void {
  const tab = tabFromHash(location.hash);
  const group = rangeGroupOf(tab);
  if (!group)
    return;
  const written = range ?? rangeFromHash(location.hash);
  location.hash = tabHref(tab, written && { [group]: written }, filters ?? filtersFromHash(location.hash), pageFromHash(location.hash)).slice(1);
}

/**
 * The history ranges, one per group (`usage`, `weeks`), kept in the hash's query
 * (`#/tokens?range=week`) so back, reload and bookmarks restore them. Choosing a
 * range writes it into the current tab's hash, and the links of its group's tabs
 * carry it from there; a tab of another group, or without a range, has none in its
 * hash, so what was picked is kept while it is open. A group is absent from the
 * result while none was picked: its tabs then open on the group's preset.
 */
export function useRangeChoice(): [PickedRanges, (choice: RangeChoice) => void] {
  const [picked, setPicked] = useState(() => pickedFromHash({}, location.hash));
  useEffect(() => {
    const onChange = () => setPicked(previous => pickedFromHash(previous, location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const choose = useCallback((range: RangeChoice) => writeHash({ range }), []);
  return [picked, choose];
}

/**
 * The filters and the unit, kept in the hash's query beside the range
 * (`#/tokens?range=week&project=<key>&unit=usd`) so back, reload and bookmarks restore
 * them. Changing them writes them into the current tab's hash, and the links of the
 * filter tabs carry them from there; another tab has none in its hash, so what was
 * picked is kept while it is open.
 */
export function useFilterChoice(): [PickedFilters, (filters: PickedFilters) => void] {
  const [filters, setFilters] = useState(() => filtersPickedFrom({}, location.hash));
  useEffect(() => {
    const onChange = () => setFilters(previous => filtersPickedFrom(previous, location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const choose = useCallback((next: PickedFilters) => writeHash({ filters: next }), []);
  return [filters, choose];
}
