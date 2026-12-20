import { randomUUID } from 'node:crypto';
import { appendFile, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

import type { ApiEvent, SessionInfo, Settings, Snapshot, Status, UsageRecord } from '../core/types.ts';

import { DEFAULT_LIMIT_THRESHOLD } from '../core/sessions.ts';
import { DEFAULT_WEEK_LIMIT_THRESHOLD } from '../core/weekHistory.ts';

/** A tool call whose result has not been read yet: the message it belongs to and the tool. */
export interface OpenCall {
  name: string;
  key: string;
}

/** The turn a transcript was at when read: the id of the line that started it, and whether Claude Code started it. */
export interface PromptState {
  id: string;
  auto?: true;
}

/**
 * Per transcript: how far it was read, the skill or command active at that point, the tool calls
 * still waiting for their result, the turn it was in and, for a main transcript, the raw prompt ids
 * that map to a turn other than their own (a subagent's lines carry the main thread's raw ids) and the key
 * of its last main-thread call, which an interruption read in a later run marks.
 */
export type ScanState = Record<string, { aliases?: Record<string, string>; calls?: Record<string, OpenCall>; last?: string; malformed?: number; mtimeMs: number; offset: number; prompt?: PromptState; skill?: string }>;

/**
 * Bumped when records gain fields, or a new kind of entry (events) is read,
 * that only a full re-read of the transcripts can fill in for what was already
 * imported (see `collect`).
 */
export const SCAN_FORMAT = 11;

/** Contents of `scan-state.json`. */
export interface StoredScanState {
  files: ScanState;
  format: number;
}

/**
 * The scan state keyed with '/', as `scanTranscripts` writes it; a stored one may hold '\' keys from a
 * Windows collector. Of two entries for one file, the one read further wins: every line before its offset is imported.
 */
function withSlashKeys(files: ScanState): ScanState {
  const result: ScanState = {};
  for (const [key, entry] of Object.entries(files)) {
    const id = key.replaceAll('\\', '/');
    const other = result[id];
    // An entry from before offsets existed has none: any real offset beats it.
    if (!other || (entry.offset ?? -1) > (other.offset ?? -1))
      result[id] = entry;
  }
  return result;
}

/** The endpoint is opt-in: nothing reads Claude Code's credentials until the user turns it on. */
export const DEFAULT_SETTINGS: Settings = { endpointEnabled: false, limitThreshold: DEFAULT_LIMIT_THRESHOLD, planHistory: [], throttleMinutes: 15, updateCheck: true, weekLimitThreshold: DEFAULT_WEEK_LIMIT_THRESHOLD };

export function dataDir(): string {
  return process.env.CCA_DATA_DIR ?? join(homedir(), '.claude-code-analytics');
}

export function claudeDir(): string {
  return process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
}

async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return undefined;
    throw error;
  }
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  const text = await readText(path);
  return text === undefined ? fallback : JSON.parse(text) as T;
}

async function readJsonLines<T>(path: string): Promise<T[]> {
  const text = await readText(path);
  if (!text)
    return [];
  const values: T[] = [];
  for (const line of text.split('\n')) {
    // A crash mid-append can leave a torn line; skip it rather than fail every run.
    try {
      if (line)
        values.push(JSON.parse(line) as T);
    }
    catch {}
  }
  return values;
}

/** Writes through a temp file and rename, so readers never see half a file. */
async function writeAtomic(path: string, content: string): Promise<void> {
  // Unique per write: the dashboard server can write the same file twice at once.
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, content);
    await rename(temp, path);
  }
  catch (error) {
    // The file keeps its old content; the temp file would stay in the data dir for good.
    await rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}

