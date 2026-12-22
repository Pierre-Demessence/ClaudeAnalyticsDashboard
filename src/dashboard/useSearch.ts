import { useEffect, useMemo, useState } from 'react';

import type { SearchAnswer } from '@/core/search';

import { anonymizeSearch } from '@/dashboard/anonymize';
import { loadSearch } from '@/dashboard/api';

/** What Browse's search looks through. */
export interface SearchState {
  /** Absent until it has loaded; masked in anonymous mode. */
  answer?: SearchAnswer;
  /** Why it could not be loaded. */
  error?: string;
}

/**
 * The projects and conversations of `/api/search`, asked while `asked` and again when `reloadKey` changes, the last
 * answer staying until the next.
 */
export function useSearch(asked: boolean, anonymous: boolean, reloadKey?: string): SearchState {
  const [answer, setAnswer] = useState<SearchAnswer>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!asked)
      return;
    let cancelled = false;
    const controller = new AbortController();
    loadSearch(controller.signal).then((next) => {
      if (!cancelled) {
        setAnswer(next);
        setError(undefined);
      }
    }, (e: unknown) => {
      if (!cancelled)
        setError(e instanceof Error ? e.message : String(e));
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [asked, reloadKey]);

  const shown = useMemo(() => answer && (anonymous ? anonymizeSearch(answer) : answer), [anonymous, answer]);
  return { answer: shown, error };
}
