import type { OutputKind } from '@/core/outputSplit';
import type { Range, RangeContext } from '@/core/range';
import type { ToolUsage, ToolUse } from '@/core/toolUse';
import type { CommandKind, ErrorKind } from '@/core/types';
import type { UsageAnswers } from '@/core/usageQueries';
import type { UsageQueryRow } from '@/core/usageQuery';
import type { BarRow } from '@/dashboard/insightsData';
import type { Sort } from '@/dashboard/listSort';
import type { Metric } from '@/dashboard/usageData';
import type { PageState } from '@/dashboard/usePage';

import { largestFirst, SKILLS_SHOWN } from '@/core/toolUse';
import { lacksPrompts, periodFigures } from '@/dashboard/tokensData';
import { amountOf } from '@/dashboard/usageData';

/** A share of failures (0–1) with one decimal: "<0.1%" under it, "0%" for none. */
export function formatFailureShare(share: number) {
  if (share === 0)
    return '0%';
  return share < 0.001 ? '<0.1%' : `${(share * 100).toFixed(1)}%`;
}

/** A part of a whole (0–1) in whole percent, "<1%" under it. */
export const formatPart = (share: number) => (share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`);

/** The share of the row's results that failed; absent without a result. */
const failedShare = ({ toolErrors = 0, toolResults = 0 }: UsageQueryRow) => (toolResults > 0 ? toolErrors / toolResults : undefined);

/**
 * The tiles of Tools. `known` is false once too many calls were read without the quality fields (`lacksPrompts`): only
 * the tool calls count then, and a previous period like that is compared with for those alone.
 */
export function toolTiles({ ctx, previous, range, usage }: { ctx: RangeContext; previous?: Range; range: Range; usage: UsageAnswers }, prompts: ToolUse['prompts']) {
  const { before, figure, total } = periodFigures({ ctx, previous, range }, { byDay: usage.toolTilesByDay, byWeek: usage.toolTilesByWeek, previous: usage.previousToolTotals, total: usage.toolTotals });
  const calls = figure(row => row.toolCalls ?? 0);
  if (total && lacksPrompts(total))
    return { calls, known: false as const };
  const comparable = !before || !lacksPrompts(before);
  // A day or week without a result has no share: it gets no point rather than a drop to 0%.
  const results = figure(row => row.toolResults ?? 0).spark;
  const shares = figure(row => failedShare(row) ?? 0);
  const spark = shares.spark.filter((_, i) => results[i]! > 0);
  const sparkLabels = shares.sparkLabels.filter((_, i) => results[i]! > 0);
  const { median, previousMedian } = prompts;
  return {
    calls,
    failed: { previous: comparable && before ? failedShare(before) : undefined, spark, sparkLabels, value: total && failedShare(total) },
    interrupted: total?.interrupted ?? 0,
    known: true as const,
    lines: { ...figure(row => row.linesAdded ?? 0, comparable), removed: total?.linesRemoved ?? 0 },
    perPrompt: { change: comparable && before && median !== undefined && previousMedian ? (median - previousMedian) / previousMedian * 100 : undefined, value: median },
  };
}

/** A column of the tools list that sorts it. */
export type ToolColumn = 'calls' | 'failed' | 'output' | 'share';

export interface ToolListState {
  page: PageState;
  sort: Sort<ToolColumn>;
}

export const NEW_TOOL_LIST: ToolListState = { page: { key: '', page: 0 }, sort: { by: 'calls', up: false } };

/** Why a tool call failed, as the views name it. */
export const REASON_LABELS: Record<ErrorKind, string> = {
  blocked: 'Blocked before running',
  failed: 'Command failed',
  invalid: 'Wrong input',
  missing: 'Not found',
  other: 'Other error',
  rejected: 'Refused by you',
  timeout: 'Timed out',
};

/** A kind of shell command, as the views name it. */
export const KIND_LABELS: Record<CommandKind, string> = {
  build: 'Builds',
  check: 'Lint and types',
  edit: 'Change files',
  git: 'Git',
  install: 'Installs',
  other: 'Other',
  read: 'Read files',
  run: 'Run programs',
  system: 'System',
  test: 'Tests',
  web: 'Web requests',
};

/** Failures by reason as the views list them: named, largest first. */
function namedReasons(errors: ToolUsage['errors']) {
  return Object.entries(errors)
    .map(([kind, count]) => ({ id: kind, count, label: REASON_LABELS[kind as ErrorKind] }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export interface ReasonRow extends BarRow {
  /** Of all the failures, 0–1. */
  part: number;
}

/** Why the calls failed, over every tool: each reason's bar against the largest one, and its part of all failures. */
export function reasonRows(tools: readonly ToolUsage[]): ReasonRow[] {
  const errors: ToolUsage['errors'] = {};
  for (const tool of tools) {
    for (const [kind, count] of Object.entries(tool.errors))
      errors[kind as ErrorKind] = (errors[kind as ErrorKind] ?? 0) + count;
  }
  const reasons = namedReasons(errors);
  const all = reasons.reduce((sum, reason) => sum + reason.count, 0);
  return reasons.map(({ id, count, label }) => ({ id, label, muted: false, part: count / all, share: count / reasons[0]!.count, value: count }));
}

export interface ToolRow {
  name: string;
  calls: number;
  /** Absent once too many calls were read without the quality fields. */
  failed?: number;
  /** The output its calls took to write, in the unit. */
  output: number;
  /** Failures by reason, largest first; none where `failed` is absent. */
  reasons: { count: number; label: string }[];
  /** Failed results over results, 0–1; absent without a result of a call with the quality fields. */
  share?: number;
}

export function toolRows(tools: readonly ToolUsage[], metric: Metric, known: boolean): ToolRow[] {
  return tools.map(({ name, calls, cost, errors, output, results }) => {
    const reasons = namedReasons(errors);
    const failed = reasons.reduce((sum, reason) => sum + reason.count, 0);
    return {
      name,
      calls,
      failed: known ? failed : undefined,
      output: metric === 'cost' ? cost : output,
      reasons: known ? reasons : [],
      share: results > 0 ? failed / results : undefined,
    };
  });
}

/** Largest first, or smallest with `up`; a row without the figure goes last either way, and a tie by calls then name. */
export function sortTools(rows: readonly ToolRow[], { by, up }: Sort<ToolColumn>): ToolRow[] {
  return [...rows].sort((a, b) => {
    const x = a[by];
    const y = b[by];
    let order: number;
    if (x === undefined || y === undefined)
      order = Number(x === undefined) - Number(y === undefined);
    else
      order = up ? x - y : y - x;
    return order || b.calls - a.calls || a.name.localeCompare(b.name);
  });
}

export interface SkillRow {
  name: string;
  /** In the unit. */
  amount: number;
  kind: 'named' | 'none' | 'rest';
  /** The prompts it ran in; absent on No skill, and once too many calls were read without the quality fields. */
  prompts?: number;
  /** Of everything, under a skill or none, 0–1. */
  share: number;
}

/** The largest skills and commands, the others as one row, then what ran under none. */
export function skillRows(rows: readonly UsageQueryRow[], metric: Metric, restPrompts: ToolUse['restPrompts'], known: boolean): SkillRow[] {
  const lines = rows.map(row => ({ name: row.key ?? '', amount: amountOf(row, metric), prompts: row.prompts }));
  const all = lines.reduce((sum, line) => sum + line.amount, 0);
  const row = (kind: SkillRow['kind'], name: string, amount: number, prompts?: number): SkillRow => ({ name, amount, kind, prompts: known ? prompts : undefined, share: all > 0 ? amount / all : 0 });
  const named = lines.filter(line => line.name !== '').sort(largestFirst);
  const rest = named.slice(SKILLS_SHOWN);
  const none = lines.find(line => line.name === '');
  return [
    ...named.slice(0, SKILLS_SHOWN).map(line => row('named', line.name, line.amount, line.prompts)),
    ...(rest.length > 0 ? [row('rest', `${rest.length} more`, rest.reduce((sum, line) => sum + line.amount, 0), restPrompts[metric])] : []),
    ...(none ? [row('none', 'No skill', none.amount)] : []),
  ];
}

const OUTPUT_PARTS: [OutputKind, string][] = [['tool', 'Tool calls'], ['thinking', 'Thinking'], ['reply', 'Reply text'], ['untracked', 'Untracked']];

/** What the output of the period went to, in the unit; Untracked only when a call was stored without tool detail. */
export function outputParts(output: ToolUse['output'], metric: Metric) {
  const amount = (kind: OutputKind) => output[kind][metric];
  const total = OUTPUT_PARTS.reduce((sum, [kind]) => sum + amount(kind), 0);
  const parts = OUTPUT_PARTS
    .filter(([kind]) => kind !== 'untracked' || amount(kind) > 0)
    .map(([id, label]) => ({ id, label, share: total > 0 ? amount(id) / total : 0, value: amount(id) }));
  return { parts, total };
}
