import { useState } from 'react';

/** A page number, and the `resetKey` it was picked under. */
export interface PageState {
  key: string;
  page: number;
}

/**
 * The page of a list of `count` items, back at the first when `resetKey` changes (another range). `held` keeps the page
 * where it outlives the list's component.
 */
export function usePage(count: number, size: number, resetKey: string, held?: readonly [PageState, (next: PageState) => void]) {
  const [own, setOwn] = useState<PageState>({ key: resetKey, page: 0 });
  const [state, setState] = held ?? [own, setOwn];
  const pages = Math.max(1, Math.ceil(count / size));
  const page = Math.min(state.key === resetKey ? state.page : 0, pages - 1);
  return {
    end: Math.min(count, (page + 1) * size),
    page,
    pages,
    start: page * size,
    setPage: (next: number) => setState({ key: resetKey, page: next }),
  };
}
