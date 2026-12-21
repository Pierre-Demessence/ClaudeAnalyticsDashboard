import type { DayMeasure } from './daysCube.ts';
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { Measure, QueryContext, UsageFilter, UsageQuery, UsageQueryRow } from './usageQuery.ts';

import { dayKey, startOfDay } from './aggregate.ts';
import { daysCube, runDaysQuery } from './daysCube.ts';
import { addDays, DAILY_RANGE_MAX_DAYS, rangeDays } from './range.ts';
import { matchingCalls, runQuery } from './usageQuery.ts';

/** The views that read usage queries; `/api/range` answers one at a time. */
export const USAGE_VIEWS = ['activity', 'tokens'] as const;

export type UsageView = typeof USAGE_VIEWS[number];

/** A usage card's query: what it reads, over which span, for which views and when it applies. */
type NamedQuery = {
  /** Answered over every call, whatever the filter: the options of a filter must not shrink as its values are picked. */
  unfiltered?: boolean;
  /** The views that read the answer; a query no view claims answers a request that names none. */
  views?: readonly UsageView[];
  /** Whether the query applies to the range; absent = always. */
  when?: (range: Range) => boolean;
} & (
  /**
   * Over the range asked, over the whole local days it touches (`days`: a weekly window starts and ends within a
   * day, and Activity counts days), or over the period it is compared with.
   */
  | { query: UsageQuery; span?: 'days' | 'previous' }
  /** One row per day over every stored day, from the days table (`daysCube.ts`). */
  | { query: { by?: never; measures: readonly DayMeasure[] }; span: 'stored' }
);

const TOKENS = ['cacheRead', 'cacheWrite', 'input', 'output'] as const satisfies readonly Measure[];
const TOKENS_AND_COST = [...TOKENS, 'calls', 'cost'] as const;
/** What the Tokens tiles read, in either unit. */
const TILES = [...TOKENS_AND_COST, 'conversations', 'costCacheRead', 'costCacheWrite', 'costInput', 'costOutput', 'prompts', 'uncovered'] as const;
const BOTH_VIEWS = USAGE_VIEWS;
const TOKENS_VIEW = ['tokens'] as const;
const ACTIVITY_VIEW = ['activity'] as const;

const byDay = (range: Range) => rangeDays(range) <= DAILY_RANGE_MAX_DAYS;

/** The local days the range touches, from the start of the first to the end of the last. */
function wholeDays({ from, to }: Range, timeZone: string): Range {
  return {
    from: startOfDay(dayKey(from, timeZone), timeZone),
    to: startOfDay(addDays(dayKey(to - 1, timeZone), 1), timeZone),
  };
}

/** Each usage card's query by name: a card reads its answer, never its own pass over the records. */
export const USAGE_QUERIES = {
  /** The Tokens chart's bars per day and model; ranges too long for a bar per day have none. */
  chartByDay: { query: { by: 'model', grain: 'day', measures: TOKENS_AND_COST }, views: TOKENS_VIEW, when: byDay },
  /** The Tokens chart's bars per weekly window and model. */
  chartByWeek: { query: { by: 'model', grain: 'week', measures: TOKENS_AND_COST }, views: TOKENS_VIEW },
  /** The Tokens tiles' sums, those of the period their change compares with, and their sparklines. */
  previousTotals: { query: { measures: TILES }, span: 'previous', views: TOKENS_VIEW },
  tilesByDay: { query: { grain: 'day', measures: TILES }, views: TOKENS_VIEW, when: byDay },
  tilesByWeek: { query: { grain: 'week', measures: TILES }, views: TOKENS_VIEW, when: range => !byDay(range) },
  totals: { query: { measures: TILES }, views: TOKENS_VIEW },
  /** The rankings, each row split by model for its bar. */
  byBranch: { query: { by: 'branch', measures: TOKENS_AND_COST, split: 'model' }, views: TOKENS_VIEW },
  byEntrypoint: { query: { by: 'entrypoint', measures: TOKENS_AND_COST, split: 'model' }, views: TOKENS_VIEW },
  byProject: { query: { by: 'project', measures: TOKENS_AND_COST, split: 'model' }, views: TOKENS_VIEW },
  byVersion: { query: { by: 'version', measures: TOKENS_AND_COST, split: 'model' }, views: TOKENS_VIEW },
  /** Activity's calendar, streaks and busiest day. */
  days: { query: { measures: [...TOKENS, 'calls', 'cost'] }, span: 'stored', views: ACTIVITY_VIEW },
  /** Activity's hour grid and busiest hour. */
  hours: { query: { grain: 'hour', measures: TOKENS_AND_COST }, span: 'days', views: ACTIVITY_VIEW },
  /** The values the filters offer. */
  branchOptions: { query: { by: 'branch', measures: TOKENS }, unfiltered: true, views: BOTH_VIEWS },
  modelOptions: { query: { by: 'model', measures: TOKENS }, unfiltered: true, views: BOTH_VIEWS },
  projectOptions: { query: { by: 'project', measures: TOKENS }, unfiltered: true, views: BOTH_VIEWS },
} satisfies Record<string, NamedQuery>;

export type UsageQueryName = keyof typeof USAGE_QUERIES;

/** One answer per named query of the view that applies to the range. */
export type UsageAnswers = Partial<Record<UsageQueryName, UsageQueryRow[]>>;

export interface NamedQueryOptions {
  /** The period the range's changes compare with; the queries over it have no answer without it. */
  previous?: Range;
  /** The list asked, `USAGE_QUERIES` unless a test brings its own. */
  queries?: Record<string, NamedQuery>;
  /** Whose queries to answer; without one, those no view claims. */
  view?: UsageView;
}

/**
 * The answers of the view's named queries that apply to `range`, under `filter` except for the queries marked
 * `unfiltered`.
 */
export function runNamedQueries(index: RecordIndex, range: Range, ctx: QueryContext, filter?: UsageFilter, { previous, queries = USAGE_QUERIES, view }: NamedQueryOptions = {}): UsageAnswers {
  const answers: UsageAnswers = {};
  // The calls of a span that match the filter, found once for every query that reads them.
  const matched = new Map<Range, number[] | undefined>();
  const matchedIn = (span: Range) => {
    if (!matched.has(span))
      matched.set(span, matchingCalls(index, span, filter));
    return matched.get(span);
  };
  for (const [name, named] of Object.entries(queries) as [UsageQueryName, NamedQuery][]) {
    if ((view ? !named.views?.includes(view) : named.views?.length) || (named.when && !named.when(range)))
      continue;
    if (named.span === 'stored') {
      answers[name] = runDaysQuery(daysCube(index, ctx.timeZone), named.query.measures, named.unfiltered ? undefined : filter);
      continue;
    }
    const span = named.span === 'previous' ? previous : named.span === 'days' ? wholeDays(range, ctx.timeZone) : range;
    if (!span)
      continue;
    answers[name] = named.unfiltered
      ? runQuery(index, span, named.query, undefined, ctx)
      : runQuery(index, span, named.query, filter, ctx, matchedIn(span));
  }
  return answers;
}
