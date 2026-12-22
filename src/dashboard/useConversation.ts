import { useEffect, useMemo, useState } from 'react';

import type { ConversationPage } from '@/core/conversation';

import { anonymizeConversation } from '@/dashboard/anonymize';
import { loadConversation } from '@/dashboard/api';

/** The open conversation page's data. */
export interface ConversationState {
  /** Why it could not be loaded. */
  error?: string;
  /** The key is of no stored conversation. */
  missing: boolean;
  /** Absent until it has loaded; masked in anonymous mode. */
  page?: ConversationPage;
}

/**
 * The conversation `key` names, from `/api/conversation`, loaded again when `reloadKey` changes while the one shown
 * stays. Nothing is fetched without a key.
 */
export function useConversation(key: string | undefined, anonymous: boolean, reloadKey?: string): ConversationState {
  const [answer, setAnswer] = useState<{ key: string; page?: ConversationPage }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();

  useEffect(() => {
    if (key === undefined)
      return;
    let cancelled = false;
    const controller = new AbortController();
    loadConversation(key, controller.signal).then((page) => {
      if (!cancelled) {
        setAnswer({ key, page });
        setFailure(undefined);
      }
    }, (e: unknown) => {
      if (!cancelled)
        setFailure({ key, message: e instanceof Error ? e.message : String(e) });
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [key, reloadKey]);

  const held = answer && answer.key === key ? answer : undefined;
  const page = useMemo(() => held?.page && (anonymous ? anonymizeConversation(held.page) : held.page), [anonymous, held]);

  return {
    error: failure && failure.key === key ? failure.message : undefined,
    missing: held !== undefined && held.page === undefined,
    page,
  };
}
