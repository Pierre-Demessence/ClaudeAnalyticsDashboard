import type { RecordIndex } from './recordIndex.ts';
import type { SessionInfo, UsageRecord } from './types.ts';

import { IDLE_GAP_MS } from './activeTime.ts';
import { contextTokens } from './contextAdded.ts';
import { splitOutput, toolLabel } from './outputSplit.ts';
import { createRecordIndex } from './recordIndex.ts';

/** Conversations listed per period: two pages of the Conversations view. */
const TOP_CONVERSATIONS = 20;
/** Tools and skills listed one by one; the rest of each is grouped. */
const TOP_TOOLS = 8;
const TOP_SKILLS = 8;
/** Branches listed one by one within a project; the rest are grouped. */
const TOP_BRANCHES = 5;
/** Known effort levels, lowest first; others sort after them. */
const EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max'];

export interface CostSplit {
  /** Cost per model id. */
  byModel: Record<string, number>;
  cost: number;
}

/** What one git branch of a project cost. */
export interface BranchCost extends CostSplit {
  branch: string;
}

export interface ProjectCost extends CostSplit {
  name: string;
  /** Active time in the period, ms: gaps up to `IDLE_GAP_MS` between the project's messages, its conversations on one timeline. */
  activeMs: number;
  /** Its costliest branches. */
  branches: BranchCost[];
  /** Share of input tokens read from the prompt cache, 0–1. */
  cacheShare: number;
  /** Messages that carry no branch (not in a git repository, or imported without one). */
  noBranch: { cost: number };
  /** Branches beyond the costliest ones. */
  otherBranches: { cost: number; count: number };
  path: string;
}

export interface ConversationCost extends CostSplit {
  name: string;
  /** Active time in the period, ms: gaps up to `IDLE_GAP_MS` between its messages, subagents included. */
  activeMs: number;
  /** The branch most of its messages ran on. */
  branch?: string;
  messages: number;
  path: string;
  sessionId: string;
  /** The skills and slash commands it ran in the period, costliest first. */
  skills: string[];
  /** ISO time of its first message in the period. */
  start: string;
  subagentCost: number;
  title?: string;
}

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

/** What the tools' results added to the context in the period, estimated. */
export interface ContextSplit {
  /** Screenshots across all tools. */
  images: number;
  /** Tools beyond the largest ones. */
  otherTools: { count: number; images: number; tokens: number };
  /** Each tool (an MCP server's tools as one), largest first. */
  tokens: number;
  tools: { name: string; images: number; tokens: number }[];
}

/** What messages under one skill or slash command cost. */
export interface SkillUsage {
  name: string;
  cost: number;
  /** Output tokens only; the cost covers input and cache too. */
  output: number;
}

/** What one subagent type's messages cost; `type` is absent when it was not recorded. */
export interface SubagentTypeCost {
  cost: number;
  messages: number;
  type?: string;
}

/** Where one period's usage went. Costs are API-equivalent USD. */
export interface Breakdown {
  agents: { main: number; subagents: number };
  context: ContextSplit;
  /** The 20 most expensive conversations. */
  conversations: ConversationCost[];
  /** Main agent only: subagent messages carry no effort. */
  effort: { cost: number; level: string }[];
  /** Messages outside any skill or command, subagents included. */
  noSkill: { cost: number; output: number };
  /** Skills and commands beyond the costliest ones. */
  otherSkills: { cost: number; count: number; output: number };
  output: OutputSplit;
  projects: ProjectCost[];
  /** The costliest skills and commands. */
  skills: SkillUsage[];
  /** Subagent cost by type, costliest first. */
  subagentTypes: SubagentTypeCost[];
  surfaces: { cost: number; entrypoint?: string }[];
  /** Thinking share of output tokens, 0–1. */
  thinkingShare: number;
  /** `conversations` counts those with a message in the period, not only the ones listed. */
  total: { conversations: number; cost: number; messages: number };
}

const projectCache = new Map<string, { name: string; path: string }>();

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
      project = { name: 'Temporary folders', path: temp };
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