/** A write killed before its rename leaves its temp file (or a backup's temp folder) behind; one hour is far longer than any write. */
const STALE_TEMP_MS = 60 * 60 * 1000;
/** The names `writeAtomic` and `backupRecords` give their temp files: `<name>.<pid>.<uuid>.tmp`. */
const TEMP_NAME = /\.\d+\.[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\.tmp$/;

/** Files in the data dir; every read and write of collector data goes through here. */
export class Store {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  private path(name: string) {
    return join(this.dir, name);
  }

  async ensureDir(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await this.removeStaleTemps(Date.now());
  }

  /** Removes the temp files and folders of writes that were killed. Best effort: a failure here never stops a run. */
  private async removeStaleTemps(now: number): Promise<void> {
    const names = (await readdir(this.dir).catch(() => [])).filter(name => TEMP_NAME.test(name));
    await Promise.all(names.map(async (name) => {
      const age = await stat(this.path(name)).then(file => now - file.mtimeMs, () => 0);
      if (age > STALE_TEMP_MS)
        await rm(this.path(name), { force: true, recursive: true }).catch(() => {});
    }));
  }

  // Messages are split into one file per month (`messages-YYYY-MM.jsonl`) so a
  // run only rewrites the months it changed.

  /** Oldest month first, whatever order the file system lists them in. */
  private async messageFiles(): Promise<string[]> {
    return (await readdir(this.dir).catch(() => [])).filter(name => /^messages-\d{4}-\d{2}\.jsonl$/.test(name)).sort();
  }

  async loadRecords(): Promise<Map<string, UsageRecord>> {
    const records = new Map<string, UsageRecord>();
    for (const name of await this.messageFiles()) {
      for (const record of await this.loadMessageFile(name))
        records.set(record.key, record);
    }
    return records;
  }

  /** The records of one month file, as listed by `messageFileStats`. */
  async loadMessageFile(name: string): Promise<UsageRecord[]> {
    return readJsonLines<UsageRecord>(this.path(name));
  }

  /** The month files, oldest first, with the size and modification time that tell whether one changed. */
  async messageFileStats(): Promise<{ mtimeMs: number; name: string; size: number }[]> {
    const stats = await Promise.all((await this.messageFiles()).map(async (name) => {
      try {
        const file = await stat(this.path(name));
        return { name, mtimeMs: file.mtimeMs, size: file.size };
      }
      catch (error) {
        // Removed since the listing: it is not there for this call.
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return undefined;
        throw error;
      }
    }));
    return stats.filter(file => file !== undefined);
  }

  async saveRecords(records: Map<string, UsageRecord>, months: Iterable<string>): Promise<void> {
    for (const month of months) {
      const lines = [...records.values()]
        .filter(r => r.ts.startsWith(month))
        .sort((a, b) => a.ts.localeCompare(b.ts))
        .map(r => `${JSON.stringify(r)}\n`);
      await writeAtomic(this.path(`messages-${month}.jsonl`), lines.join(''));
    }
  }

  /**
   * Copies the message files to the `name` folder, unless it already exists:
   * a retry must not replace the backup with records it already changed.
   */
  async backupRecords(name: string): Promise<void> {
    const target = this.path(name);
    if (await stat(target).then(() => true, () => false))
      return;
    // Copied to a temp folder, then renamed, so a crash never leaves half a backup under the real name.
    const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
    await mkdir(temp);
    try {
      for (const file of await this.messageFiles())
        await copyFile(this.path(file), join(temp, file));
      await rename(temp, target);
    }
    catch (error) {
      await rm(temp, { force: true, recursive: true }).catch(() => {});
      throw error;
    }
  }

  // Events (rate-limit hits, overloads, compactions) are few: one file.

  async loadEvents(): Promise<Map<string, ApiEvent>> {
    return new Map((await readJsonLines<ApiEvent>(this.path('events.jsonl'))).map(event => [event.key, event]));
  }

  async saveEvents(events: Map<string, ApiEvent>): Promise<void> {
    const lines = [...events.values()].sort((a, b) => a.ts.localeCompare(b.ts)).map(event => `${JSON.stringify(event)}\n`);
    await writeAtomic(this.path('events.jsonl'), lines.join(''));
  }

  async loadSessions(): Promise<Record<string, SessionInfo>> {
    return readJson<Record<string, SessionInfo>>(this.path('sessions.json'), {});
  }

  async saveSessions(sessions: Record<string, SessionInfo>): Promise<void> {
    await writeAtomic(this.path('sessions.json'), `${JSON.stringify(sessions, null, 2)}
`);
  }

  async loadSnapshots(): Promise<Snapshot[]> {
    return readJsonLines<Snapshot>(this.path('snapshots.jsonl'));
  }

  async appendSnapshot(snapshot: Snapshot): Promise<void> {
    await appendFile(this.path('snapshots.jsonl'), `${JSON.stringify(snapshot)}\n`);
  }

  /**
   * Removes the manual reading taken at `ts` (the first match) and reports
   * whether there was one; endpoint readings are never touched. The removed
   * line is kept in `deleted-readings.jsonl`: a manual reading cannot be typed
   * back. The caller holds the data-dir lock, so nothing is appended meanwhile.
   */
  async deleteManualSnapshot(ts: string): Promise<boolean> {
    const lines = ((await readText(this.path('snapshots.jsonl'))) ?? '').split('\n');
    const index = lines.findIndex((line) => {
      try {
        const snapshot = JSON.parse(line) as Snapshot;
        return snapshot.source === 'manual' && snapshot.ts === ts;
      }
      catch {
        return false;
      }
    });
    if (index === -1)
      return false;
    await appendFile(this.path('deleted-readings.jsonl'), `${lines[index]}\n`);
    lines.splice(index, 1);
    await writeAtomic(this.path('snapshots.jsonl'), lines.join('\n'));
    return true;
  }

  async loadSettings(): Promise<Settings> {
    return { ...DEFAULT_SETTINGS, ...await readJson<Partial<Settings>>(this.path('settings.json'), {}) };
  }

  async saveSettings(settings: Settings): Promise<void> {
    await writeAtomic(this.path('settings.json'), `${JSON.stringify(settings, null, 2)}\n`);
  }

  async loadStatus(): Promise<Status> {
    return readJson<Status>(this.path('status.json'), {});
  }

  async saveStatus(status: Status): Promise<void> {
    await writeAtomic(this.path('status.json'), `${JSON.stringify(status, null, 2)}\n`);
  }

  /** The port of the npm server, which the taskbar widget reads (`widget/src/fetch.rs`): it cannot see `--port` or `CCA_PORT`. */
  async saveServerPort(port: number): Promise<void> {
    await writeAtomic(this.path('server.json'), `${JSON.stringify({ port })}\n`);
  }

  async loadScanState(): Promise<StoredScanState> {
    // Without a file, nothing was imported yet: there is nothing to re-read.
    const stored = await readJson<StoredScanState | ScanState>(this.path('scan-state.json'), { files: {}, format: SCAN_FORMAT });
    // Format 1 was the bare per-file map. A collector still on format 1 (an
    // unrebuilt Docker image) adds per-file keys at the top level: drop them.
    if (typeof stored.format !== 'number')
      return { files: withSlashKeys(stored as ScanState), format: 1 };
    return { files: withSlashKeys((stored as StoredScanState).files), format: stored.format };
  }

  async saveScanState(state: StoredScanState): Promise<void> {
    await writeAtomic(this.path('scan-state.json'), JSON.stringify(state));
  }
}
