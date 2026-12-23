import type { RecordIndex } from './recordIndex.ts';
import type { UsageRecord } from './types.ts';

import { splitOutput, toolLabel } from './outputSplit.ts';
import { createRecordIndex } from './recordIndex.ts';

/** Tools and skills listed one by one; the rest of each is grouped. */
const TOP_TOOLS = 8;
const TOP_SKILLS = 8;

/** Output tokens of the period by kind; the parts sum to `total`. */
export interface OutputSplit {
  /** Tools beyond the largest ones. */
  otherTools: { count: number; tokens: number };
  /** Text of messages without a tool call. */
  reply: number;
  thinking: number;
  /** Each tool (an MCP server's tools as one), largest first. */
  tools: { name: string; tokens: number }[];
  total: number;
  /** Messages imported before tool calls were kept. */
  untracked: number;
}

/** What messages under one skill or slash command cost. */
export interface SkillUsage {
  name: string;
  cost: number;
  /** Output tokens only; the cost covers input and cache too. */
  output: number;
}

/** Where one period's usage went. Costs are API-equivalent USD. */
export interface Breakdown {
  /** Messages outside any skill or command, subagents included. */
  noSkill: { cost: number; output: number };
  /** Skills and commands beyond the costliest ones. */
  otherSkills: { cost: number; count: number; output: number };
  output: OutputSplit;
  /** The costliest skills and commands. */
  skills: SkillUsage[];
  /** Thinking share of output tokens, 0–1. */
  thinkingShare: number;
  /** `conversations` counts those with a message in the period. */
  total: { conversations: number; cost: number; messages: number };
}

const projectCache = new Map<string, { name: string; path: string }>();

/** The one project that stands for every folder under the temp directory. */
export const TEMP_PROJECT = 'Temporary folders';
/** The default OS temp directory on Windows, Linux and macOS, as the first group. */
const TEMP_DIR = /^([a-z]:[\\/]Users[\\/][^\\/]+[\\/]AppData[\\/]Local[\\/]Temp|(?:\/private)?\/tmp|(?:\/private)?\/var\/folders\/[^/]+\/[^/]+\/T)(?:[\\/]|$)/i;
const WORKTREE = /[\\/]\.claude[\\/]worktrees[\\/][^\\/]+(?:[\\/].*)?$/;

/**
 * A working directory as a project: drive letter lower-cased, named by its
 * last segment. A Claude Code worktree counts as its repository, and every
 * folder under the temp directory (scripted runs, scratchpads) as one project,
 * or each throwaway folder would be a row of its own.
 */
export function projectOf(cwd: string | undefined, folder: string): { name: string; path: string } {
  if (!cwd)
    return { name: folder, path: folder };
  // Called per record on a few dozen distinct directories. Callers only read
  // the result or spread it, so the cached object is shared.
  let project = projectCache.get(cwd);
  if (!project) {
    const path = cwd.replace(/^[a-z]:/i, drive => drive.toLowerCase()).replace(/(?<=.)[\\/]+$/, '');
    const temp = TEMP_DIR.exec(path)?.[1];
    if (temp) {
      project = { name: TEMP_PROJECT, path: temp };
    }
    else {
      const repo = path.replace(WORKTREE, '');
      project = { name: repo.split(/[\\/]/).at(-1) || repo, path: repo };
    }
    projectCache.set(cwd, project);
  }
  return project;
}

const projectLookups = new WeakMap<RecordIndex, (record: UsageRecord) => { name: string; path: string }>();

/**
 * Returns each record's project: the directory its conversation started in.
 * Claude Code moves into subfolders mid-conversation, and each message's own
 * directory would scatter a project. One lookup per index, filled a session at a time.
 */
export function sessionProjects(index: RecordIndex): (record: UsageRecord) => { name: string; path: string } {
  let lookup = projectLookups.get(index);
  if (!lookup) {
    const startCwd = new Map<string, string | undefined>();
    lookup = (record) => {
      const id = record.sessionId;
      if (id && !startCwd.has(id))
        startCwd.set(id, index.sessionRecords(id).find(other => other.cwd)?.cwd);
      return projectOf((id && startCwd.get(id)) || record.cwd, record.project);
    };
    projectLookups.set(index, lookup);
  }
  return lookup;
}

/**
 * Letters, digits and the separators of plugin, scoped and MCP names. Older scans
 * stored names like `${name}` or `…` from prompts that quoted the command markup,
 * and a re-read keeps a stored skill.
 */