function addTo(split: CostSplit, model: string, cost: number): void {
  split.cost += cost;
  split.byModel[model] = (split.byModel[model] ?? 0) + cost;
}

const byCost = <T extends { cost: number }>(a: T, b: T) => b.cost - a.cost;

/**
 * Usage of the records from `from` (inclusive) to `to` (exclusive), by
 * project, conversation, agent, effort and surface. A conversation counts
 * under the directory it started in, even when it started before `from`.
 */
export function buildBreakdown(records: readonly UsageRecord[], titles: Readonly<Record<string, SessionInfo>>, from = -Infinity, to = Infinity, index = createRecordIndex(records)): Breakdown {
  const projectFor = sessionProjects(index);
  const skillFor = sessionSkills(index);

  const total = { conversations: 0, cost: 0, messages: 0 };
  const agents = { main: 0, subagents: 0 };
  const projects = new Map<string, ProjectCost & { branchCosts: Map<string, BranchCost>; cacheRead: number; inputAll: number; lastMs: number }>();
  const effort = new Map<string, number>();
  const surfaces = new Map<string | undefined, number>();
  const subagentTypes = new Map<string | undefined, SubagentTypeCost>();
  const conversations = new Map<string, ConversationCost & { branches: Map<string, number>; lastMs: number; skillCosts: Map<string, number>; startMs: number }>();
  let output = 0;
  let thinking = 0;
  const split = { reply: 0, thinking: 0, untracked: 0 };
  const toolTokens = new Map<string, number>();
  const toolContext = new Map<string, { images: number; tokens: number }>();
  const noSkill = { cost: 0, output: 0 };
  const skills = new Map<string, SkillUsage>();

  const first = index.lowerBound(from);
  for (const [offset, record] of index.between(from, to).entries()) {
    const ms = index.times[first + offset]!;
    const cost = index.costs[first + offset]!;
    const project = projectFor(record);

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
    for (const [name, size] of Object.entries(record.context ?? {})) {
      const label = toolLabel(name);
      const sum = toolContext.get(label) ?? { images: 0, tokens: 0 };
      sum.images += size.images;
      sum.tokens += contextTokens(size, record.model);
      toolContext.set(label, sum);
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
    if (record.sidechain) {
      agents.subagents += cost;
      const subagentType = subagentTypes.get(record.agentType) ?? { cost: 0, messages: 0, type: record.agentType };
      subagentType.cost += cost;
      subagentType.messages++;
      subagentTypes.set(record.agentType, subagentType);
    }
    else {
      agents.main += cost;
    }
    if (record.effort && !record.sidechain)
      effort.set(record.effort, (effort.get(record.effort) ?? 0) + cost);
    surfaces.set(record.entrypoint, (surfaces.get(record.entrypoint) ?? 0) + cost);

    let projectRow = projects.get(project.path);
    if (!projectRow) {
      projectRow = { ...project, activeMs: 0, branchCosts: new Map(), branches: [], byModel: {}, cacheRead: 0, cacheShare: 0, cost: 0, inputAll: 0, lastMs: ms, noBranch: { cost: 0 }, otherBranches: { cost: 0, count: 0 } };
      projects.set(project.path, projectRow);
    }
    // The index yields records in time order, so each gap is to the row's previous message.
    if (ms - projectRow.lastMs <= IDLE_GAP_MS)
      projectRow.activeMs += ms - projectRow.lastMs;
    projectRow.lastMs = ms;
    addTo(projectRow, record.model, cost);
    if (record.gitBranch) {
      let branchRow = projectRow.branchCosts.get(record.gitBranch);
      if (!branchRow) {
        branchRow = { branch: record.gitBranch, byModel: {}, cost: 0 };
        projectRow.branchCosts.set(record.gitBranch, branchRow);
      }
      addTo(branchRow, record.model, cost);
    }
    else {
      projectRow.noBranch.cost += cost;
    }
    projectRow.cacheRead += record.cacheRead;
    projectRow.inputAll += record.input + record.cacheRead + record.cacheWrite5m + record.cacheWrite1h;

    if (record.sessionId) {
      let conversation = conversations.get(record.sessionId);
      if (!conversation) {
        conversation = { ...project, activeMs: 0, branches: new Map(), byModel: {}, cost: 0, lastMs: ms, messages: 0, sessionId: record.sessionId, skillCosts: new Map(), skills: [], start: record.ts, startMs: ms, subagentCost: 0, title: titles[record.sessionId]?.title };
        conversations.set(record.sessionId, conversation);
      }
      if (ms - conversation.lastMs <= IDLE_GAP_MS)
        conversation.activeMs += ms - conversation.lastMs;
      conversation.lastMs = ms;
      addTo(conversation, record.model, cost);
      conversation.messages++;
      if (record.sidechain)
        conversation.subagentCost += cost;
      if (ms < conversation.startMs) {
        conversation.start = record.ts;
        conversation.startMs = ms;
      }
      if (skillName)
        conversation.skillCosts.set(skillName, (conversation.skillCosts.get(skillName) ?? 0) + cost);
      if (record.gitBranch)
        conversation.branches.set(record.gitBranch, (conversation.branches.get(record.gitBranch) ?? 0) + 1);
    }
  }

  total.conversations = conversations.size;

  const rank = (level: string) => {
    const index = EFFORT_ORDER.indexOf(level);
    return index === -1 ? EFFORT_ORDER.length : index;
  };

  const tools = [...toolTokens].map(([name, tokens]) => ({ name, tokens })).sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  const otherTools = tools.slice(TOP_TOOLS);
  const contextTools = [...toolContext]
    .map(([name, size]) => ({ name, images: size.images, tokens: Math.round(size.tokens) }))
    .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  const otherContext = contextTools.slice(TOP_TOOLS);
  const rankedSkills = [...skills.values()].sort((a, b) => byCost(a, b) || a.name.localeCompare(b.name));
  const otherSkills = rankedSkills.slice(TOP_SKILLS);

  return {
    agents,
    effort: [...effort].map(([level, cost]) => ({ cost, level })).sort((a, b) => rank(a.level) - rank(b.level) || a.level.localeCompare(b.level)),
    noSkill,
    skills: rankedSkills.slice(0, TOP_SKILLS),
    subagentTypes: [...subagentTypes.values()].sort((a, b) => byCost(a, b) || (a.type ?? '').localeCompare(b.type ?? '')),
    surfaces: [...surfaces].map(([entrypoint, cost]) => ({ cost, entrypoint })).sort(byCost),
    thinkingShare: output > 0 ? thinking / output : 0,
    total,
    context: {
      images: contextTools.reduce((sum, tool) => sum + tool.images, 0),
      otherTools: { count: otherContext.length, images: otherContext.reduce((sum, tool) => sum + tool.images, 0), tokens: otherContext.reduce((sum, tool) => sum + tool.tokens, 0) },
      tokens: contextTools.reduce((sum, tool) => sum + tool.tokens, 0),
      tools: contextTools.slice(0, TOP_TOOLS),
    },
    conversations: [...conversations.values()].sort(byCost).slice(0, TOP_CONVERSATIONS).map(({ branches, lastMs: _last, skillCosts, startMs: _start, ...conversation }) => {
      let branch: string | undefined;
      for (const [name, count] of branches) {
        if (!branch || count > branches.get(branch)!)
          branch = name;
      }
      const skills = [...skillCosts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
      return { ...conversation, branch, skills };
    }),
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
    projects: [...projects.values()]
      .map(({ branchCosts, cacheRead, inputAll, lastMs: _last, ...project }) => {
        const ranked = [...branchCosts.values()].sort((a, b) => byCost(a, b) || a.branch.localeCompare(b.branch));
        const rest = ranked.slice(TOP_BRANCHES);
        return {
          ...project,
          branches: ranked.slice(0, TOP_BRANCHES),
          cacheShare: inputAll > 0 ? cacheRead / inputAll : 0,
          otherBranches: { cost: rest.reduce((sum, branch) => sum + branch.cost, 0), count: rest.length },
        };
      })
      .sort((a, b) => byCost(a, b) || a.path.localeCompare(b.path)),
  };
}
