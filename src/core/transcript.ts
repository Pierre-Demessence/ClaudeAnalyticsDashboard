import type { CommandKind, ErrorKind, TitleSource, UsageRecord } from './types.ts';

import { commandKind, errorKind } from './quality.ts';

interface RawUsage {
  cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  output_tokens_details?: { thinking_tokens?: number } | null;
  speed?: string | null;
}

interface RawBlock {
  id?: string;
  name?: string;
  content?: string | RawBlock[];
  input?: { command?: unknown; skill?: unknown } | null;
  is_error?: boolean;
  text?: string;
  tool_use_id?: string;
  type?: string;
}

interface RawEntry {
  agentId?: string;
  aiTitle?: string;
  customTitle?: string;
  cwd?: string;
  effort?: string;
  entrypoint?: string;
  gitBranch?: string;
  isCompactSummary?: boolean;
  isMeta?: boolean;
  isSidechain?: boolean;
  message?: { content?: string | RawBlock[]; id?: string; model?: string; usage?: RawUsage };
  origin?: { kind?: string } | null;
  permissionDecision?: { decision?: string; source?: string } | null;
  promptId?: string;
  requestId?: string;
  sessionId?: string;
  timestamp?: string;
  toolDenialKind?: string;
  toolUseResult?: unknown;
  type?: string;
  version?: string;
}

const METADATA_FIELDS = ['cwd', 'effort', 'entrypoint', 'gitBranch', 'sessionId', 'version'] as const;

/** The content blocks of a message, none when it is plain text. */
function blocksOf(entry: RawEntry): RawBlock[] {
  const content = entry.message?.content;
  return Array.isArray(content) ? content : [];
}

/** The tools that run a shell command, whose kind is counted. */
export const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell']);

/**
 * Tool calls of a message by tool name, the characters of their input and the kind of each shell
 * command (the content itself is dropped; no `commands` when it ran none).
 */
function measureTools(entry: RawEntry): { commands?: Partial<Record<CommandKind, number>>; toolInput: Record<string, number>; tools: Record<string, number> } {
  const tools: Record<string, number> = {};
  const toolInput: Record<string, number> = {};
  const commands: Partial<Record<CommandKind, number>> = {};
  for (const block of blocksOf(entry)) {
    if (block.type === 'tool_use' && typeof block.name === 'string' && block.name) {
      tools[block.name] = (tools[block.name] ?? 0) + 1;
      toolInput[block.name] = (toolInput[block.name] ?? 0) + (JSON.stringify(block.input)?.length ?? 0);
      const command = block.input?.command;
      if (SHELL_TOOLS.has(block.name) && typeof command === 'string') {
        const kind = commandKind(command);
        commands[kind] = (commands[kind] ?? 0) + 1;
      }
    }
  }
  return Object.keys(commands).length > 0 ? { commands, toolInput, tools } : { toolInput, tools };
}

/** A tool call of an assistant line: its id, which the result of a later line names, and the tool. */
export interface ToolCall {
  id: string;
  name: string;
}

/** The size of one tool result: its text length and its images, and the kind of its failure. Never the content. */
export interface ToolResultSize {
  id: string;
  chars: number;
  /** Why the call failed; absent on a result that is not an error. */
  error?: ErrorKind;
  images: number;
  /** Lines the call's patch added or its new file holds; only on a line with one result, and absent when there are none. */
  linesAdded?: number;
  /** Lines the call's patch removed. */
  linesRemoved?: number;
}

/** The lines an edit's patch added and removed, or a new file's line count; undefined for any other result. Never the text. */
function linesChanged(result: unknown): { added: number; removed: number } | undefined {
  if (typeof result !== 'object' || result === null)
    return undefined;
  const { content, structuredPatch, type } = result as { content?: unknown; structuredPatch?: unknown; type?: unknown };
  // A created file's result also carries an empty patch: its content is what counts.
  if (type === 'create') {
    if (typeof content !== 'string')
      return undefined;
    const lines = content === '' ? 0 : content.split('\n').length - (content.endsWith('\n') ? 1 : 0);
    return { added: lines, removed: 0 };
  }
  if (Array.isArray(structuredPatch)) {
    let added = 0;
    let removed = 0;
    for (const hunk of structuredPatch as Array<{ lines?: unknown } | null>) {
      if (!Array.isArray(hunk?.lines))
        continue;
      for (const line of hunk.lines) {
        if (typeof line !== 'string')
          continue;
        if (line.startsWith('+'))
          added++;
        else if (line.startsWith('-'))
          removed++;
      }
    }
    return { added, removed };
  }
  return undefined;
}

