import { useCallback, useEffect, useState } from 'react';

import type { PresetId, RangeChoice } from '@/core/range';

import { formatRangeQuery, parseRangeQuery } from '@/core/range';

export const TABS = [
  { id: 'overview', group: 'limits', label: 'Overview' },
  { id: 'weeks', group: 'limits', label: 'Weeks' },
  { id: 'sessions', group: 'limits', label: '5-hour sessions' },
  { id: 'plans', group: 'limits', label: 'Plans' },
  { id: 'calibration', group: 'limits', label: 'Calibration' },
  { id: 'tokens', group: 'usage', label: 'Tokens' },
  { id: 'activity', group: 'usage', label: 'Activity' },
  { id: 'projects', group: 'usage', label: 'Projects' },
  { id: 'conversations', group: 'usage', label: 'Conversations' },
  { id: 'tools', group: 'usage', label: 'Tools' },
  { id: 'insights', group: 'usage', label: 'Insights' },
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
export const HISTORY_TABS = ['weeks', 'tokens', 'activity', 'projects', 'conversations', 'tools', 'insights'] as const;

export type HistoryTabId = (typeof HISTORY_TABS)[number];

/** The usage tabs share one range; Weeks keeps its own, never carried to or from them. */
export type RangeGroup = 'usage' | 'weeks';

/** The ranges picked so far, one per group. */
export type PickedRanges = Partial<Record<RangeGroup, RangeChoice>>;

const GROUPS: Record<HistoryTabId, RangeGroup> = {
  activity: 'usage',
  conversations: 'usage',
  insights: 'usage',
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

/** `#/<id>`, followed by the range its group picked, for a history tab. */
export function tabHref(id: ViewId, picked?: PickedRanges): string {
  const group = rangeGroupOf(id);
  const range = group && picked?.[group];
  return range ? `#/${id}?${formatRangeQuery(range)}` : `#/${id}`;
}

/** The path and the query of a hash, without the `#/` and the `?`. */
function splitHash(hash: string): { path: string; query: string } {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  return { path, query };
}

/** The tab named by a `#/<id>` hash, whatever follows a `?`; Overview for anything else (the range code reads tabs only). `#/costs`, the old Costs tab's link, opens Tokens. */
export function tabFromHash(hash: string): TabId {
  const view = viewFromHash(hash, false);
  return view === 'summary' || view === 'browse' ? 'overview' : view;
}

/** The range named by the hash's query; undefined for none or an invalid one. */
export function rangeFromHash(hash: string): RangeChoice | undefined {
  return parseRangeQuery(splitHash(hash).query);
}

/** What a hash opens: Summary or Browse on a phone for `#/summary` and `#/browse`, else the tab it names; with no view in the hash, or an unknown one, the device's landing: Summary on a phone, Overview on a desktop. */
export function viewFromHash(hash: string, phone: boolean): ViewId {
  const path = splitHash(hash).path;
  if (phone && (path === 'summary' || path === 'browse'))
    return path;
  const id = path === 'costs' ? 'tokens' : path;
  return TABS.find(tab => tab.id === id)?.id ?? (phone ? 'summary' : 'overview');
}

/** Active view, kept in the URL hash so the back button and bookmarks work. */
export function useView(phone: boolean): ViewId {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return viewFromHash(hash, phone);
}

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
  const choose = useCallback((next: RangeChoice) => {
    const tab = tabFromHash(location.hash);
    const group = rangeGroupOf(tab);
    // A hashchange event is what updates the state, so the back button follows the same path.
    if (group)
      location.hash = tabHref(tab, { [group]: next }).slice(1);
  }, []);
  return [picked, choose];
}
