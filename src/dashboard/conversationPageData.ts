import type { ConversationAgent, ConversationPage } from '@/core/conversation';
import type { Family } from '@/core/family';
import type { ToolUsage } from '@/core/toolUse';
import type { Series } from '@/dashboard/models';
import type { ToolRow } from '@/dashboard/toolsData';
import type { Metric } from '@/dashboard/usageData';

import { dayKey } from '@/core/aggregate';
import { familyOf } from '@/core/family';
import { addFailures } from '@/core/quality';
import { formatClock, formatDay, formatDayTime, formatPercent, formatTokens, formatUsd, formatWeekday } from '@/dashboard/format';
import { SERIES } from '@/dashboard/models';
import { namedReasons } from '@/dashboard/toolsData';

/** Where it ran: the project and the branch. */
const placeOf = ({ branch, project }: ConversationPage) => (branch === undefined ? project.name : `${project.name} · ${branch}`);

/** The title, else where it ran. */
export const conversationName = (page: ConversationPage) => page.title ?? placeOf(page);

/** Where it ran, shown beside a title; absent when the name already says it. */
export const conversationPlace = (page: ConversationPage) => (page.title === undefined ? undefined : placeOf(page));

/** An agent's kind: "Main agent", a subagent's type. */
const kindOf = ({ subagent, type }: ConversationAgent) => (subagent ? type ?? 'Subagent' : 'Main agent');

/** The model families among `models`, in their fixed order. */
const familiesAmong = (models: ReadonlySet<Family>) => SERIES.filter(series => models.has(series.family));

/** An agent's row of the chart, summed over the whole conversation. */
export interface Lane {
  /** Position in the page's `agents`. */
  agent: number;
  calls: number;
  cost: number;
  families: Series[];
  /** The agent's kind, without its number of runs: the readout's name. */
  kind: string;
  /** "implementer × 2". */
  name: string;
  tokens: number;
}

/** The main agent, then the subagents' types, largest first in the unit. */
export function conversationLanes(page: ConversationPage, metric: Metric): Lane[] {
  const sums = page.agents.map(() => ({ calls: 0, cost: 0, families: new Set<Family>(), tokens: 0 }));
  for (const [, tokens, cost, agent, model] of page.calls) {
    const sum = sums[agent]!;
    sum.calls++;
    sum.cost += cost;
    sum.tokens += tokens;
    sum.families.add(familyOf(page.models[model]!));
  }
  return page.agents
    .map((agent, i): Lane => {
      const { families, ...sum } = sums[i]!;
      const kind = kindOf(agent);
      return { ...sum, name: agent.runs ? `${kind} × ${agent.runs}` : kind, agent: i, families: familiesAmong(families), kind };
    })
    .sort((a, b) => {
      const main = Number(page.agents[a.agent]!.subagent ?? false) - Number(page.agents[b.agent]!.subagent ?? false);
      return main || (metric === 'cost' ? b.cost - a.cost : b.tokens - a.tokens);
    });
}

/** An agent's calls in one bar. */
export interface BarShare {
  calls: number;
  /** Their sum in the unit, by model family, in the families' fixed order. */
  parts: { series: Series; sum: number }[];
  sum: number;
}

/** One bar's place: a call, or consecutive calls once there are more calls than bars fit. */
export interface BarSlot {
  /** By position in the page's `agents`; absent for one without a call here. */
  agents: (BarShare | undefined)[];
  compacted: boolean;
  /** Numbers of its first and last calls, from 1. */
  from: number;
  /** Time (ms) of its first call. */
  ms: number;
  to: number;
}

/** The calls in at most `cap` bars, each holding the same number of consecutive calls (the last one what is left). */
export function groupCalls(page: ConversationPage, metric: Metric, cap: number): BarSlot[] {
  const size = Math.max(1, Math.ceil(page.calls.length / cap));
  const compactions = new Set(page.compactions);
  const families = page.models.map(familyOf);
  const slots: BarSlot[] = [];
  for (let from = 0; from < page.calls.length; from += size) {
    const part = page.calls.slice(from, from + size);
    const agents = page.agents.map((): { calls: number; sums: Map<Family, number> } | undefined => undefined);
    let compacted = false;
    for (const [i, [, tokens, cost, agent, model]] of part.entries()) {
      const share = agents[agent] ??= { calls: 0, sums: new Map() };
      const family = families[model]!;
      share.calls++;
      share.sums.set(family, (share.sums.get(family) ?? 0) + (metric === 'cost' ? cost : tokens));
      compacted ||= compactions.has(from + i);
    }
    slots.push({
      compacted,
      from: from + 1,
      ms: part[0]![0],
      to: from + part.length,
      agents: agents.map((share) => {
        if (!share)
          return undefined;
        const parts = SERIES.filter(series => share.sums.has(series.family)).map(series => ({ series, sum: share.sums.get(series.family)! }));
        return { calls: share.calls, parts, sum: parts.reduce((sum, p) => sum + p.sum, 0) };
      }),
    });
  }
  return slots;
}

