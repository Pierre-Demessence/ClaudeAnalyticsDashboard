/**
 * What Tools counts per tool, per kind of shell command and per prompt over a range, under the filters: a call can hold
 * several tool calls, so none of it is a usage query. Costs are API-equivalent USD.
 */
import type { OutputKind } from './outputSplit.ts';
import type { Range } from './range.ts';
import type { RecordIndex } from './recordIndex.ts';
import type { Spread } from './spread.ts';
import type { CommandKind, ErrorKind } from './types.ts';
import type { UsageFilter } from './usageQuery.ts';

import { sessionSkills } from './breakdown.ts';
import { splitOutput, toolLabel } from './outputSplit.ts';
import { costParts } from './pricing.ts';
import { eachToolOutcome, userPrompt } from './quality.ts';
import { spreadOf } from './spread.ts';
import { median } from './stats.ts';
import { SHELL_TOOLS } from './transcript.ts';
import { callsIn } from './usageQuery.ts';

/** Where each band of calls per prompt after the first starts: 1, 2–5, 6–10, 11–25, 26–50, 51–100, over 100. */
export const PROMPT_CALL_EDGES = [2, 6, 11, 26, 51, 101] as const;

/** Under this many results, a command kind's share of failures says nothing. */
const MIN_RESULTS_FOR_SHARE = 20;

/** The skills and commands listed by name; the others are one row. */
export const SKILLS_SHOWN = 8;

/** The order skills and commands are listed in: the largest amount of the unit first, then by name. */
export const largestFirst = (a: { amount: number; name: string }, b: { amount: number; name: string }) => b.amount - a.amount || a.name.localeCompare(b.name);

/** One tool, an MCP server's tools as one. */
export interface ToolUsage {
  name: string;
  calls: number;
  /** What `output` costs. */
  cost: number;
  /** Failed results by reason, of calls with the quality fields; a reason without a failure is absent. */
  errors: Partial<Record<ErrorKind, number>>;
  /** Output tokens its calls took to write. */
  output: number;
  /** Results back, of calls with the quality fields only: what `errors` is a share of. */
  results: number;
}

/** The shell commands of one kind. */
export interface CommandUse {
  /** Commands run. */
  calls: number;
  /** Failed results among `results`. */
  errors: number;
  kind: CommandKind;
  /** Shell results of the calls whose commands are all of this kind: a call does not say which command failed. */
  results: number;
  /** `errors` over `results`; absent under 20 results. */
  share?: number;
}

export interface OutputAmount {
  cost: number;
  tokens: number;
}

/** How many calls the prompts took: per band of `PROMPT_CALL_EDGES`, its share of the prompts and of their calls. */
export interface PromptCalls extends Pick<Spread, 'bands' | 'median' | 'p90'> {
  /** The prompts spread. */
  count: number;
  /** The median over the period the range is compared with; absent without one, and without a prompt in it. */
  previousMedian?: number;
}

export interface ToolUse {
  /** Most run first. */
  commands: CommandUse[];
  /** The output of the calls summed by what wrote it, `tool` all the tool calls; the parts sum to the whole. */
  output: Record<OutputKind, OutputAmount>;
  prompts: PromptCalls;
  /**
   * The distinct prompts of the skills and commands after the `SKILLS_SHOWN` largest, by cost and by tokens: a prompt
   * can run several of them, so their own counts do not add up.
   */
  restPrompts: { cost: number; tokens: number };
  /** Most called first. */
  tools: ToolUsage[];
}

export interface ToolUseOptions {
  filter?: UsageFilter;
  /** The period the median of calls per prompt is compared with. */
  previous?: Range;
}

/** How many calls each prompt took, over every stored call: a part of a prompt cut by a range or a filter says nothing of how long it ran. */
function promptSizes(index: RecordIndex): ReadonlyMap<string, number> {
  return index.derived('promptSizes', () => {
    const sizes = new Map<string, number>();
    for (const { promptId } of index.records) {
      if (promptId)
        sizes.set(promptId, (sizes.get(promptId) ?? 0) + 1);
    }
    return sizes;
  });
}

