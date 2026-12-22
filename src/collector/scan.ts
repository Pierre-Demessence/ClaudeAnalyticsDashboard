import { Buffer } from 'node:buffer';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join, relative, sep } from 'node:path';

import type { TitleLine } from '../core/transcript.ts';
import type { ApiEvent, SessionInfo, TitleSource, UsageRecord } from '../core/types.ts';
import type { OpenCall, PromptState, ScanState } from './store.ts';

import { parseEventLine } from '../core/events.ts';
import { mergeRecord, parsePromptLine, parsePromptTitle, parseSkillSignal, parseTitleLine, parseToolCalls, parseToolResults, parseTranscriptLine } from '../core/transcript.ts';
import { compareVersions } from '../core/versions.ts';
import { SCAN_FORMAT } from './store.ts';

export interface ScanResult {
  /** Newest Claude Code version seen in the scanned files, if any. */
  claudeCodeVersion?: string;
  /** `YYYY-MM` of every message added or updated. */
  changedMonths: Set<string>;
  /** Whether a rate-limit hit, overload or compaction was added. */
  eventsChanged: boolean;
  filesRead: number;
  /** Whether a session title was added or changed. */
  sessionsChanged: boolean;
}

/**
 * Every `.jsonl` under `dir`, in the order of `readdir`'s `recursive` option: a
 * folder's own files, then its subfolders' last first. The order decides which
 * file's copy of a message `mergeRecord` meets first. Subfolders are read in
 * parallel: the `recursive` option reads them one after another, which takes
 * seconds on a Docker bind mount, where each read is a round trip to the host.
 * `include` refuses a subfolder (its path relative to `dir`) before it is read.
 */
export async function listTranscripts(dir: string, include?: (folder: string) => boolean): Promise<string[]> {
  return listFolder(dir, '', include);
}

async function listFolder(dir: string, folder: string, include?: (folder: string) => boolean): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  }
  catch {
    return [];
  }
  const files = entries.filter(e => e.isFile() && e.name.endsWith('.jsonl')).map(e => join(dir, e.name));
  const nested = await Promise.all(entries.filter(e => e.isDirectory()).map((e) => {
    const sub = join(folder, e.name);
    return include && !include(sub) ? [] : listFolder(join(dir, e.name), sub, include);
  }));
  return [files, ...nested.reverse()].flat();
}

function isJson(line: string): boolean {
  try {
    JSON.parse(line);
    return true;
  }
  catch {
    return false;
  }
}

async function readFrom(file: string, offset: number, size: number): Promise<Buffer> {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(size - offset);
    // The file may have shrunk since `stat`: keep only what was actually read.
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
    return buffer.subarray(0, bytesRead);
  }
  finally {
    await handle.close();
  }
}

/** Total malformed lines across the transcripts in the scan state (reset by a re-read). */
export function malformedLineCount(state: ScanState): number {
  return Object.values(state).reduce((sum, entry) => sum + (entry.malformed ?? 0), 0);
}

/**
 * The type of the subagent a transcript belongs to, from the `<name>.meta.json`
 * Claude Code writes beside it, in `subagents/` or, for a subagent a workflow
 * ran, `subagents/workflows/<run>/`. Undefined for a main transcript or a
 * missing or unreadable file.
 */