/** The tool calls of an assistant line, none for any other line. */
export function parseToolCalls(line: string): ToolCall[] {
  // Most lines call no tool: skip parsing them a second time.
  if (!line.includes('"tool_use"'))
    return [];
  let entry: RawEntry;
  try {
    entry = JSON.parse(line) as RawEntry;
  }
  catch {
    return [];
  }
  if (entry.type !== 'assistant')
    return [];
  const calls: ToolCall[] = [];
  for (const block of blocksOf(entry)) {
    if (block.type === 'tool_use' && typeof block.id === 'string' && block.id && typeof block.name === 'string' && block.name)
      calls.push({ id: block.id, name: block.name });
  }
  return calls;
}

/** The size and failure kind of each tool result of a user line, none for any other line. */
export function parseToolResults(line: string): ToolResultSize[] {
  if (!line.includes('"tool_result"'))
    return [];
  let entry: RawEntry;
  try {
    entry = JSON.parse(line) as RawEntry;
  }
  catch {
    return [];
  }
  if (entry.type !== 'user')
    return [];
  const results: ToolResultSize[] = [];
  const blocks = blocksOf(entry).filter(block => block.type === 'tool_result' && typeof block.tool_use_id === 'string' && block.tool_use_id);
  // The line's refusal fields say which of its results they belong to only when it holds one.
  const hints = blocks.length === 1 ? { decision: entry.permissionDecision, denial: typeof entry.toolDenialKind === 'string' ? entry.toolDenialKind : undefined } : {};
  // The same holds for `toolUseResult`: it is the one result's.
  const changed = blocks.length === 1 ? linesChanged(entry.toolUseResult) : undefined;
  for (const block of blocks) {
    const size: ToolResultSize = { id: block.tool_use_id!, chars: 0, images: 0 };
    if (changed?.added)
      size.linesAdded = changed.added;
    if (changed?.removed)
      size.linesRemoved = changed.removed;
    const texts: string[] = [];
    if (typeof block.content === 'string') {
      size.chars = block.content.length;
      texts.push(block.content);
    }
    else if (Array.isArray(block.content)) {
      for (const part of block.content) {
        if (part.type === 'image') {
          size.images++;
        }
        else if (part.type === 'text' && typeof part.text === 'string') {
          size.chars += part.text.length;
          texts.push(part.text);
        }
      }
    }
    if (block.is_error === true)
      size.error = errorKind(texts.join('\n'), hints);
    results.push(size);
  }
  return results;
}

/**
 * Turns one transcript line into a usage record, or null when the line is not
 * a real assistant response. Only token counts, tool names and the given
 * `skill` and `agentType` are kept, never content.
 */
export function parseTranscriptLine(line: string, project: string, skill?: string, agentType?: string): UsageRecord | null {
  if (!line)
    return null;
  let entry: RawEntry;
  try {
    entry = JSON.parse(line) as RawEntry;
  }
  catch {
    return null;
  }
  const message = entry.message;
  const usage = message?.usage;
  // `<synthetic>` entries are local placeholders Claude Code writes without calling the API.
  if (entry.type !== 'assistant' || !usage || !message?.id || !message.model || message.model === '<synthetic>' || !entry.timestamp || Number.isNaN(Date.parse(entry.timestamp)))
    return null;

  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const split = usage.cache_creation;
  const record: UsageRecord = {
    input: usage.input_tokens ?? 0,
    key: entry.requestId ? `${message.id}|${entry.requestId}` : message.id,
    model: message.model,
    output: usage.output_tokens ?? 0,
    project,
    ...measureTools(entry),
    ts: entry.timestamp,
    // Without the split, the API default (5-minute TTL) applies.
    cacheRead: usage.cache_read_input_tokens ?? 0,
    cacheWrite1h: split ? (split.ephemeral_1h_input_tokens ?? 0) : 0,
    cacheWrite5m: split ? (split.ephemeral_5m_input_tokens ?? 0) : cacheWrite,
  };
  if (usage.speed === 'fast')
    record.speed = 'fast';
  for (const field of METADATA_FIELDS) {
    const value = entry[field];
    if (typeof value === 'string' && value)
      record[field] = value;
  }
  if (entry.isSidechain === true) {
    record.sidechain = true;
    if (typeof entry.agentId === 'string' && entry.agentId)
      record.agentId = entry.agentId;
    if (agentType)
      record.agentType = agentType;
  }
  else if (skill) {
    record.skill = skill;
  }
  const thinking = usage.output_tokens_details?.thinking_tokens;
  if (typeof thinking === 'number')
    record.thinking = thinking;
  return record;
}