const SKILL_NAME = /^[\p{L}\p{N}_./:@-]+$/u;

const validSkill = (skill: string | undefined) => (skill && SKILL_NAME.test(skill) ? skill : undefined);

const skillLookups = new WeakMap<RecordIndex, (record: UsageRecord) => string | undefined>();

/**
 * Returns each record's skill or slash command. A subagent's own transcript
 * knows none, so its messages take the one its conversation was under at the
 * time: that of the latest main-agent message before it.
 */
export function sessionSkills(index: RecordIndex): (record: UsageRecord) => string | undefined {
  let lookup = skillLookups.get(index);
  if (!lookup) {
    const mainBySession = new Map<string, { ms: number; skill?: string }[]>();
    const mainsOf = (sessionId: string) => {
      let messages = mainBySession.get(sessionId);
      if (!messages) {
        messages = index.sessionRecords(sessionId).filter(record => !record.sidechain).map(record => ({ ms: Date.parse(record.ts), skill: validSkill(record.skill) }));
        mainBySession.set(sessionId, messages);
      }
      return messages;
    };
    lookup = (record) => {
      if (!record.sidechain)
        return validSkill(record.skill);
      const messages = record.sessionId && mainsOf(record.sessionId);
      if (!messages || messages.length === 0)
        return undefined;
      const ms = Date.parse(record.ts);
      // Binary search for the last main-agent message at or before `ms`.
      let low = 0;
      let high = messages.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (messages[middle]!.ms <= ms)
          low = middle + 1;
        else
          high = middle;
      }
      return low > 0 ? messages[low - 1]!.skill : undefined;
    };
    skillLookups.set(index, lookup);
  }
  return lookup;
}

const byCost = <T extends { cost: number }>(a: T, b: T) => b.cost - a.cost;

/**
 * Usage of the records from `from` (inclusive) to `to` (exclusive), by skill and
 * tool, with its totals.
 */
export function buildBreakdown(records: readonly UsageRecord[], from = -Infinity, to = Infinity, index = createRecordIndex(records)): Breakdown {
  const skillFor = sessionSkills(index);

  const total = { conversations: 0, cost: 0, messages: 0 };
  const conversations = new Set<string>();
  let output = 0;
  let thinking = 0;
  const split = { reply: 0, thinking: 0, untracked: 0 };
  const toolTokens = new Map<string, number>();
  const noSkill = { cost: 0, output: 0 };
  const skills = new Map<string, SkillUsage>();

  const first = index.lowerBound(from);
  for (const [offset, record] of index.between(from, to).entries()) {
    const cost = index.costs[first + offset]!;

    total.cost += cost;
    total.messages++;
    output += record.output;
    thinking += record.thinking ?? 0;
    for (const part of splitOutput(record)) {
      if (part.kind === 'tool') {
        const label = toolLabel(part.name!);
        toolTokens.set(label, (toolTokens.get(label) ?? 0) + part.tokens);
      }
      else {
        split[part.kind] += part.tokens;
      }
    }
    const skillName = skillFor(record);
    if (skillName) {
      const skill = skills.get(skillName) ?? { name: skillName, cost: 0, output: 0 };
      skill.cost += cost;
      skill.output += record.output;
      skills.set(skillName, skill);
    }
    else {
      noSkill.cost += cost;
      noSkill.output += record.output;
    }
    if (record.sessionId)
      conversations.add(record.sessionId);
  }

  total.conversations = conversations.size;

  const tools = [...toolTokens].map(([name, tokens]) => ({ name, tokens })).sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  const otherTools = tools.slice(TOP_TOOLS);
  const rankedSkills = [...skills.values()].sort((a, b) => byCost(a, b) || a.name.localeCompare(b.name));
  const otherSkills = rankedSkills.slice(TOP_SKILLS);

  return {
    noSkill,
    skills: rankedSkills.slice(0, TOP_SKILLS),
    thinkingShare: output > 0 ? thinking / output : 0,
    total,
    otherSkills: {
      cost: otherSkills.reduce((sum, skill) => sum + skill.cost, 0),
      count: otherSkills.length,
      output: otherSkills.reduce((sum, skill) => sum + skill.output, 0),
    },
    output: {
      ...split,
      otherTools: { count: otherTools.length, tokens: otherTools.reduce((sum, tool) => sum + tool.tokens, 0) },
      tools: tools.slice(0, TOP_TOOLS),
      total: output,
    },
  };
}