/** A bar's height: the average of the agent's calls in it. */
export const barValue = (share: BarShare) => share.sum / share.calls;

/**
 * The share of the cost lost under a graded cache hit: whole and rounded down, so that it never reads as the next
 * grade's; nothing under 1 %.
 */
export function lostShare(grade: ConversationPage['grade']): string | undefined {
  // The epsilon keeps a float like 0.07 * 100 from losing a point.
  const percent = grade ? Math.floor(grade.lost * 100 + 1e-9) : 0;
  return percent >= 1 ? `${formatPercent(percent)} of the cost lost` : undefined;
}

/** A line of the Tools or the Skills card: a name, and the figure its bar is drawn from. */
export interface NamedFigure {
  /** The line that sums the ones not named. */
  name: string;
  /** The tool calls of the line that failed, and why, largest first; absent without a failure to show. */
  failures?: { count: number; reasons: ToolRow['reasons'] };
  muted?: boolean;
  value: number;
}

/** The tools named before the rest are summed. */
const TOOL_ROWS = 8;

/** A tool line; its failures only when `known`. */
function toolFigure(name: string, value: number, errors: ToolUsage['errors'], known: boolean): NamedFigure {
  const reasons = known ? namedReasons(errors) : [];
  if (reasons.length === 0)
    return { name, value };
  return { name, failures: { count: reasons.reduce((sum, reason) => sum + reason.count, 0), reasons }, value };
}

/**
 * The most called tools, then the others' calls and failures in one line. `known` is false once too many calls of the
 * conversation were read without the quality fields: no line says anything of failures then.
 */
export function toolFigures(tools: ConversationPage['tools'], known: boolean): NamedFigure[] {
  const named = tools.slice(0, TOOL_ROWS).map(({ name, calls, errors }) => toolFigure(name, calls, errors, known));
  const rest = tools.slice(TOOL_ROWS);
  if (rest.length === 0)
    return named;
  const name = `${rest.length} more ${rest.length === 1 ? 'tool' : 'tools'}`;
  const errors: ToolUsage['errors'] = {};
  for (const tool of rest)
    addFailures(errors, tool.errors);
  return [...named, { ...toolFigure(name, rest.reduce((sum, tool) => sum + tool.calls, 0), errors, known), muted: true }];
}

/** What ran under each skill or slash command, largest first in the unit. */
export function skillFigures(skills: ConversationPage['skills'], metric: Metric): NamedFigure[] {
  return skills.map(skill => ({ name: skill.name, value: metric === 'cost' ? skill.cost : skill.tokens })).sort((a, b) => b.value - a.value);
}

/** The lower of the chart's two gridlines: a round figure whose 2.2 times holds the tallest bar. */
export function gridStep(tallest: number): number {
  if (!(tallest > 0))
    return 1;
  const power = 10 ** Math.floor(Math.log10(tallest / 2.2));
  return [1, 2, 4, 5, 8, 10].map(mantissa => mantissa * power).find(step => step * 2.2 >= tallest)!;
}

/** A gridline's figure: "80k", "$0.05", and as many decimals as a smaller dollar step needs. */
export function tickText(value: number, step: number, metric: Metric): string {
  if (metric === 'tokens')
    return formatTokens(value);
  return step >= 0.01 ? formatUsd(value) : `$${value.toFixed(Math.ceil(-Math.log10(step)))}`;
}

/** Whether two instants fall on different days of this browser's time zone. */
export function otherDays(first: number, last: number, timeZone: string): boolean {
  return dayKey(first, timeZone) !== dayKey(last, timeZone);
}

/** A time under the chart, dated when the conversation runs over several days. */
export const axisText = (ms: number, dated: boolean) => (dated ? formatDayTime(ms) : formatClock(ms));

/**
 * When the conversation ran: its day and its first and last times, or both ends dated, the second in `until` so that a
 * line breaks between the two. `weekday` is kept apart, so that a narrow tile can leave it out.
 */
export function spanText(first: number, last: number, timeZone: string): { text: string; until?: string; weekday?: string } {
  const day = formatDay(new Date(first).toISOString());
  if (otherDays(first, last, timeZone))
    return { text: `${day}, ${formatClock(first)} –`, until: `${formatDay(new Date(last).toISOString())}, ${formatClock(last)}` };
  return { text: `${day}, ${formatClock(first)} – ${formatClock(last)}`, weekday: formatWeekday(first) };
}