export interface TitleLine {
  sessionId: string;
  source: TitleSource;
  title: string;
}

/**
 * Reads a title line: a `custom-title` (written by `claude --name` and `/rename`)
 * or an `ai-title` (Claude Code's own title for a conversation). Null for any other line.
 */
export function parseTitleLine(line: string): TitleLine | null {
  // Most lines are not titles: skip parsing them a second time.
  if (!line.includes('"ai-title"') && !line.includes('"custom-title"'))
    return null;
  let entry: RawEntry;
  try {
    entry = JSON.parse(line) as RawEntry;
  }
  catch {
    return null;
  }
  const [title, source] = entry.type === 'custom-title' ? [entry.customTitle, 'custom' as const] : entry.type === 'ai-title' ? [entry.aiTitle, 'ai' as const] : [];
  if (!source || typeof title !== 'string' || !title || typeof entry.sessionId !== 'string' || !entry.sessionId)
    return null;
  return { sessionId: entry.sessionId, source, title };
}

export type SkillSignal = { kind: 'prompt' } | { kind: 'start'; name: string };

/** Claude Code writes a slash command as a text that starts with its markup; a prompt that only quotes the markup is no command. */
const COMMAND_START = /^\s*<command-(?:message|name)>/;
const COMMAND_PATTERN = /<command-name>([^<]+)<\/command-name>/;

/**
 * The texts of a line the user wrote on the main thread, or Claude Code wrote
 * in their place (slash commands, task notifications). Null for any other line,
 * including tool results, meta messages, compaction summaries, command output
 * and subagent lines.
 */
function userTexts(entry: RawEntry): string[] | null {
  if (entry.type !== 'user' || entry.isSidechain === true || entry.isMeta === true || entry.isCompactSummary === true)
    return null;
  const content = entry.message?.content;
  const blocks = blocksOf(entry);
  if (blocks.some(block => block.type === 'tool_result'))
    return null;
  const texts = typeof content === 'string' ? [content] : blocks.map(block => block.text ?? '');
  return texts.join('\n').startsWith('<local-command') ? null : texts;
}

/** The command a user line starts, if its text starts with the command markup. */
function commandOf(texts: readonly string[]): string | undefined {
  return texts.map(text => COMMAND_START.test(text) ? COMMAND_PATTERN.exec(text)?.[1]?.trim() : undefined).find(Boolean);
}

/**
 * Reads what a line says about the skill a conversation is running: the model
 * calling the `Skill` tool, or the user starting a slash command (a text block
 * that starts with the command markup), begins one; the user's next real
 * prompt ends it. Null for any other line, including tool results, meta
 * messages, command output and subagent lines.
 */
export function parseSkillSignal(line: string): SkillSignal | null {
  // Most lines are neither: skip parsing them a second time.
  if (!line.includes('"name":"Skill"') && !line.includes('"type":"user"'))
    return null;
  let entry: RawEntry;
  try {
    entry = JSON.parse(line) as RawEntry;
  }
  catch {
    return null;
  }
  if (entry.isSidechain === true)
    return null;
  if (entry.type === 'assistant') {
    for (const block of blocksOf(entry)) {
      const skill = block.input?.skill;
      if (block.type === 'tool_use' && block.name === 'Skill' && typeof skill === 'string' && skill)
        return { name: skill, kind: 'start' };
    }
    return null;
  }
  const texts = userTexts(entry);
  if (!texts)
    return null;
  const command = commandOf(texts);
  return command ? { name: command, kind: 'start' } : { kind: 'prompt' };
}

