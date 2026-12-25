import type { LaunchedType, ModelUsage } from '@/core/modelUse';
import type { Series } from '@/dashboard/models';

import { dayKey } from '@/core/aggregate';
import { familyOf } from '@/core/family';
import { formatDay, formatFullDay } from '@/dashboard/format';
import { agentName, plural } from '@/dashboard/insightsData';
import { modelLabel, SERIES } from '@/dashboard/models';
import { lacksPrompts } from '@/dashboard/tokensData';
import { formatPart } from '@/dashboard/toolsData';

/** What the models are set side by side on. */
export const SHARE_COLUMNS = ['prompts', 'subagents', 'tokens', 'cost'] as const;

export type ShareColumn = typeof SHARE_COLUMNS[number];

/** The subagent types listed by name; the others are one row. */
const TYPES_SHOWN = 6;

/** One family, or one version of one. */
export interface ModelRow {
  id: string;
  name: string;
  /** Every call, the subagents' included, and theirs among them. */
  calls: number;
  cost: number;
  firstCall: number;
  /** The columns where its share is the largest of the rows beside it. */
  largest: ReadonlySet<ShareColumn>;
  lastCall: number;
  prompts: number;
  series: Series;
  /** Share (0–1) of each column over every model; absent where the column says nothing: prompts unknown, no subagent. */
  shares: Partial<Record<ShareColumn, number>>;
  subagentCalls: number;
  subagents: number;
  tokens: number;
}

type Sum = Omit<ModelRow, 'largest' | 'shares'>;

/** The ids of one `idOf` summed: the dated and undated ids of a version, or the versions of a family. */
function fold(models: readonly ModelUsage[], idOf: (model: string) => string): Sum[] {
  const sums = new Map<string, Sum>();
  for (const usage of models) {
    const id = idOf(usage.model);
    const sum = sums.get(id);
    if (!sum) {
      const series = SERIES.find(s => s.family === familyOf(usage.model))!;
      const { calls, cost, firstCall, lastCall, prompts, subagentCalls, subagents, tokens } = usage;
      sums.set(id, { id, name: modelLabel(usage.model), calls, cost, firstCall, lastCall, prompts, series, subagentCalls, subagents, tokens });
      continue;
    }
    sum.calls += usage.calls;
    sum.cost += usage.cost;
    sum.firstCall = Math.min(sum.firstCall, usage.firstCall);
    sum.lastCall = Math.max(sum.lastCall, usage.lastCall);
    sum.prompts += usage.prompts;
    sum.subagentCalls += usage.subagentCalls;
    sum.subagents += usage.subagents;
    sum.tokens += usage.tokens;
  }
  return [...sums.values()];
}

/** The rows with each column's share of them all, and where each row's is the largest. */
function withShares(sums: readonly Sum[], columns: readonly ShareColumn[]): ModelRow[] {
  const totals = new Map(columns.map(column => [column, sums.reduce((total, sum) => total + sum[column], 0)]));
  const rows = sums.map(sum => ({
    ...sum,
    shares: Object.fromEntries(columns.filter(column => totals.get(column)! > 0).map(column => [column, sum[column] / totals.get(column)!])) as ModelRow['shares'],
  }));
  const top = new Map(columns.map(column => [column, Math.max(0, ...rows.map(row => row.shares[column] ?? 0))]));
  return rows.map(row => ({ ...row, largest: new Set(columns.filter(column => (row.shares[column] ?? 0) > 0 && row.shares[column] === top.get(column))) }));
}

/** A share as the page writes it: a dash for one that says nothing, and ">99%" rather than a whole beside a "<1%". */
export function shareText(share: number | undefined): string {
  if (share === undefined)
    return '—';
  return share >= 0.995 && share < 1 ? '>99%' : formatPart(share);
}

const familyRank = (row: Sum) => SERIES.indexOf(row.series);

/**
 * The families used and their versions, both in the families' fixed order, the newest version of a family first.
 * `promptsKnown` is false once too many calls were read without the fields a prompt needs (`lacksPrompts`).
 */
export function modelRows(models: readonly ModelUsage[]): { families: ModelRow[]; promptsKnown: boolean; versions: ModelRow[] } {
  const promptsKnown = !lacksPrompts({
    calls: models.reduce((total, usage) => total + usage.calls, 0),
    uncovered: models.reduce((total, usage) => total + usage.uncovered, 0),
  });
  const columns = SHARE_COLUMNS.filter(column => promptsKnown || column !== 'prompts');
  const families = fold(models, familyOf)
    .sort((a, b) => familyRank(a) - familyRank(b))
    .map(sum => ({ ...sum, name: sum.series.label }));
  const versions = fold(models, modelLabel)
    .sort((a, b) => familyRank(a) - familyRank(b) || b.name.localeCompare(a.name, 'en', { numeric: true }));
  return { families: withShares(families, columns), promptsKnown, versions: withShares(versions, columns) };
}

/**
 * The first and last local day of a span of calls: "2 – 20 Dec", "28 Nov – 3 Dec", with the years when they differ,
 * then on two lines: they are too long for one.
 */
export function daysUsed(first: number, last: number, timeZone: string): string {
  const from = dayKey(first, timeZone);
  const to = dayKey(last, timeZone);
  if (from === to)
    return formatDay(from);
  if (from.slice(0, 4) !== to.slice(0, 4))
    return `${formatFullDay(from)} –\n${formatFullDay(to)}`;
  return `${from.slice(0, 7) === to.slice(0, 7) ? Number(from.slice(8)) : formatDay(from)} – ${formatDay(to)}`;
}

export interface TypeRow {
  id: string;
  name: string;
  /** The row of the types not named. */
  more?: true;
  /** Its subagents per family, in the families' fixed order. */
  parts: { series: Series; value: number }[];
  total: number;
}

function typeRow(types: readonly LaunchedType[], id: string, name: string): TypeRow {
  const parts = SERIES
    .map(series => ({ series, value: types.reduce((total, type) => total + (type.families[series.family] ?? 0), 0) }))
    .filter(part => part.value > 0);
  return { id, name, parts, total: parts.reduce((total, part) => total + part.value, 0) };
}

/** The largest types, then the others as one row; `types` comes most launched first. */
export function typeRows(types: readonly LaunchedType[]): TypeRow[] {
  const rows = types.slice(0, TYPES_SHOWN).map(type => typeRow([type], `type:${type.type}`, agentName(type.type)));
  const others = types.slice(TYPES_SHOWN);
  if (others.length > 0)
    rows.push({ ...typeRow(others, 'more', plural(others.length, 'more type')), more: true });
  return rows;
}
