import { useEffect, useMemo, useState } from 'react';

import type { Range, RangeChoice, RangeContext } from '@/core/range';
import type { RangedSummary } from '@/core/ranged';
import type { Summary } from '@/dashboard/api';
import type { TabId } from '@/dashboard/tabs';

import { includesNow, resolveRange } from '@/core/range';
import { anonymizeRanged } from '@/dashboard/anonymize';
import { loadRange } from '@/dashboard/api';
import { defaultChoice, hasRange, useRangeChoice } from '@/dashboard/tabs';

/** The sections the history tabs read: the views of a range. */
export type History = Omit<RangedSummary, 'range'>;

/** A history tab's data and the range controls. */
export interface HistoryView {
  /** What the user picked, or the tab's own preset; absent on a tab without a range. */
  choice?: RangeChoice;
  ctx: RangeContext;
  /** Why the range could not be loaded. */
  error?: string;
  /** The range's data; absent until the tab's first range has loaded, and on a tab without a range. */
  history?: History;
  /** The range's data has not arrived yet: `history`, when present, is the previous one. */
  loading: boolean;
  onChoose: (choice: RangeChoice) => void;
  /** What the user picked, kept while a tab without a range is open: the other tabs' links carry it. */
  picked?: RangeChoice;
  /** The span of `choice`, now. */
  range?: Range;
}

/** What a history tab's content reads: a view whose range and data have arrived. */
export type LoadedView = HistoryView & Required<Pick<HistoryView, 'choice' | 'history' | 'range'>>;

export function rangeContext(summary: Summary): RangeContext {
  return {
    firstMessage: summary.rangeBasis.firstMessage,
    now: Date.parse(summary.generatedAt),
    resets: summary.rangeBasis.resets,
    timeZone: summary.timeZone,
  };
}

/**
 * The history tabs' data. A history tab reads the range in the hash or, without
 * one, its own preset, and `/api/range` answers; the previous data stays until
 * then. A range that includes now is loaded again at each summary reload.
 * `summary` is the one shown, `anonymous` masks the ranged data the same way,
 * and `tab` is the open tab: nothing is fetched while it does not read a range.
 */
export function useHistoryView(summary: Summary | undefined, anonymous: boolean, tab: TabId): HistoryView | undefined {
  const [picked, onChoose] = useRangeChoice();
  const [answer, setAnswer] = useState<{ data: RangedSummary; key: string }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();

  const choice = hasRange(tab) ? picked ?? defaultChoice(tab) : undefined;
  const ctx = useMemo(() => summary && rangeContext(summary), [summary]);
  const range = useMemo(() => (choice && ctx ? resolveRange(choice, ctx) : undefined), [choice, ctx]);
  const from = range?.from;
  const to = range?.to;
  const key = range && `${range.from}-${range.to}`;
  // Reloads with the summary only while new messages can still change the range.
  const generatedAt = range && ctx && includesNow(range, ctx.now) ? summary?.generatedAt : undefined;

  useEffect(() => {
    if (from === undefined || to === undefined)
      return;
    let cancelled = false;
    const controller = new AbortController();
    loadRange({ from, to }, controller.signal).then((data) => {
      if (!cancelled) {
        setAnswer({ data, key: `${from}-${to}` });
        setFailure(undefined);
      }
    }, (e: unknown) => {
      if (!cancelled)
        setFailure({ key: `${from}-${to}`, message: e instanceof Error ? e.message : String(e) });
    });
    return () => {
      cancelled = true;
      // A range left behind (stepping quickly) need not be computed by the server.
      controller.abort();
    };
  }, [from, to, generatedAt]);

  const ranged = useMemo(() => answer && (anonymous ? anonymizeRanged(answer.data) : answer.data), [anonymous, answer]);

  if (!summary || !ctx)
    return undefined;
  return {
    choice,
    ctx,
    error: failure?.key === key ? failure?.message : undefined,
    history: range ? ranged : undefined,
    loading: range !== undefined && answer?.key !== key && failure?.key !== key,
    onChoose,
    picked,
    range,
  };
}