/** The longest prompt title, in characters, ellipsis included. */
const PROMPT_TITLE_LENGTH = 80;
/** Texts Claude Code writes on the user's behalf: a background task's notification, a `!` shell command and its output, an interruption. */
const NOTICE_START = /^\s*(?:<(?:task-notification|bash-(?:input|stdout|stderr))>|\[Request interrupted by user)/;
/** The notes an IDE extension puts before the prompt: the file open in the editor, or the selection. */
const IDE_NOTES = /^(?:\s*<(ide_[a-z_]+)>[\s\S]*?<\/\1>)+/;

/**
 * Reads a real prompt of the main thread as a fallback title: its text's first
 * non-empty line, IDE notes skipped, whitespace collapsed, cut to `PROMPT_TITLE_LENGTH` characters.
 * Null for any other line, including slash commands, command output, task
 * notifications, interruptions, tool results, meta messages, compaction summaries
 * and subagent lines.
 */
export function parsePromptTitle(line: string): TitleLine | null {
  // Most lines are not user lines: skip parsing them a second time.
  if (!line.includes('"type":"user"'))
    return null;
  let entry: RawEntry;
  try {
    entry = JSON.parse(line) as RawEntry;
  }
  catch {
    return null;
  }
  const texts = userTexts(entry);
  if (!texts || typeof entry.sessionId !== 'string' || !entry.sessionId || commandOf(texts) || texts.some(text => NOTICE_START.test(text)))
    return null;
  const first = texts.map(text => text.replace(IDE_NOTES, '')).join('\n').split('\n').map(text => text.replace(/\s+/g, ' ').trim()).find(Boolean);
  if (!first)
    return null;
  // By code point, so an emoji is never cut in half.
  const chars = Array.from(first);
  const title = chars.length > PROMPT_TITLE_LENGTH ? `${chars.slice(0, PROMPT_TITLE_LENGTH - 1).join('')}…` : first;
  return { sessionId: entry.sessionId, source: 'prompt', title };
}

/** What a user line says about the turns of a conversation. */
export interface PromptLine {
  /** The raw `promptId` the line carries; absent on a line without one. */
  id?: string;
  /** A main-thread "[Request interrupted by user…]" line. */
  interruption: boolean;
  /** `user` for a typed prompt or slash command, `auto` for what Claude Code starts on its own (a task notification, a peer message); absent for any other line. */
  start?: 'auto' | 'user';
}

const INTERRUPTION_START = /^\s*\[Request interrupted by user/;
const TASK_NOTIFICATION_START = /^\s*<task-notification>/;

/** How a main-thread user line that holds no tool result starts a turn, if it does. */
function promptStart(entry: RawEntry, texts: readonly string[] | null, interruption: boolean): PromptLine['start'] {
  if (interruption || entry.isSidechain === true || entry.isCompactSummary === true || blocksOf(entry).some(block => block.type === 'tool_result'))
    return undefined;
  const kind = entry.origin?.kind;
  if (typeof kind === 'string' && kind && kind !== 'human')
    return 'auto';
  if (kind === 'human')
    return 'user';
  // Without an origin (older Claude Code), the text tells; meta lines, command output and the rest are none.
  if (!texts)
    return undefined;
  if (texts.some(text => TASK_NOTIFICATION_START.test(text)))
    return 'auto';
  return texts.some(text => NOTICE_START.test(text)) ? undefined : 'user';
}

/**
 * Reads what a user line says about the turns: its raw prompt id, whether it
 * interrupts the model, and whether it starts a turn. Tool results carry an id and
 * start nothing. Null for any other line, and for a user line with neither an id nor an interruption.
 */
export function parsePromptLine(line: string): PromptLine | null {
  // Most lines are not user lines: skip parsing them a second time.
  if (!line.includes('"type":"user"'))
    return null;
  let entry: RawEntry;
  try {
    entry = JSON.parse(line) as RawEntry;
  }
  catch {
    return null;
  }
  if (entry.type !== 'user')
    return null;
  const texts = userTexts(entry);
  const interruption = texts?.some(text => INTERRUPTION_START.test(text)) ?? false;
  const id = typeof entry.promptId === 'string' && entry.promptId ? entry.promptId : undefined;
  if (!id && !interruption)
    return null;
  const parsed: PromptLine = { interruption };
  if (id)
    parsed.id = id;
  const start = promptStart(entry, texts, interruption);
  if (start)
    parsed.start = start;
  return parsed;
}

/** Counts by name: tool names, or the kinds of shell commands. */
type Counts = Partial<Record<string, number>>;

function sameTools(a: Counts | undefined, b: Counts | undefined): boolean {
  if (!a || !b)
    return a === b;
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every(name => a[name] === b[name]);
}

function addTools<T extends Counts>(a: T | undefined, b: T | undefined): T | undefined {
  if (!a || !b)
    return a ?? b;
  const sum: Counts = { ...a };
  for (const [name, count] of Object.entries(b))
    sum[name] = (sum[name] ?? 0) + (count ?? 0);
  return sum as T;
}

/**
 * Adds a record, deduplicating by key. Claude Code writes a message once per
 * content block while streaming; only `output` grows between copies, so the
 * highest one is final. The final copy also replaces a stored record without
 * `sessionId` (imported before the metadata fields existed) to fill them in;
 * earlier copies are skipped, as their `thinking` may still be partial.
 *
 * Each copy holds one block, so its tool calls are added up, but only among
 * the copies already met (`seen` holds their keys): the first copy of a
 * message not met yet replaces the stored tools instead, so re-reading a
 * transcript does not count them twice. A skill, agent type or agent id, once
 * set, is kept, and a stored record without an agent type or id gets the one
 * given. The input sizes and the command kinds follow the same rules as the tool calls. The turn
 * (`promptId`, `auto`) is the stored one, else the new copy's, and the format the higher.
 * The result sizes, failures, lines changed and interruption (`context`, `errors`, `linesAdded`,
 * `linesRemoved`, `interrupted`) are always the stored ones.
 * Returns whether the map changed.
 */
export function mergeRecord(records: Map<string, UsageRecord>, record: UsageRecord, seen = new Set<string>()): boolean {
  const existing = records.get(record.key);
  const again = seen.has(record.key);
  seen.add(record.key);
  if (!existing) {
    records.set(record.key, record);
    return true;
  }
  const tools = again ? addTools(existing.tools, record.tools) : record.tools;
  const toolInput = again ? addTools(existing.toolInput, record.toolInput) : record.toolInput;
  const commands = again ? addTools(existing.commands, record.commands) : record.commands;
  const skill = existing.skill ?? record.skill;
  const fills = !existing.sessionId && record.sessionId && record.output === existing.output;
  const base = record.output > existing.output || fills ? record : existing;
  const agentId = existing.agentId ?? record.agentId;
  const agentType = existing.agentType ?? record.agentType;
  // The turn is the stored one when there is one: a later copy of the message is the same call.
  const turn = existing.promptId === undefined ? record : existing;
  const format = Math.max(existing.format ?? 0, record.format ?? 0) || undefined;
  if (base === existing && sameTools(tools, existing.tools) && sameTools(toolInput, existing.toolInput) && sameTools(commands, existing.commands) && skill === existing.skill && agentId === existing.agentId && agentType === existing.agentType && turn.promptId === existing.promptId && turn.auto === existing.auto && format === existing.format)
    return false;
  const merged = { ...base };
  if (agentId)
    merged.agentId = agentId;
  if (agentType)
    merged.agentType = agentType;
  if (existing.context)
    merged.context = existing.context;
  if (existing.errors)
    merged.errors = existing.errors;
  if (existing.linesAdded)
    merged.linesAdded = existing.linesAdded;
  if (existing.linesRemoved)
    merged.linesRemoved = existing.linesRemoved;
  if (existing.interrupted)
    merged.interrupted = true;
  if (tools)
    merged.tools = tools;
  else
    delete merged.tools;
  if (toolInput)
    merged.toolInput = toolInput;
  else
    delete merged.toolInput;
  if (commands)
    merged.commands = commands;
  else
    delete merged.commands;
  if (skill)
    merged.skill = skill;
  else
    delete merged.skill;
  if (format)
    merged.format = format;
  else
    delete merged.format;
  if (turn.promptId === undefined)
    delete merged.promptId;
  else
    merged.promptId = turn.promptId;
  if (turn.auto)
    merged.auto = true;
  else
    delete merged.auto;
  records.set(record.key, merged);
  return true;
}
