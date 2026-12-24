import { useMemo } from 'react';

import type { SearchAnswer } from '@/core/search';
import type { Loaded } from '@/dashboard/useLoaded';

import { anonymizeSearch } from '@/dashboard/anonymize';
import { loadSearch } from '@/dashboard/api';
import { useLoaded } from '@/dashboard/useLoaded';

/** What Browse's search looks through: masked in anonymous mode. */
export type SearchState = Loaded<SearchAnswer>;

/** The projects and conversations of `/api/search`, asked as `useLoaded` asks. */
export function useSearch(asked: boolean, anonymous: boolean, reloadKey?: string): SearchState {
  const { answer, error } = useLoaded(loadSearch, asked, reloadKey);
  const shown = useMemo(() => answer && (anonymous ? anonymizeSearch(answer) : answer), [anonymous, answer]);
  return { answer: shown, error };
}
