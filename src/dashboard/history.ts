import { useEffect, useMemo, useState } from 'react';

import type { Range, RangeChoice, RangeContext } from '@/core/range';
import type { RangedSummary } from '@/core/ranged';
import type { Summary } from '@/dashboard/api';
import type { PickedRanges, TabId } from '@/dashboard/tabs';

import { includesNow, resolveRange } from '@/core/range';
import { anonymizeRanged } from '@/dashboard/anonymize';
import { loadRange } from '@/dashboard/api';
import { defaultChoice, hasRange, rangeGroupOf, useRangeChoice } from '@/dashboard/tabs';

/** The sections the history tabs read: the views of a range. */
export type History = Omit<RangedSummary, 'range'>;

/** A history tab's data and the range controls. */
export interface HistoryView {
  /** What the user picked, or the group's preset; absent on a tab without a range. */
  choice?: RangeChoice;
  ctx: RangeContext;
  /** Why the range could not be loaded. */
  error?: string;
  /** The range's data; absent until the tab's first range has loaded, and on a tab without a range. */
  history?: History;
  /** The range's data has not arrived yet: `history`, when present, is the previous one. */
  loading: boolean;
  onChoose: (choice: RangeChoice) => void;
  /** What the user picked, per range group, kept while another tab is open: the links of the group's tabs carry it. */
  picked?: PickedRanges;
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

/** A range's data as `/api/range` answers it. */
export interface RangeData {
  /** Why the range could not be loaded. */
  error?: string;
  /** The range's data, masked in anonymous mode; the previous range's while the new one loads, absent before the first. */
  history?: RangedSummary;
  /** The range's data has not arrived yet: `history`, when present, is the previous one. */
  loading: boolean;
}

/**
 * The data of `range` from `/api/range`, masked the same way as the summary when
 * `anonymous`; the previous data stays until the answer arrives, and a range left
 * behind is aborted. `reloadKey` fetches the same range again when it changes: the
 * caller gives one only while new messages can still change the range. Nothing is
 * fetched without a range.
 */
export function useRangeData(range: Range | undefined, anonymous: boolean, reloadKey?: string): RangeData {
  const [answer, setAnswer] = useState<{ data: RangedSummary; key: string }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();

  const from = range?.from;
  const to = range?.to;
  const key = range && `${range.from}-${range.to}`;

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
  }, [from, to, reloadKey]);

  const ranged = useMemo(() => answer && (anonymous ? anonymizeRanged(answer.data) : answer.data), [anonymous, answer]);

  return {
    error: failure?.key === key ? failure?.message : undefined,
    history: range ? ranged : undefined,
    loading: range !== undefined && answer?.key !== key && failure?.key !== key,
  };
}

/**
 * The history tabs' data. A history tab reads the range its group picked in the
 * hash or, without one, the group's preset, and `/api/range` answers; the
 * previous data stays until then. A range that includes now is loaded again at
 * each summary reload. `summary` is the one shown, `anonymous` masks the ranged
 * data the same way, and `tab` is the open tab: nothing is fetched while it does
 * not read a range.
 */
export function useHistoryView(summary: Summary | undefined, anonymous: boolean, tab: TabId): HistoryView | undefined {
  const [picked, onChoose] = useRangeChoice();

  const group = rangeGroupOf(tab);
  const choice = group && hasRange(tab) ? picked[group] ?? defaultChoice(tab) : undefined;
  const ctx = useMemo(() => summary && rangeContext(summary), [summary]);
  const range = useMemo(() => (choice && ctx ? resolveRange(choice, ctx) : undefined), [choice, ctx]);
  // Reloads with the summary only while new messages can still change the range.
  const reloadKey = range && ctx && includesNow(range, ctx.now) ? summary?.generatedAt : undefined;
  const { error, history, loading } = useRangeData(range, anonymous, reloadKey);

  if (!summary || !ctx)
    return undefined;
  return { choice, ctx, error, history, loading, onChoose, picked, range };
}
