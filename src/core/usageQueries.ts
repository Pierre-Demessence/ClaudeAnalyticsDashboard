import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { QueryContext, UsageFilter, UsageQuery, UsageQueryRow } from './usageQuery.ts';

import { DAILY_RANGE_MAX_DAYS, rangeDays } from './range.ts';
import { runQuery } from './usageQuery.ts';

/** A usage card's query: what it reads and when it applies. */
interface NamedQuery {
  query: UsageQuery;
  /** Answered over every call, whatever the filter: the options of a filter must not shrink as its values are picked. */
  unfiltered?: boolean;
  /** Whether the query applies to the range; absent = always. */
  when?: (range: Range) => boolean;
}

const TOKENS_AND_COST = ['cacheRead', 'cacheWrite', 'calls', 'cost', 'input', 'output'] as const;

/** Each usage card's query by name: a card reads its answer, never its own pass over the records. */
export const USAGE_QUERIES = {
  /** The Tokens chart's bars per day and model; ranges too long for a bar per day have none. */
  chartByDay: { query: { by: 'model', grain: 'day', measures: TOKENS_AND_COST }, when: range => rangeDays(range) <= DAILY_RANGE_MAX_DAYS },
  /** The Tokens chart's bars per weekly window and model. */
  chartByWeek: { query: { by: 'model', grain: 'week', measures: TOKENS_AND_COST } },
} satisfies Record<string, NamedQuery>;

export type UsageQueryName = keyof typeof USAGE_QUERIES;

/** One answer per named query that applies to the range. */
export type UsageAnswers = Partial<Record<UsageQueryName, UsageQueryRow[]>>;

/**
 * The answers of every named query that applies to `range`, under `filter` except for the queries marked
 * `unfiltered`. `queries` is the list asked, `USAGE_QUERIES` unless a test brings its own.
 */
export function runNamedQueries(index: RecordIndex, range: Range, ctx: QueryContext, filter?: UsageFilter, queries: Record<string, NamedQuery> = USAGE_QUERIES): UsageAnswers {
  const answers: UsageAnswers = {};
  for (const [name, named] of Object.entries(queries) as [UsageQueryName, NamedQuery][]) {
    if (!named.when || named.when(range))
      answers[name] = runQuery(index, range, named.query, named.unfiltered ? undefined : filter, ctx);
  }
  return answers;
}