async function subagentType(file: string): Promise<string | undefined> {
  const dir = dirname(file);
  const inWorkflow = basename(dirname(dir)) === 'workflows' && basename(dirname(dirname(dir))) === 'subagents';
  if (basename(dir) !== 'subagents' && !inWorkflow)
    return undefined;
  try {
    const meta = JSON.parse(await readFile(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')) as { agentType?: unknown };
    return typeof meta.agentType === 'string' && meta.agentType ? meta.agentType : undefined;
  }
  catch {
    return undefined;
  }
}

/** Calls kept per transcript while their result is awaited; calls never answered (an interrupted turn) would pile up. */
const MAX_OPEN_CALLS = 500;
/** The tools whose results count as lines changed: no other tool adds lines. */
const LINE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write']);
const VERSION_PATTERN = /"version":"(\d+(?:\.\d+)*)"/;
const NEWLINE = 0x0A;
/**
 * A partial scan leaves alone a transcript whose modification time, as recorded when it
 * was last read, is older than this.
 * Three days covers a weekend away; each more day adds the cost of the week's conversations.
 */
export const RECENT_MS = 3 * 86_400_000;

export interface ScanOptions {
  /** Look at every transcript (default). Otherwise only the recent ones: see `RECENT_MS`. */
  full?: boolean;
  now?: number;
}

/**
 * The record under `key`, replaced in `records` by a copy the scan may change, once per scan.
 * The server's record cache holds the records it hands over, so a scan never changes one in place.
 */
function ownRecord(records: Map<string, UsageRecord>, key: string, owned: Set<string>): UsageRecord | undefined {
  const record = records.get(key);
  if (!record || owned.has(key))
    return record;
  const copy: UsageRecord = { ...record };
  if (record.context)
    copy.context = Object.fromEntries(Object.entries(record.context).map(([name, tool]) => [name, { ...tool }]));
  if (record.errors)
    copy.errors = Object.fromEntries(Object.entries(record.errors).map(([name, kinds]) => [name, { ...kinds }]));
  records.set(key, copy);
  owned.add(key);
  return copy;
}

/**
 * The turn after a user line that carries a raw prompt id. A start line whose id differs from the
 * current turn opens a turn with that id; any other line with an id that is neither the turn's nor
 * known maps it to the current turn in `aliases`, since Claude Code gives a compaction's lines and a
 * reminder their own ids. A subagent's lines (`mainAliases` given) carry the main thread's ids, which
 * resolve through the main transcript's aliases, else stay raw. Known edge: a late tool result that
 * carries an older turn's id is aliased to the current turn, so a subagent line with that old id
 * resolves to the wrong turn; late results are rare, and an id's alias is dropped when its start
 * line comes (a reminder met before its start) so it is not kept as an alias of the turn before.
 */
function nextPrompt(prompt: PromptState | undefined, aliases: Record<string, string>, rawId: string, start: 'auto' | 'user' | undefined, mainAliases: Record<string, string> | undefined): PromptState | undefined {
  if (mainAliases)
    return { id: mainAliases[rawId] ?? rawId };
  if (start && rawId !== prompt?.id) {
    // A line met before its own start (a reminder) was aliased to the turn before: that id is a turn now.
    delete aliases[rawId];
    return { id: rawId, ...(start === 'auto' && { auto: true as const }) };
  }
  if (prompt && rawId !== prompt.id && !(rawId in aliases))
    aliases[rawId] = prompt.id;
  return prompt;
}

/** Precedence of the title sources: a title never gives way to one of a lower rank. */
const TITLE_RANK: Record<TitleSource, number> = { ai: 1, custom: 2, prompt: 0 };

/**
 * Stores a title unless the session has one from a higher-ranked source. Within a
 * source the latest title wins, except the prompt: only a conversation's first one counts.
 * Returns whether `sessions` changed.
 */
function applyTitle(sessions: Record<string, SessionInfo>, line: TitleLine): boolean {
  const stored = sessions[line.sessionId];
  if (stored) {
    const source = stored.source ?? 'ai';
    if (line.source === 'prompt' || TITLE_RANK[line.source] < TITLE_RANK[source] || (line.source === source && line.title === stored.title))
      return false;
  }
  sessions[line.sessionId] = { source: line.source, title: line.title };
  return true;
}

/** Undefined for a file deleted since it was listed. */
async function statIfPresent(file: string) {
  try {
    return await stat(file);
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return undefined;
    throw error;
  }
}

/**
 * Imports usage from every changed transcript under `<claudeDir>/projects`
 * (subagent files included) into `records`, conversation titles into
 * `sessions` and rate-limit hits, overloads and compactions into `events`.
 * Updates `state` in place. A record it was given is replaced by a changed copy, never
 * changed itself.
 *
 * Transcripts are append-only, so only the bytes after the last scanned
 * offset are read. A trailing line without a newline that is not valid JSON
 * is still being written; it is left for the next run.
 *
 * A scan that is not `full` skips the transcripts recorded as modified over `RECENT_MS`
 * ago, and the session folders of such a transcript: it lists and stats far less,
 * which is what takes seconds on a Docker bind mount.
 */
export async function scanTranscripts(claudeDir: string, records: Map<string, UsageRecord>, state: ScanState, sessions: Record<string, SessionInfo> = {}, events: Map<string, ApiEvent> = new Map(), { full = true, now = Date.now() }: ScanOptions = {}): Promise<ScanResult> {
  const projectsDir = join(claudeDir, 'projects');
  const result: ScanResult = { changedMonths: new Set(), eventsChanged: false, filesRead: 0, sessionsChanged: false };
  // Messages met in this scan: `mergeRecord` adds up their tool calls only among these.
  const seen = new Set<string>();
  // Records this scan has replaced by its own copy.
  const owned = new Set<string>();

  // Each stat costs milliseconds on a Docker bind mount: run them together,
  // then process the files in listing order.
  // A file with no state entry is new. A session folder gains files only while its main transcript is written.
  const recent = (id: string) => !state[id] || now - state[id].mtimeMs <= RECENT_MS;
  // Keyed with '/' on every OS: the Docker container and a Windows dev server share the scan state.
  const idOf = (file: string) => relative(projectsDir, file).split(sep).join('/');
  const listed = full
    ? await listTranscripts(projectsDir)
    : await listTranscripts(projectsDir, (folder) => {
        const [project, session] = folder.split(sep) as [string, string | undefined];
        return session === undefined || recent(`${project}/${session}.jsonl`);
      });
  const files = full ? listed : listed.filter(file => recent(idOf(file)));
  const infos = await Promise.all(files.map(statIfPresent));

  for (const [index, file] of files.entries()) {
    const info = infos[index];
    if (!info)
      continue;
    const id = idOf(file);
    const previous = state[id];
    if (previous && previous.offset === info.size && previous.mtimeMs === info.mtimeMs)
      continue;

    // A file that shrank or changed without growing was rewritten: start over.
    const resume = previous && previous.offset < info.size ? previous : undefined;
    let offset = resume?.offset ?? 0;
    let malformed = resume?.malformed ?? 0;

    const buffer = await readFrom(file, offset, info.size);
    const lastNewline = buffer.lastIndexOf(NEWLINE);
    const lines = buffer.subarray(0, lastNewline + 1).toString('utf8').split('\n');
    const tail = buffer.subarray(lastNewline + 1).toString('utf8');
    const tailComplete = tail !== '' && isJson(tail);
    if (tailComplete)
      lines.push(tail);
    // Count bytes from the buffer, not the decoded text, which may differ for invalid UTF-8.
    offset += tailComplete ? buffer.length : lastNewline + 1;

    const project = id.split('/')[0]!;
    let skill = resume?.skill;
    const calls: Record<string, OpenCall> = { ...resume?.calls };
    // Messages whose stored result sizes this read from the start has replaced.
    const fresh = new Set<string>();
    const agentType = await subagentType(file);
    // A transcript in a session's subfolder is a subagent's: its user lines carry the main thread's raw prompt ids.
    const [, session, ...nested] = id.split('/');
    const mainAliases = nested.length > 0 ? state[`${project}/${session}.jsonl`]?.aliases ?? {} : undefined;
    const aliases: Record<string, string> = { ...resume?.aliases };
    let prompt: PromptState | undefined = resume?.prompt;
    // The key of the last main-thread call: an interruption marks it, also when it is read in a later run.
    let last = resume?.last;
    for (const line of lines) {
      if (!line)
        continue;
      const turn = parsePromptLine(line);
      if (turn?.id)
        prompt = nextPrompt(prompt, aliases, turn.id, turn.start, mainAliases);
      if (turn?.interruption && !mainAliases && prompt && last) {
        // Only a call of the interrupted turn: an interruption before the turn's first call marks none.
        const interrupted = records.get(last);
        if (interrupted && !interrupted.interrupted && interrupted.promptId === prompt.id) {
          ownRecord(records, last, owned)!.interrupted = true;
          result.changedMonths.add(interrupted.ts.slice(0, 7));
        }
      }
      const sizes = parseToolResults(line);
      if (sizes.length > 0) {
        for (const size of sizes) {
          const call = calls[size.id];
          if (!call)
            continue;
          delete calls[size.id];
          const answered = ownRecord(records, call.key, owned);
          if (!answered)
            continue;
          // A transcript read from its start sizes its results again: drop what an earlier read stored.
          if (!resume && !fresh.has(call.key)) {
            answered.context = {};
            delete answered.errors;
            delete answered.linesAdded;
            delete answered.linesRemoved;
            fresh.add(call.key);
          }
          const tool = ((answered.context ??= {})[call.name] ??= { chars: 0, images: 0, results: 0 });
          tool.chars += size.chars;
          tool.images += size.images;
          tool.results++;
          if (size.error) {
            const kinds = ((answered.errors ??= {})[call.name] ??= {});
            kinds[size.error] = (kinds[size.error] ?? 0) + 1;
          }
          if (LINE_TOOLS.has(call.name)) {
            if (size.linesAdded)
              answered.linesAdded = (answered.linesAdded ?? 0) + size.linesAdded;
            if (size.linesRemoved)
              answered.linesRemoved = (answered.linesRemoved ?? 0) + size.linesRemoved;
          }
          result.changedMonths.add(answered.ts.slice(0, 7));
        }
        continue;
      }
      const record = parseTranscriptLine(line, project, skill, agentType);
      // A skill applies to the messages after the line that starts it.
      const signal = parseSkillSignal(line);
      if (signal)
        skill = signal.kind === 'start' ? signal.name : undefined;
      if (record) {
        record.format = SCAN_FORMAT;
        if (prompt) {
          record.promptId = prompt.id;
          // A subagent's call carries the turn, never its start: prompts are counted from main-thread calls.
          if (prompt.auto && !record.sidechain)
            record.auto = true;
        }
        if (!record.sidechain)
          last = record.key;
        for (const call of parseToolCalls(line))
          calls[call.id] = { name: call.name, key: record.key };
        // Lines after the stored offset continue messages already stored: add their tools.
        if (resume)
          seen.add(record.key);
        if (mergeRecord(records, record, seen))
          result.changedMonths.add(record.ts.slice(0, 7));
        const version = VERSION_PATTERN.exec(line)?.[1];
        if (version && (!result.claudeCodeVersion || compareVersions(version, result.claudeCodeVersion) > 0))
          result.claudeCodeVersion = version;
      }
      else {
        const event = parseEventLine(line);
        const title = event ? null : parseTitleLine(line) ?? parsePromptTitle(line);
        if (event) {
          if (!events.has(event.key)) {
            events.set(event.key, event);
            result.eventsChanged = true;
          }
        }
        else if (title) {
          if (applyTitle(sessions, title))
            result.sessionsChanged = true;
        }
        else if (!isJson(line)) {
          malformed++;
        }
      }
    }
    const open = Object.keys(calls);
    for (const callId of open.slice(0, Math.max(0, open.length - MAX_OPEN_CALLS)))
      delete calls[callId];
    state[id] = {
      malformed,
      mtimeMs: info.mtimeMs,
      offset,
      ...(Object.keys(aliases).length > 0 && { aliases }),
      ...(Object.keys(calls).length > 0 && { calls }),
      ...(last && { last }),
      ...(prompt && { prompt }),
      ...(skill && { skill }),
    };
    result.filesRead++;
  }
  return result;
}
