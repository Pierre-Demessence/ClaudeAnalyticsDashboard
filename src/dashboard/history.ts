import { useEffect, useMemo, useState } from 'react';

import type { Range, RangeChoice, RangeContext } from '@/core/range';
import type { RangedSummary } from '@/core/ranged';
import type { UsageView } from '@/core/usageQueries';
import type { RangeAsk, Summary } from '@/dashboard/api';
import type { SeenName } from '@/dashboard/filtersData';
import type { PickedFilters, PickedRanges, TabId } from '@/dashboard/tabs';

import { includesNow, previousRange, resolveRange } from '@/core/range';
import { USAGE_VIEWS } from '@/core/usageQueries';
import { anonymizeRanged } from '@/dashboard/anonymize';
import { loadRange } from '@/dashboard/api';
import { rememberNames } from '@/dashboard/filtersData';
import { defaultChoice, hasFilters, hasRange, rangeGroupOf, useFilterChoice, useRangeChoice } from '@/dashboard/tabs';

/** The data of a range: the sections the history tabs read. */
export type History = RangedSummary;

/** A history tab's data and the range controls. */
export interface HistoryView {
  /** What the user picked, or the group's preset; absent on a tab without a range. */
  choice?: RangeChoice;
  ctx: RangeContext;
  /** Why the range could not be loaded. */
  error?: string;
  /** The filters and the unit picked, kept while another tab is open: the links of the filter tabs carry them. */
  filters?: PickedFilters;
  /**
   * The range's data; absent until the tab's first range has loaded, and on a tab without a range. Its own `range`
   * and `previous` are those of the data, behind `range` while a new one loads.
   */
  history?: History;
  /** The range's data has not arrived yet: `history`, when present, is the previous one. */
  loading: boolean;
  /** Models is open: it sets every model side by side, in both units, so it has no Model filter and no unit switch. */
  modelsPage?: boolean;
  onChoose: (choice: RangeChoice) => void;
  /** Replaces the filters and the unit; the range stays. */
  onFilter?: (filters: PickedFilters) => void;
  /** A project's page is open: it is one project, so it has no Project filter. */
  projectPage?: boolean;
  /** What the user picked, per range group, kept while another tab is open: the links of the group's tabs carry it. */
  picked?: PickedRanges;
  /** The span of `choice`, now. */
  range?: Range;
  /** The names of the projects and branches shown so far, for the values picked that the range lacks; none with names hidden. */
  seen?: ReadonlyMap<string, SeenName>;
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
 * What tells two answers apart. The end of the previous period is left out: while the range includes now it moves
 * with it, and that answer replaces the one shown without dimming it.
 */
const identityOf = (range: Range, { filter, page, previous, view }: RangeAsk) => JSON.stringify([range, view, page, filter, previous?.from]);

/** An answer of `/api/range`, with what was asked. */
interface Answer {
  asked: RangeAsk;
  data: RangedSummary;
  range: Range;
}

/**
 * The data of `range` from `/api/range`, masked the same way as the summary when
 * `anonymous`; the previous data stays until the answer arrives, and a range left
 * behind is aborted. Each view's last answer is kept, so that coming back to it
 * shows it at once while it is asked again; a project page's only for the same
 * project. `asked` is what the request holds
 * besides the range. `reloadKey` fetches the same range
 * again when it changes: the caller gives one only while new messages can still
 * change the range. Nothing is fetched without a range.
 */
export function useRangeData(range: Range | undefined, anonymous: boolean, reloadKey?: string, asked: RangeAsk = {}): RangeData {
  // `last` serves the tabs that read no usage answers: any view's answer does.
  const [answers, setAnswers] = useState<{ byView: Partial<Record<UsageView, Answer>>; last?: Answer }>({ byView: {} });
  const [failure, setFailure] = useState<{ identity: string; message: string }>();

  const identity = range && identityOf(range, asked);
  const request = range && JSON.stringify([range, asked]);

  useEffect(() => {
    if (request === undefined)
      return;
    const [wanted, ask] = JSON.parse(request) as [Range, RangeAsk];
    let cancelled = false;
    const controller = new AbortController();
    loadRange(wanted, controller.signal, ask).then((data) => {
      if (!cancelled) {
        const got = { asked: ask, data, range: wanted };
        setAnswers(({ byView }) => ({ byView: ask.view ? { ...byView, [ask.view]: got } : byView, last: got }));
        setFailure(undefined);
      }
    }, (e: unknown) => {
      if (!cancelled)
        setFailure({ identity: identityOf(wanted, ask), message: e instanceof Error ? e.message : String(e) });
    });
    return () => {
      cancelled = true;
      // A range left behind (stepping quickly) need not be computed by the server.
      controller.abort();
    };
  }, [request, reloadKey]);

  const kept = asked.view ? answers.byView[asked.view] : answers.last;
  // Another project's page has nothing to show for this one.
  const answer = kept && (asked.page === undefined || kept.asked.page === asked.page) ? kept : undefined;
  const ranged = useMemo(() => answer && (anonymous ? anonymizeRanged(answer.data) : answer.data), [anonymous, answer]);

  // A tab that reads no usage answers is served by the answer of any view and filter: both touch only `usage` and
  // `insights`, which it does not read.
  const held = answer && identityOf(answer.range, asked.view ? answer.asked : { filter: asked.filter });

  return {
    error: failure && failure.identity === identity ? failure.message : undefined,
    history: range ? ranged : undefined,
    loading: range !== undefined && held !== identity && failure?.identity !== identity,
  };
}

/**
 * The history tabs' data. A history tab reads the range its group picked in the
 * hash or, without one, the group's preset, and `/api/range` answers, with the
 * usage queries of the tab's view, under the picked filters on a filter tab; the
 * previous data stays until then, and each view's own is shown again at once. A range that includes
 * now is loaded again at each summary reload. `summary` is the one shown,
 * `anonymous` masks the ranged data the same way, and `tab` is the open tab:
 * nothing is fetched while it does not read a range. `page` is the key of the
 * page open within the tab: a project's follows the range and reads its own
 * queries; a conversation's asks for no range, as it shows the whole of it.
 */
export function useHistoryView(summary: Summary | undefined, anonymous: boolean, tab: TabId, page?: string): HistoryView | undefined {
  const [picked, onChoose] = useRangeChoice();
  const [filters, onFilter] = useFilterChoice();

  const group = rangeGroupOf(tab);
  const projectPage = tab === 'projects' && page !== undefined;
  const modelsPage = tab === 'models';
  const choice = group && hasRange(tab) && (page === undefined || projectPage) ? picked[group] ?? defaultChoice(tab) : undefined;
  const ctx = useMemo(() => summary && rangeContext(summary), [summary]);
  const range = useMemo(() => (choice && ctx ? resolveRange(choice, ctx) : undefined), [choice, ctx]);
  // Reloads with the summary only while new messages can still change the range.
  const reloadKey = range && ctx && includesNow(range, ctx.now) ? summary?.generatedAt : undefined;
  // Only a tab with the filters reads usage answers.
  let view = hasFilters(tab) ? USAGE_VIEWS.find(known => known === tab) : undefined;
  if (projectPage)
    view = 'project';
  const previous = view && choice && ctx ? previousRange(choice, ctx) : undefined;
  // The unit asks nothing of the server: an answer holds both the tokens and the cost. A model picked elsewhere is
  // left out of Models' request, and stays picked.
  const { unit: _unit, ...asked } = filters;
  const filter = modelsPage ? { ...asked, models: undefined } : asked;
  const { error, history, loading } = useRangeData(range, anonymous, reloadKey, { filter: hasFilters(tab) ? filter : undefined, page: projectPage ? page : undefined, previous, view });

  const [seen] = useState(() => new Map<string, SeenName>());
  useEffect(() => {
    if (history && !anonymous)
      rememberNames(seen, history.usage);
  }, [anonymous, history, seen]);

  if (!summary || !ctx)
    return undefined;
  return { choice, ctx, error, filters, history, loading, modelsPage, onChoose, onFilter, picked, projectPage, range, seen: anonymous ? undefined : seen };
}
