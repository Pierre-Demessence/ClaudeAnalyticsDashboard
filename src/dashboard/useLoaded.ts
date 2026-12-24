import { useEffect, useState } from 'react';

/** What a stored-data route answered. */
export interface Loaded<T> {
  /** Absent until it has loaded. */
  answer?: T;
  /** Why it could not be loaded. */
  error?: string;
}

/**
 * What `load` answers, asked while `asked` and again when `reloadKey` changes, the last answer staying until the next.
 * `load` must keep its identity from one render to the next.
 */
export function useLoaded<T>(load: (signal: AbortSignal) => Promise<T>, asked: boolean, reloadKey?: string): Loaded<T> {
  const [answer, setAnswer] = useState<T>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!asked)
      return;
    let cancelled = false;
    const controller = new AbortController();
    load(controller.signal).then((next) => {
      if (!cancelled) {
        setAnswer(() => next);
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
  }, [asked, load, reloadKey]);

  return { answer, error };
}
