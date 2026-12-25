import type { ListedConversation } from './conversations.ts';
import type { DayMeasure } from './daysCube.ts';
import type { Tip } from './insights.ts';
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { ApiEvent } from './types.ts';
import type { Measure, QueryContext, UsageFilter, UsageQuery, UsageQueryRow } from './usageQuery.ts';

import { dayKey, startOfDay } from './aggregate.ts';
import { HOUR_MS } from './calibration.ts';
import { latestConversations } from './conversations.ts';
import { daysCube, runDaysQuery } from './daysCube.ts';
import { buildTips } from './insights.ts';
import { addDays, DAILY_RANGE_MAX_DAYS, previousRange, rangeDays, resolveRange } from './range.ts';
import { matchingCalls, runQuery } from './usageQuery.ts';

/** The views with a Model filter. */
const MODEL_FILTER_VIEWS = ['activity', 'conversations', 'insights', 'project', 'projects', 'tokens', 'tools'] as const;

/** The views with filters. Models has no Model filter: it sets the models side by side. */
const FILTER_VIEWS = [...MODEL_FILTER_VIEWS, 'models'] as const;

/** The views that read usage queries; `/api/range` answers one at a time. `share` is the share image's, `year` the year in review's. */
export const USAGE_VIEWS = [...FILTER_VIEWS, 'share', 'year'] as const;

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
/** What a cache hit is a share of. */
const INPUT = ['cacheRead', 'cacheWrite', 'input'] as const satisfies readonly Measure[];
/** What the Tokens tiles read, in either unit. */
const TILES = [...TOKENS_AND_COST, 'conversations', 'costCacheRead', 'costCacheWrite', 'costInput', 'costOutput', 'prompts', 'uncovered'] as const;
/**
 * What the Tools tiles read: the tool calls, the share of their results that failed and the lines changed, with the
 * interruptions, and the calls that tell whether the period is covered.
 */
