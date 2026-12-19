import { useCallback, useEffect, useState } from 'react';

import type { PresetId, RangeChoice } from '@/core/range';

import { formatRangeQuery, parseRangeQuery } from '@/core/range';

export const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'activity', label: 'Activity' },
  { id: 'costs', label: 'Costs' },
  { id: 'tokens', label: 'Tokens' },
  { id: 'weeks', label: 'Weeks' },
  { id: 'plans', label: 'Plans' },
  { id: 'calibration', label: 'Calibration' },
] as const;

export type TabId = (typeof TABS)[number]['id'];

/** The tabs that read a history range; their links and hashes carry it. */
export const HISTORY_TABS = ['activity', 'costs', 'tokens', 'weeks'] as const;

export type HistoryTabId = (typeof HISTORY_TABS)[number];

/** The usage tabs share one range; Weeks keeps its own, never carried to or from them. */
export type RangeGroup = 'usage' | 'weeks';

/** The ranges picked so far, one per group. */
export type PickedRanges = Partial<Record<RangeGroup, RangeChoice>>;

const GROUPS: Record<HistoryTabId, RangeGroup> = {
  activity: 'usage',
  costs: 'usage',
  tokens: 'usage',
  weeks: 'weeks',
};

/** The preset a group opens on while the hash names no range. */
const DEFAULT_PRESETS: Record<RangeGroup, PresetId> = {
  usage: '4weeks',
  weeks: '3months',
};

export const hasRange = (id: TabId): id is HistoryTabId => (HISTORY_TABS as readonly TabId[]).includes(id);

/** The range group of a tab; undefined for a tab without a range. */
export const rangeGroupOf = (id: TabId): RangeGroup | undefined => (hasRange(id) ? GROUPS[id] : undefined);

/** What a history tab shows while the hash names no range. */
export const defaultChoice = (id: HistoryTabId): RangeChoice => ({ back: 0, kind: 'preset', preset: DEFAULT_PRESETS[GROUPS[id]] });

/** `#/<id>`, followed by the range its group picked, for a history tab. */
export function tabHref(id: TabId, picked?: PickedRanges): string {
  const group = rangeGroupOf(id);
  const range = group && picked?.[group];
  return range ? `#/${id}?${formatRangeQuery(range)}` : `#/${id}`;
}

/** The path and the query of a hash, without the `#/` and the `?`. */
function splitHash(hash: string): { path: string; query: string } {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  return { path, query };
}

/** The tab named by a `#/<id>` hash, whatever follows a `?`; Overview for anything else. */
export function tabFromHash(hash: string): TabId {
  const id = splitHash(hash).path;
  return TABS.find(tab => tab.id === id)?.id ?? 'overview';
}

/** The range named by the hash's query; undefined for none or an invalid one. */
export function rangeFromHash(hash: string): RangeChoice | undefined {
  return parseRangeQuery(splitHash(hash).query);
}

/** Active tab, kept in the URL hash so the back button and bookmarks work. */
export function useTab(): TabId {
  const [tab, setTab] = useState(() => tabFromHash(location.hash));
  useEffect(() => {
    const onChange = () => setTab(tabFromHash(location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return tab;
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