/** What the tools did over the calls of `range` that match the filter. */
export function buildToolUse(index: RecordIndex, range: Range, { filter, previous }: ToolUseOptions = {}): ToolUse {
  const tools = new Map<string, ToolUsage>();
  // By stored name too, so that a tool's label is worked out once.
  const named = new Map<string, ToolUsage>();
  const toolOf = (name: string) => {
    let tool = named.get(name);
    if (!tool) {
      const label = toolLabel(name);
      tool = tools.get(label) ?? { name: label, calls: 0, cost: 0, errors: {}, output: 0, results: 0 };
      tools.set(label, tool);
      named.set(name, tool);
    }
    return tool;
  };
  const commands = new Map<CommandKind, CommandUse>();
  const output: ToolUse['output'] = { reply: { cost: 0, tokens: 0 }, thinking: { cost: 0, tokens: 0 }, tool: { cost: 0, tokens: 0 }, untracked: { cost: 0, tokens: 0 } };
  const prompts = new Set<string>();
  const skillFor = sessionSkills(index);
  const skills = new Map<string, { name: string; cost: number; prompts: Set<string>; tokens: number }>();

  for (const i of callsIn(index, range, filter)) {
    const record = index.records[i]!;
    for (const name in record.tools)
      toolOf(name).calls += record.tools[name]!;

    let shellErrors = 0;
    let shellResults = 0;
    eachToolOutcome(record, (name, results, failed, reasons) => {
      const tool = toolOf(name);
      tool.results += results;
      for (const reason in reasons)
        tool.errors[reason as ErrorKind] = (tool.errors[reason as ErrorKind] ?? 0) + reasons[reason as ErrorKind]!;
      if (SHELL_TOOLS.has(name)) {
        shellErrors += failed;
        shellResults += results;
      }
    });

    const kinds = Object.keys(record.commands ?? {}) as CommandKind[];
    for (const kind of kinds) {
      let command = commands.get(kind);
      if (!command) {
        command = { calls: 0, errors: 0, kind, results: 0 };
        commands.set(kind, command);
      }
      command.calls += record.commands![kind]!;
      if (kinds.length === 1) {
        command.errors += shellErrors;
        command.results += shellResults;
      }
    }

    const perToken = record.output > 0 ? (costParts(record)?.output ?? 0) / record.output : 0;
    for (const { name, kind, tokens } of splitOutput(record)) {
      const cost = tokens * perToken;
      output[kind].cost += cost;
      output[kind].tokens += tokens;
      if (name !== undefined) {
        const tool = toolOf(name);
        tool.cost += cost;
        tool.output += tokens;
      }
    }

    const prompt = userPrompt(record);
    if (prompt)
      prompts.add(prompt);

    const name = skillFor(record);
    if (name !== undefined) {
      let skill = skills.get(name);
      if (!skill) {
        skill = { name, cost: 0, prompts: new Set(), tokens: 0 };
        skills.set(name, skill);
      }
      skill.cost += index.costs[i]!;
      skill.tokens += record.input + record.output + record.cacheRead + record.cacheWrite5m + record.cacheWrite1h;
      if (prompt)
        skill.prompts.add(prompt);
    }
  }

  const promptsOfRest = (unit: 'cost' | 'tokens') => {
    const ranked = Array.from(skills.values(), skill => ({ name: skill.name, amount: skill[unit], prompts: skill.prompts })).sort(largestFirst);
    return new Set(ranked.slice(SKILLS_SHOWN).flatMap(skill => [...skill.prompts])).size;
  };

  const sizes = promptSizes(index);
  const sizesOf = (ids: ReadonlySet<string>) => Array.from(ids, id => sizes.get(id)!);
  const { bands, median: middle, p90 } = spreadOf(sizesOf(prompts), PROMPT_CALL_EDGES);
  let previousMedian: number | undefined;
  if (previous) {
    const before = new Set<string>();
    for (const i of callsIn(index, previous, filter)) {
      const prompt = userPrompt(index.records[i]!);
      if (prompt)
        before.add(prompt);
    }
    previousMedian = median(sizesOf(before));
  }

  const commandsUsed = [...commands.values()]
    .map(command => (command.results < MIN_RESULTS_FOR_SHARE ? command : { ...command, share: command.errors / command.results }))
    .sort((a, b) => b.calls - a.calls || a.kind.localeCompare(b.kind));
  return {
    commands: commandsUsed,
    output,
    prompts: { bands, count: prompts.size, median: middle, p90, previousMedian },
    restPrompts: { cost: promptsOfRest('cost'), tokens: promptsOfRest('tokens') },
    tools: [...tools.values()].sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name)),
  };
}