const TOOL_TILES = ['calls', 'interrupted', 'linesAdded', 'linesRemoved', 'toolCalls', 'toolErrors', 'toolResults', 'uncovered'] as const satisfies readonly Measure[];
/** What Browse says over the last 4 weeks: the tokens and the share of the tool results that failed, with its coverage. */
const BROWSE_MEASURES = [...TOKENS, 'calls', 'toolErrors', 'toolResults', 'uncovered'] as const satisfies readonly Measure[];
/** The views with a Project filter: a project page is one project, so it has none. */
const PROJECT_FILTER_VIEWS = ['activity', 'conversations', 'insights', 'models', 'projects', 'tokens', 'tools'] as const;
const TOKENS_VIEW = ['tokens'] as const;
const INSIGHTS_VIEW = ['insights'] as const;
const TOOLS_VIEW = ['tools'] as const;
/** A project page shows the Tokens tiles' and chart's figures over its own calls. */
const TOKENS_AND_PROJECT = ['project', 'tokens'] as const;
/** What the share image shows as Tokens has it: the totals and the bars. */
const TOTALS_AND_SHARE = [...TOKENS_AND_PROJECT, 'share'] as const;
const TOKENS_AND_SHARE = ['share', 'tokens'] as const;
/** The streak and the active days of the share image and of the year in review are Activity's. */
const STREAK_VIEWS = ['activity', 'share', 'year'] as const;
const YEAR_VIEW = ['year'] as const;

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
  chartByDay: { query: { by: 'model', grain: 'day', measures: TOKENS_AND_COST }, views: TOTALS_AND_SHARE, when: byDay },
  /** The Tokens chart's bars per weekly window and model. */
  chartByWeek: { query: { by: 'model', grain: 'week', measures: TOKENS_AND_COST }, views: TOTALS_AND_SHARE },
  /** The Tokens tiles' sums, those of the period their change compares with, and their sparklines. */
  previousTotals: { query: { measures: TILES }, span: 'previous', views: TOKENS_AND_PROJECT },
  tilesByDay: { query: { grain: 'day', measures: TILES }, views: TOKENS_AND_PROJECT, when: byDay },
  tilesByWeek: { query: { grain: 'week', measures: TILES }, views: TOKENS_AND_PROJECT, when: range => !byDay(range) },
  totals: { query: { measures: TILES }, views: TOTALS_AND_SHARE },
  /** The rankings, each row split by model for its bar. */
  byBranch: { query: { by: 'branch', measures: TOKENS_AND_COST, split: 'model' }, views: TOTALS_AND_SHARE },
  byEntrypoint: { query: { by: 'entrypoint', measures: TOKENS_AND_COST, split: 'model' }, views: TOKENS_VIEW },
  byProject: { query: { by: 'project', measures: TOKENS_AND_COST, split: 'model' }, views: TOKENS_AND_SHARE },
  byVersion: { query: { by: 'version', measures: TOKENS_AND_COST, split: 'model' }, views: TOKENS_VIEW },
  /** Activity's calendar, streaks and busiest day. */
  days: { query: { measures: [...TOKENS, 'calls', 'cost'] }, span: 'stored', views: STREAK_VIEWS },
  /** Activity's hour grid and busiest hour, and the year's usual hours. */
  hours: { query: { grain: 'hour', measures: TOKENS_AND_COST }, span: 'days', views: ['activity', 'year'] },
  /** Every conversation with a call in the range: the Conversations list, and a project page's largest. */
  conversationList: { query: { by: 'conversation', measures: [...TOKENS, 'activeMs', 'calls', 'cost', 'firstCall', 'lastCall', 'subagentCost', 'subagentTokens'] }, views: ['conversations', 'project'] },
  /** The Projects list, and the year's largest projects. */
  projectList: { query: { by: 'project', measures: [...TOKENS, 'activeDays', 'conversations', 'cost', 'lastCall'] }, views: ['projects', 'year'] },
  /** The year's figures: those of the Tokens and Tools tiles, with the active time, and what two kinds of user read. */
  yearTotals: { query: { measures: [...TOKENS, 'activeMs', 'calls', 'conversations', 'cost', 'linesAdded', 'linesRemoved', 'prompts', 'subagentTokens', 'thinking', 'toolCalls', 'uncovered'] }, views: YEAR_VIEW },
  /** The year's bars per day and model: a year is longer than `chartByDay` answers. */
  yearByDay: { query: { by: 'model', grain: 'day', measures: TOKENS }, views: YEAR_VIEW },
  /** A project page's active days, and its last call with the branch it ran on. */
  activeDays: { query: { measures: ['activeDays'] }, views: ['project'] },
  lastByBranch: { query: { by: 'branch', measures: ['lastCall'] }, views: ['project'] },
  /** Insights' cache hit: the input per day, or per weekly window for a range too long for a point per day. */
  cacheByDay: { query: { grain: 'day', measures: INPUT }, views: INSIGHTS_VIEW, when: byDay },
  cacheByWeek: { query: { grain: 'week', measures: INPUT }, views: INSIGHTS_VIEW, when: range => !byDay(range) },
  /** Who spends it: the main agent (key `''`) by effort level, and each subagent type. */
  byAgent: { query: { by: 'agent', measures: [...TOKENS, 'cost'], split: 'effort' }, views: INSIGHTS_VIEW },
  /** The Tools tiles' sums, those of the period their change compares with, and their sparklines. */
  previousToolTotals: { query: { measures: TOOL_TILES }, span: 'previous', views: TOOLS_VIEW },
  toolTilesByDay: { query: { grain: 'day', measures: TOOL_TILES }, views: TOOLS_VIEW, when: byDay },
  toolTilesByWeek: { query: { grain: 'week', measures: TOOL_TILES }, views: TOOLS_VIEW, when: range => !byDay(range) },
  toolTotals: { query: { measures: TOOL_TILES }, views: TOOLS_VIEW },
  /** Skills and commands: what ran under each (key `''` under none), and in how many prompts. */
  bySkill: { query: { by: 'skill', measures: [...TOKENS, 'cost', 'prompts'] }, views: TOOLS_VIEW },
  /** The values the filters offer. */
  branchOptions: { query: { by: 'branch', measures: TOKENS }, unfiltered: true, views: FILTER_VIEWS },
  modelOptions: { query: { by: 'model', measures: TOKENS }, unfiltered: true, views: MODEL_FILTER_VIEWS },
  projectOptions: { query: { by: 'project', measures: TOKENS }, unfiltered: true, views: PROJECT_FILTER_VIEWS },
} satisfies Record<string, NamedQuery>;

export type UsageQueryName = keyof typeof USAGE_QUERIES;

const SUMMARY_MEASURES = [...TOKENS, 'conversations'] as const;

/** What the phone's Summary reads over the weekly window in progress: the Tokens tiles' queries, on the measures its own tiles show. */
const SUMMARY_QUERIES = {
  previousTotals: { query: { measures: SUMMARY_MEASURES }, span: 'previous' },
  tilesByDay: { query: { grain: 'day', measures: SUMMARY_MEASURES } },
  totals: { query: { measures: SUMMARY_MEASURES } },
} satisfies Partial<Record<UsageQueryName, NamedQuery>>;

/** One answer per named query of the view that applies to the range. */
export type UsageAnswers = Partial<Record<UsageQueryName, UsageQueryRow[]>>;

export interface NamedQueryOptions {
  /**
   * The key of the project a project page is about: every answer holds its calls alone, the options included, and
   * the filter's own projects are left aside.
   */
  page?: string;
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
export function runNamedQueries(index: RecordIndex, range: Range, ctx: QueryContext, filter?: UsageFilter, { page, previous, queries = USAGE_QUERIES, view }: NamedQueryOptions = {}): UsageAnswers {
  const answers: UsageAnswers = {};
  const picked = page === undefined ? filter : { ...filter, projects: [page] };
  // What an `unfiltered` query still keeps to: a page's project.
  const whole = page === undefined ? undefined : { projects: [page] };
  // The calls of a span that match the filter, found once for every query that reads them.
  const matched = new Map<Range, number[] | undefined>();
  const matchedIn = (span: Range) => {
    if (!matched.has(span))
      matched.set(span, matchingCalls(index, span, picked));
    return matched.get(span);
  };
  for (const [name, named] of Object.entries(queries) as [UsageQueryName, NamedQuery][]) {
    if ((view ? !named.views?.includes(view) : named.views?.length) || (named.when && !named.when(range)))
      continue;
    if (named.span === 'stored') {
      answers[name] = runDaysQuery(daysCube(index, ctx.timeZone), named.query.measures, named.unfiltered ? whole : picked);
      continue;
    }
    const span = named.span === 'previous' ? previous : named.span === 'days' ? wholeDays(range, ctx.timeZone) : range;
    if (!span)
      continue;
    const rows = named.unfiltered
      ? runQuery(index, span, named.query, whole, ctx)
      : runQuery(index, span, named.query, picked, ctx, matchedIn(span));
    // A call without a session id belongs to no conversation.
    answers[name] = named.query.by === 'conversation' ? rows.filter(row => row.key) : rows;
  }
  return answers;
}

/** The conversations Summary lists. */
const RECENT_CONVERSATIONS = 3;

/** What the phone's Summary and Browse say about the usage: over every call, whatever is picked. */
export interface SummaryUsage {
  /** Every stored local day with a call, oldest first: the streaks read it. */
  days: string[];
  /** The sum of the "Last 4 weeks" preset: one row, none without a call. */
  fourWeeks: UsageQueryRow[];
  /** The same sum per model id: what Browse's Models row reads. */
  models: UsageQueryRow[];
  /** The first tip of the week in progress, as Insights has it on "This week"; absent without one. */
  lever?: Tip;
  /** The period the week's changes compare with; absent while nothing of the week has elapsed. */
  previous?: Range;
  /** How many projects have a call in the "Last 4 weeks" preset. */
  projects: number;
  /** The weekly window in progress, as the "This week" preset has it. */
  range: Range;
  /** The latest conversations by last call, latest first. */
  recent: ListedConversation[];
  /** How many tips Insights has on the "Last 4 weeks" preset. */
  tips: number;
  /** The answers of `SUMMARY_QUERIES` over `range`. */
  week: UsageAnswers;
}

/** The rows' measures added up, for measures that are plain sums over calls. */
function sumRows(rows: readonly UsageQueryRow[], measures: readonly Measure[]): UsageQueryRow {
  return Object.fromEntries(measures.map(measure => [measure, rows.reduce((total, row) => total + (row[measure] ?? 0), 0)]));
}

/**
 * Every local day holding a call, found by jumping from one day to the next: the days table (`daysCube.ts`) would read
 * every record, which the summary, built for the widget too, has no other use for.
 */
export function callDays(index: RecordIndex, timeZone: string): string[] {
  const days: string[] = [];
  for (let i = 0; i < index.records.length;) {
    const day = dayKey(index.times[i]!, timeZone);
    if (day === days.at(-1)) {
      i++;
      continue;
    }
    days.push(day);
    // Around a clock change east of UTC, `startOfDay` is an hour off: land before midnight and step over the rest.
    i = Math.max(i + 1, index.lowerBound(startOfDay(addDays(day, 1), timeZone) - 2 * HOUR_MS));
  }
  return days;
}

export function summaryUsage(index: RecordIndex, now: number, ctx: QueryContext, events: readonly ApiEvent[] = []): SummaryUsage {
  const thisWeek = { back: 0, kind: 'preset', preset: 'week' } as const;
  const at = { ...ctx, now };
  const range = resolveRange(thisWeek, at);
  const previous = previousRange(thisWeek, at);
  const fourWeeks = resolveRange({ ...thisWeek, preset: '4weeks' }, at);
  const [lever] = buildTips(index, range, events, ctx);
  // One pass serves both of Browse's sums: the widget builds the summary too.
  const models = runQuery(index, fourWeeks, { by: 'model', measures: BROWSE_MEASURES }, undefined, ctx);
  return {
    days: callDays(index, ctx.timeZone),
    fourWeeks: models.length > 0 ? [sumRows(models, BROWSE_MEASURES)] : [],
    ...lever && { lever },
    models,
    previous,
    projects: runQuery(index, fourWeeks, { by: 'project', measures: [] }, undefined, ctx).length,
    range,
    recent: latestConversations(index, RECENT_CONVERSATIONS, ctx.titles),
    tips: buildTips(index, fourWeeks, events, ctx).length,
    week: runNamedQueries(index, range, ctx, undefined, { previous, queries: SUMMARY_QUERIES }),
  };
}
