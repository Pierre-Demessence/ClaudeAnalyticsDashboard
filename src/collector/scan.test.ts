// @vitest-environment node
import { appendFile, mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApiEvent, SessionInfo, UsageRecord } from '../core/types.ts';
import type { ScanState } from './store.ts';

import { QUALITY_FORMAT } from '../core/quality.ts';
import { listTranscripts, malformedLineCount, scanTranscripts } from './scan.ts';
import { SCAN_FORMAT } from './store.ts';

const gone = vi.hoisted(() => ({ path: undefined as string | undefined }));

// Passes through, but counts the reads and can make one file vanish between its listing and its stat.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readdir: vi.fn(actual.readdir),
    stat: vi.fn(async (path: string) => {
      if (path === gone.path)
        throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
      return actual.stat(path);
    }),
  };
});

/** Freezes a record and everything nested in it: a write to it then throws. */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

function line(id: string, output = 10) {
  return `${JSON.stringify({
    message: { id, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: output } },
    requestId: `req_${id}`,
    timestamp: '2026-10-02T08:00:00Z',
    type: 'assistant',
  })}\n`;
}

describe('scanTranscripts', () => {
  let claudeDir: string;
  let file: string;
  let records: Map<string, UsageRecord>;
  let state: ScanState;

  beforeEach(async () => {
    claudeDir = await mkdtemp(join(tmpdir(), 'cca-scan-'));
    await mkdir(join(claudeDir, 'projects', 'proj'), { recursive: true });
    file = join(claudeDir, 'projects', 'proj', 'session.jsonl');
    records = new Map();
    state = {};
  });
  afterEach(async () => {
    await rm(claudeDir, { force: true, recursive: true });
  });

  it('reads only what was appended since the last scan', async () => {
    await writeFile(file, line('a'));
    await scanTranscripts(claudeDir, records, state);
    const firstOffset = Object.values(state)[0]!.offset;

    await appendFile(file, line('b'));
    // Drop the record from the map: a full re-read would bring it back.
    records.delete('a|req_a');
    const result = await scanTranscripts(claudeDir, records, state);
    expect(result.filesRead).toBe(1);
    expect([...records.keys()]).toEqual(['b|req_b']);
    expect(Object.values(state)[0]!.offset).toBeGreaterThan(firstOffset);
  });

  it('keys the scan state with / on every OS, so a Docker and a Windows collector share it', async () => {
    const subagent = join(claudeDir, 'projects', 'proj', 'session', 'subagents', 'agent-1.jsonl');
    await mkdir(join(subagent, '..'), { recursive: true });
    await writeFile(file, line('a'));
    await writeFile(subagent, line('b'));
    await scanTranscripts(claudeDir, records, state);
    expect(Object.keys(state).sort()).toEqual(['proj/session.jsonl', 'proj/session/subagents/agent-1.jsonl']);

    // Entries written by the other OS are found: nothing is read again.
    const result = await scanTranscripts(claudeDir, records, state, {}, new Map(), { full: false });
    expect(result.filesRead).toBe(0);
  });

  it('re-reads a file whose state entry predates offsets', async () => {
    await writeFile(file, line('a'));
    await scanTranscripts(claudeDir, records, state);
    const [id, entry] = Object.entries(state)[0]!;
    state[id] = { malformed: entry.malformed, mtimeMs: entry.mtimeMs } as ScanState[string];
    records.clear();

    const result = await scanTranscripts(claudeDir, records, state);
    expect(result.filesRead).toBe(1);
    expect([...records.keys()]).toEqual(['a|req_a']);
    expect(state[id]!.offset).toBe(entry.offset);
  });

  it('lists the transcripts of nested folders in the order of a recursive readdir', async () => {
    const projects = join(claudeDir, 'projects');
    for (const session of ['s1', 's2']) {
      const subagents = join(projects, 'proj', session, 'subagents');
      await mkdir(join(subagents, 'workflows', 'wf_1'), { recursive: true });
      await writeFile(join(projects, 'proj', `${session}.jsonl`), line(session));
      await writeFile(join(subagents, 'agent-1.jsonl'), line(`${session}-agent`));
      await writeFile(join(subagents, 'agent-1.meta.json'), '{}');
      await writeFile(join(subagents, 'workflows', 'wf_1', 'agent-2.jsonl'), line(`${session}-wf`));
    }
    await mkdir(join(projects, 'other'));
    await writeFile(join(projects, 'other', 'session.jsonl'), line('c'));

    const listed = await listTranscripts(projects);
    const expected = (await readdir(projects, { recursive: true, withFileTypes: true }))
      .filter(e => e.isFile() && e.name.endsWith('.jsonl'))
      .map(e => join(e.parentPath, e.name));
    expect(listed).toHaveLength(7);
    expect(listed).toEqual(expected);
  });

  it('lists nothing without a projects folder', async () => {
    expect(await listTranscripts(join(claudeDir, 'missing'))).toEqual([]);
  });

  it('skips unchanged files', async () => {
    await writeFile(file, line('a'));
    await scanTranscripts(claudeDir, records, state);
    expect((await scanTranscripts(claudeDir, records, state)).filesRead).toBe(0);
  });

  it('leaves a line still being written for the next scan', async () => {
    const full = line('a');
    await writeFile(file, full.slice(0, 20));
    await scanTranscripts(claudeDir, records, state);
    expect(records.size).toBe(0);
    expect(malformedLineCount(state)).toBe(0);

    await appendFile(file, full.slice(20));
    await scanTranscripts(claudeDir, records, state);
    expect(records.size).toBe(1);
  });

  it('accepts a complete last line without a newline', async () => {
    await writeFile(file, line('a').trimEnd());
    await scanTranscripts(claudeDir, records, state);
    expect(records.size).toBe(1);
  });

  it('adds one overload for a request retried after it, from its first retry', async () => {
    const retry = (retryAttempt: number) => `${JSON.stringify({ error: { status: 529 }, retryAttempt, sessionId: 's', subtype: 'api_error', timestamp: `2026-10-02T08:00:0${retryAttempt}Z`, type: 'system', uuid: `retry-${retryAttempt}` })}\n`;
    await writeFile(file, `${line('a')}${retry(1)}${retry(2)}`);
    const events = new Map<string, ApiEvent>();
    const result = await scanTranscripts(claudeDir, records, state, {}, events);

    expect([...events.values()]).toEqual([{ key: 'retry-1', kind: 'overload', sessionId: 's', ts: '2026-10-02T08:00:01Z' }]);
    expect(result.eventsChanged).toBe(true);
    expect(malformedLineCount(state)).toBe(0);
  });

  it('starts over when a file shrinks, and keeps a running malformed count', async () => {
    await writeFile(file, `${line('a')}{broken\n${line('b')}`);
    await scanTranscripts(claudeDir, records, state);
    expect(malformedLineCount(state)).toBe(1);

    await appendFile(file, line('c'));
    await scanTranscripts(claudeDir, records, state);
    expect(malformedLineCount(state)).toBe(1);

    await writeFile(file, line('d'));
    await scanTranscripts(claudeDir, records, state);
    expect(records.has('d|req_d')).toBe(true);
    expect(malformedLineCount(state)).toBe(0);
  });
});

describe('scanTranscripts tools and skills', () => {
  let claudeDir: string;
  let file: string;

  const assistant = (id: string, blocks: unknown[]) => `${JSON.stringify({
    message: { id, content: blocks, model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 10 } },
    requestId: `req_${id}`,
    timestamp: '2026-10-02T08:00:00Z',
    type: 'assistant',
  })}\n`;
  const tool = (name: string, input: unknown = {}) => ({ id: `tool_${name}`, name, input, type: 'tool_use' });
  const user = (content: unknown) => `${JSON.stringify({ message: { content, role: 'user' }, type: 'user' })}\n`;
  const command = (name: string) => user(`<command-name>${name}</command-name>\n<command-args></command-args>`);
  const result = user([{ content: 'ok', tool_use_id: 'tool_Skill', type: 'tool_result' }]);

  beforeEach(async () => {
    claudeDir = await mkdtemp(join(tmpdir(), 'cca-skills-'));
    await mkdir(join(claudeDir, 'projects', 'proj'), { recursive: true });
    file = join(claudeDir, 'projects', 'proj', 'session.jsonl');
  });
  afterEach(async () => {
    await rm(claudeDir, { force: true, recursive: true });
  });

  it('adds up the tool calls of a message streamed as one line per block', async () => {
    await writeFile(file, assistant('a', [{ type: 'thinking' }]) + assistant('a', [tool('Read')]) + assistant('a', [tool('Read')]) + assistant('b', [{ text: 'hi', type: 'text' }]));
    const records = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, records, {});
    expect(records.get('a|req_a')?.tools).toEqual({ Read: 2 });
    expect(records.get('b|req_b')?.tools).toEqual({});
  });

  it('does not count tools twice when a transcript is read again', async () => {
    await writeFile(file, assistant('a', [tool('Read')]) + assistant('a', [tool('Bash')]));
    const records = new Map<string, UsageRecord>();
    // An empty scan state makes each scan read the file from the start, as a format bump does.
    await scanTranscripts(claudeDir, records, {});
    await scanTranscripts(claudeDir, records, {});
    await scanTranscripts(claudeDir, records, {});
    expect(records.get('a|req_a')?.tools).toEqual({ Bash: 1, Read: 1 });
  });

  it('keeps the tools of a message whose lines fall in two scans', async () => {
    await writeFile(file, assistant('a', [{ type: 'thinking' }]) + assistant('a', [tool('Read')]));
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    await scanTranscripts(claudeDir, records, state);

    await appendFile(file, assistant('a', [tool('Bash')]));
    await scanTranscripts(claudeDir, records, state);
    expect(records.get('a|req_a')?.tools).toEqual({ Bash: 1, Read: 1 });
  });

  const called = (id: string, name: string) => assistant(id, [{ id: `toolu_${id}`, name, input: {}, type: 'tool_use' }]);
  const answered = (id: string, content: unknown) => user([{ content, tool_use_id: `toolu_${id}`, type: 'tool_result' }]);

  it('sizes each result under the tool of the call it answers', async () => {
    await writeFile(file, called('a', 'Read') + called('b', 'mcp__plugin_playwright_playwright__browser_snapshot') + answered('a', 'x'.repeat(40)) + answered('b', [{ text: 'abcd', type: 'text' }, { source: { data: 'secret', type: 'base64' }, type: 'image' }]));
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    const scanned = await scanTranscripts(claudeDir, records, state);
    expect(records.get('a|req_a')?.context).toEqual({ Read: { chars: 40, images: 0, results: 1 } });
    expect(records.get('b|req_b')?.context).toEqual({ mcp__plugin_playwright_playwright__browser_snapshot: { chars: 4, images: 1, results: 1 } });
    expect([...scanned.changedMonths]).toEqual(['2026-10']);
    expect(Object.values(state)[0]!.calls).toBeUndefined();
    expect(malformedLineCount(state)).toBe(0);
  });

  it('attributes a result read in a later scan than its call', async () => {
    await writeFile(file, called('a', 'Bash'));
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    await scanTranscripts(claudeDir, records, state);
    expect(records.get('a|req_a')?.context).toBeUndefined();
    expect(Object.values(state)[0]!.calls).toEqual({ toolu_a: { name: 'Bash', key: 'a|req_a' } });

    await appendFile(file, answered('a', 'x'.repeat(8)));
    const scanned = await scanTranscripts(claudeDir, records, state);
    expect(records.get('a|req_a')?.context).toEqual({ Bash: { chars: 8, images: 0, results: 1 } });
    expect([...scanned.changedMonths]).toEqual(['2026-10']);
    expect(Object.values(state)[0]!.calls).toBeUndefined();
  });

  it('never changes a record it was given, whether it resumes a transcript or reads it again', async () => {
    await writeFile(file, called('a', 'Read') + answered('a', 'x'.repeat(10)) + called('b', 'Bash'));
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    await scanTranscripts(claudeDir, records, state);
    const given = [...records.values()].map(deepFreeze);
    const before = structuredClone(given);

    // A result for `b`, and a later block of message `a` with a call of its own.
    await appendFile(file, answered('b', 'yy') + assistant('a', [tool('Bash')]));
    await scanTranscripts(claudeDir, records, state);
    expect(given).toEqual(before);
    expect(records.get('b|req_b')?.context).toEqual({ Bash: { chars: 2, images: 0, results: 1 } });
    expect(records.get('a|req_a')?.tools).toEqual({ Bash: 1, Read: 1 });

    const second = [...records.values()].map(deepFreeze);
    const secondBefore = structuredClone(second);
    await scanTranscripts(claudeDir, records, {});
    expect(second).toEqual(secondBefore);
    expect(records.get('a|req_a')?.context).toEqual({ Read: { chars: 10, images: 0, results: 1 } });
    expect(records.get('b|req_b')?.context).toEqual({ Bash: { chars: 2, images: 0, results: 1 } });
  });

  it('does not count results twice when a transcript is read again', async () => {
    await writeFile(file, called('a', 'Read') + answered('a', 'x'.repeat(40)));
    const records = new Map<string, UsageRecord>();
    // An empty scan state makes each scan read the file from the start, as a format bump does.
    await scanTranscripts(claudeDir, records, {});
    await scanTranscripts(claudeDir, records, {});
    expect(records.get('a|req_a')?.context).toEqual({ Read: { chars: 40, images: 0, results: 1 } });
  });

  it('ignores a result whose call is unknown', async () => {
    await writeFile(file, called('a', 'Read') + answered('zzz', 'x'.repeat(40)));
    const records = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, records, {});
    expect(records.get('a|req_a')?.context).toBeUndefined();
  });

  const failed = (id: string, content: unknown, extra: Record<string, unknown> = {}) => `${JSON.stringify({ message: { content: [{ content, is_error: true, tool_use_id: `toolu_${id}`, type: 'tool_result' }], role: 'user' }, type: 'user', ...extra })}\n`;

  it('counts a failed result under the tool of the call it answers and the kind of its failure', async () => {
    const both = assistant('a', [{ id: 'toolu_a1', name: 'Bash', input: {}, type: 'tool_use' }, { id: 'toolu_a2', name: 'Bash', input: {}, type: 'tool_use' }, { id: 'toolu_a3', name: 'Read', input: {}, type: 'tool_use' }]);
    const results = failed('a1', 'Exit code 1\nboom') + failed('a2', 'Exit code 2') + failed('a3', 'File does not exist.') + called('b', 'Edit') + answered('b', 'fine');
    await writeFile(file, both + results);
    const records = new Map<string, UsageRecord>();
    const scanned = await scanTranscripts(claudeDir, records, {});
    expect(records.get('a|req_a')?.errors).toEqual({ Bash: { failed: 2 }, Read: { missing: 1 } });
    expect(records.get('a|req_a')?.context).toEqual({ Bash: { chars: 27, images: 0, results: 2 }, Read: { chars: 20, images: 0, results: 1 } });
    expect(records.get('b|req_b')?.errors).toBeUndefined();
    expect([...scanned.changedMonths]).toEqual(['2026-10']);
  });

  it('reads the refusal fields of a line holding one result', async () => {
    await writeFile(file, called('a', 'Bash') + failed('a', 'Permission to use Bash has been denied.', { permissionDecision: { decision: 'reject', source: 'user_reject' } }) + called('b', 'Bash') + failed('b', 'Exit code 1', { toolDenialKind: 'hook' }));
    const records = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, records, {});
    expect(records.get('a|req_a')?.errors).toEqual({ Bash: { rejected: 1 } });
    expect(records.get('b|req_b')?.errors).toEqual({ Bash: { blocked: 1 } });
  });

  it('counts a failure whose result is read in a later scan, without changing the record it was given', async () => {
    await writeFile(file, called('a', 'Bash') + failed('a', 'Exit code 1') + called('b', 'Read'));
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    await scanTranscripts(claudeDir, records, state);
    const given = [...records.values()].map(deepFreeze);
    const before = structuredClone(given);

    await appendFile(file, failed('b', 'File does not exist.') + assistant('a', [{ id: 'toolu_a9', name: 'Bash', input: {}, type: 'tool_use' }]) + failed('a9', 'Exit code 3'));
    const scanned = await scanTranscripts(claudeDir, records, state);
    expect(given).toEqual(before);
    expect(records.get('b|req_b')?.errors).toEqual({ Read: { missing: 1 } });
    expect(records.get('a|req_a')?.errors).toEqual({ Bash: { failed: 2 } });
    expect([...scanned.changedMonths]).toEqual(['2026-10']);
  });

  it('gives the same errors read from the start, in two parts and read again over a record of an older format', async () => {
    const text = called('a', 'Bash') + failed('a', 'Exit code 1') + called('b', 'Read') + failed('b', 'File does not exist.') + called('c', 'Edit') + answered('c', 'ok');
    const lines = text.split('\n').filter(Boolean).map(entry => `${entry}\n`);
    await writeFile(file, text);
    const whole = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, whole, {});

    for (const cut of [1, 2, 3, 4, 5]) {
      await writeFile(file, lines.slice(0, cut).join(''));
      const parts = new Map<string, UsageRecord>();
      const state: ScanState = {};
      await scanTranscripts(claudeDir, parts, state);
      await appendFile(file, lines.slice(cut).join(''));
      await scanTranscripts(claudeDir, parts, state);
      expect(parts, `cut after line ${cut}`).toEqual(whole);
    }

    // A record read before the quality fields, or one that already holds them, gains or keeps the same counts.
    const old = new Map([...whole].map(([key, record]) => [key, { ...record }]));
    delete old.get('a|req_a')!.errors;
    old.get('b|req_b')!.errors = { Read: { missing: 1 } };
    await scanTranscripts(claudeDir, old, {});
    expect(old).toEqual(whole);
    await scanTranscripts(claudeDir, old, {});
    expect(old).toEqual(whole);
  });

  it('keeps no text of an error in the records or the scan state', async () => {
    await writeFile(file, called('a', 'Bash') + failed('a', 'Exit code 1\nsecret-marker in the output', { toolUseResult: 'Error: secret-marker' }) + called('b', 'Read') + failed('b', [{ text: 'secret-marker does not exist', type: 'text' }]));
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    await scanTranscripts(claudeDir, records, state);
    expect(JSON.stringify([...records.values()]) + JSON.stringify(state)).not.toContain('secret-marker');
    expect(records.get('b|req_b')?.errors).toEqual({ Read: { missing: 1 } });
  });

  const patched = (id: string, toolUseResult: unknown, extra: Record<string, unknown> = {}) => `${JSON.stringify({ message: { content: [{ content: 'ok', tool_use_id: `toolu_${id}`, type: 'tool_result' }], role: 'user' }, toolUseResult, type: 'user', ...extra })}\n`;
  const patch = (...lines: string[]) => ({ structuredPatch: [{ lines }] });

  it('counts the lines of an Edit and of a Write that updates a file from their patches, and the lines of a file a Write creates', async () => {
    await writeFile(file, [
      called('edit', 'Edit'),
      patched('edit', { filePath: 'a.ts', ...patch(' keep', '-old one', '-old two', '+new one', '+new two', '+new three', '\\ No newline at end of file') }),
      called('update', 'Write'),
      patched('update', { type: 'update', ...patch('-gone', '+here') }),
      called('create', 'Write'),
      patched('create', { content: 'one\ntwo\nthree\n', structuredPatch: [], type: 'create' }),
      called('bare', 'Write'),
      patched('bare', { content: 'one\ntwo', type: 'create' }),
    ].join(''));
    const records = new Map<string, UsageRecord>();
    const scanned = await scanTranscripts(claudeDir, records, {});
    const lines = (id: string) => [records.get(`${id}|req_${id}`)?.linesAdded, records.get(`${id}|req_${id}`)?.linesRemoved];
    expect(lines('edit')).toEqual([3, 2]);
    expect(lines('update')).toEqual([1, 1]);
    // A create holds no patch: its content is counted, the line the content ends with included only once.
    expect(lines('create')).toEqual([3, undefined]);
    expect(lines('bare')).toEqual([2, undefined]);
    expect([...scanned.changedMonths]).toEqual(['2026-10']);
  });

  it('adds no lines for any other tool, a failed call, a line with several results or a result without a patch', async () => {
    const both = assistant('multi', [{ id: 'toolu_m1', name: 'Edit', input: {}, type: 'tool_use' }, { id: 'toolu_m2', name: 'Edit', input: {}, type: 'tool_use' }]);
    const twoResults = `${JSON.stringify({ message: { content: [{ content: 'ok', tool_use_id: 'toolu_m1', type: 'tool_result' }, { content: 'ok', tool_use_id: 'toolu_m2', type: 'tool_result' }], role: 'user' }, toolUseResult: patch('+x'), type: 'user' })}\n`;
    await writeFile(file, [
      called('read', 'Read'),
      patched('read', { type: 'text', ...patch('+x') }),
      called('bash', 'Bash'),
      patched('bash', { stdout: 'text' }),
      called('failed', 'Edit'),
      failed('failed', 'String to replace not found', { toolUseResult: 'Error: String to replace not found' }),
      called('plain', 'Edit'),
      patched('plain', undefined),
      called('empty', 'Edit'),
      patched('empty', { structuredPatch: [] }),
      both,
      twoResults,
    ].join(''));
    const records = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, records, {});
    for (const record of records.values()) {
      expect(record.linesAdded).toBeUndefined();
      expect(record.linesRemoved).toBeUndefined();
    }
    expect(records.get('read|req_read')?.context).toBeDefined();
  });

  it('gives the same lines read from the start, in two parts and read again over a record of an older format', async () => {
    const text = called('a', 'Edit') + patched('a', patch('-x', '+y', '+z')) + called('b', 'Write') + patched('b', { content: 'one\ntwo\n', type: 'create' }) + called('c', 'Bash') + answered('c', 'ok');
    const lines = text.split('\n').filter(Boolean).map(entry => `${entry}\n`);
    await writeFile(file, text);
    const whole = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, whole, {});
    expect(whole.get('a|req_a')).toMatchObject({ linesAdded: 2, linesRemoved: 1 });
    expect(whole.get('b|req_b')).toMatchObject({ linesAdded: 2 });

    for (const cut of [1, 2, 3, 4, 5]) {
      await writeFile(file, lines.slice(0, cut).join(''));
      const parts = new Map<string, UsageRecord>();
      const state: ScanState = {};
      await scanTranscripts(claudeDir, parts, state);
      await appendFile(file, lines.slice(cut).join(''));
      await scanTranscripts(claudeDir, parts, state);
      expect(parts, `cut after line ${cut}`).toEqual(whole);
    }

    // A record read before the lines were kept gains them; one that holds them keeps the same count.
    const old = new Map([...whole].map(([key, record]) => [key, { ...record }]));
    delete old.get('a|req_a')!.linesAdded;
    delete old.get('a|req_a')!.linesRemoved;
    old.get('b|req_b')!.linesAdded = 2;
    await scanTranscripts(claudeDir, old, {});
    expect(old).toEqual(whole);
    await scanTranscripts(claudeDir, old, {});
    expect(old).toEqual(whole);
  });

  it('keeps a result read in a later scan and not the record it was given', async () => {
    await writeFile(file, called('a', 'Edit'));
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    await scanTranscripts(claudeDir, records, state);
    const given = [...records.values()].map(deepFreeze);
    const before = structuredClone(given);

    await appendFile(file, patched('a', patch('+x', '-y')));
    const scanned = await scanTranscripts(claudeDir, records, state);
    expect(given).toEqual(before);
    expect(records.get('a|req_a')).toMatchObject({ linesAdded: 1, linesRemoved: 1 });
    expect([...scanned.changedMonths]).toEqual(['2026-10']);
  });

  it('keeps no text of a patch or a file in the records or the scan state', async () => {
    await writeFile(file, called('a', 'Edit') + patched('a', { oldString: 'secret-marker', ...patch(' secret-marker', '-secret-marker old', '+secret-marker new') }) + called('b', 'Write') + patched('b', { content: 'secret-marker\nmore', filePath: 'secret-marker.ts', type: 'create' }));
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    await scanTranscripts(claudeDir, records, state);
    expect(JSON.stringify([...records.values()]) + JSON.stringify(state)).not.toContain('secret-marker');
    expect(records.get('a|req_a')).toMatchObject({ linesAdded: 1, linesRemoved: 1 });
    expect(records.get('b|req_b')?.linesAdded).toBe(2);
  });

  const shell = (name: string, command: unknown) => ({ id: `tool_${name}_${String(command).length}`, name, input: { command }, type: 'tool_use' });

  it('counts the kind of each shell command of a message streamed as one line per block, and none for any other call', async () => {
    await writeFile(file, [
      assistant('a', [{ type: 'thinking' }]),
      assistant('a', [shell('Bash', 'git status')]),
      assistant('a', [shell('PowerShell', 'Get-Content a.txt | Select-Object -First 3')]),
      assistant('a', [shell('Bash', 'git log -1'), tool('Read', { command: 'git status' })]),
      assistant('b', [tool('Read')]),
      assistant('c', [shell('Bash', undefined), shell('Bash', 42)]),
      assistant('d', [shell('Bash', 'cd x && npm test')]),
    ].join(''));
    const records = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, records, {});
    expect(records.get('a|req_a')?.commands).toEqual({ git: 2, read: 1 });
    expect(records.get('b|req_b')?.commands).toBeUndefined();
    expect(records.get('c|req_c')?.commands).toBeUndefined();
    expect(records.get('d|req_d')?.commands).toEqual({ test: 1 });
  });

  it('gives the same command kinds read from the start, in two parts and read again over a record of an older format', async () => {
    const text = assistant('a', [shell('Bash', 'git status')]) + assistant('a', [shell('Bash', 'ls -la')]) + assistant('b', [shell('PowerShell', 'npm run build')]) + assistant('c', [tool('Read')]);
    const lines = text.split('\n').filter(Boolean).map(entry => `${entry}\n`);
    await writeFile(file, text);
    const whole = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, whole, {});
    expect(whole.get('a|req_a')?.commands).toEqual({ git: 1, read: 1 });
    expect(whole.get('b|req_b')?.commands).toEqual({ build: 1 });

    for (const cut of [1, 2, 3, 4]) {
      await writeFile(file, lines.slice(0, cut).join(''));
      const parts = new Map<string, UsageRecord>();
      const state: ScanState = {};
      await scanTranscripts(claudeDir, parts, state);
      await appendFile(file, lines.slice(cut).join(''));
      await scanTranscripts(claudeDir, parts, state);
      expect(parts, `cut after line ${cut}`).toEqual(whole);
    }

    // A record read before the kinds were kept gains them; one that holds them keeps the same counts.
    const old = new Map([...whole].map(([key, record]) => [key, { ...record }]));
    delete old.get('a|req_a')!.commands;
    await scanTranscripts(claudeDir, old, {});
    expect(old).toEqual(whole);
    await scanTranscripts(claudeDir, old, {});
    expect(old).toEqual(whole);
  });

  it('keeps no text of a command in the records or the scan state', async () => {
    await writeFile(file, assistant('a', [shell('Bash', 'curl https://secret-marker.example/x?token=secret-marker')]) + assistant('b', [shell('PowerShell', 'Set-Content secret-marker.txt "secret-marker"')]));
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    await scanTranscripts(claudeDir, records, state);
    expect(JSON.stringify([...records.values()]) + JSON.stringify(state)).not.toContain('secret-marker');
    expect(records.get('a|req_a')?.commands).toEqual({ web: 1 });
    expect(records.get('b|req_b')?.commands).toEqual({ edit: 1 });
  });

  it('attributes the messages after a slash command or a Skill call to it, until the next prompt', async () => {
    await writeFile(file, [
      assistant('before', []),
      command('/commit'),
      assistant('commit1', [tool('Bash')]),
      result,
      assistant('commit2', []),
      user('Now something else'),
      assistant('plain', [tool('Skill', { skill: 'superpowers:brainstorming' })]),
      result,
      assistant('brain', []),
    ].join(''));
    const records = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, records, {});
    const skillOf = (id: string) => records.get(`${id}|req_${id}`)?.skill;
    expect(skillOf('before')).toBeUndefined();
    expect(skillOf('commit1')).toBe('/commit');
    expect(skillOf('commit2')).toBe('/commit');
    expect(skillOf('plain')).toBeUndefined();
    expect(skillOf('brain')).toBe('superpowers:brainstorming');
  });

  it('carries the active skill over to the next scan of the same transcript', async () => {
    await writeFile(file, command('/commit') + assistant('a', []));
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    await scanTranscripts(claudeDir, records, state);

    await appendFile(file, assistant('b', []));
    await scanTranscripts(claudeDir, records, state);
    expect(records.get('b|req_b')?.skill).toBe('/commit');

    await appendFile(file, user('A new prompt') + assistant('c', []));
    await scanTranscripts(claudeDir, records, state);
    expect(records.get('c|req_c')?.skill).toBeUndefined();
    expect(Object.values(state)[0]!.skill).toBeUndefined();
  });
});

describe('scanTranscripts turns', () => {
  let claudeDir: string;
  let file: string;
  let subagent: string;

  const assistant = (id: string, extra: Record<string, unknown> = {}) => `${JSON.stringify({
    message: { id, content: [], model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 10 } },
    requestId: `req_${id}`,
    timestamp: '2026-10-02T08:00:00Z',
    type: 'assistant',
    ...extra,
  })}\n`;
  const sub = (id: string) => assistant(id, { isSidechain: true });
  const user = (promptId: string | undefined, content: unknown, extra: Record<string, unknown> = {}) => `${JSON.stringify({ message: { content, role: 'user' }, promptId, type: 'user', ...extra })}\n`;
  const typed = (promptId: string) => user(promptId, [{ text: 'secret prompt text', type: 'text' }], { origin: { kind: 'human' } });
  const result = (promptId: string | undefined) => user(promptId, [{ content: 'ok', tool_use_id: 'tool_x', type: 'tool_result' }]);

  beforeEach(async () => {
    claudeDir = await mkdtemp(join(tmpdir(), 'cca-turns-'));
    await mkdir(join(claudeDir, 'projects', 'proj', 'session', 'subagents'), { recursive: true });
    file = join(claudeDir, 'projects', 'proj', 'session.jsonl');
    subagent = join(claudeDir, 'projects', 'proj', 'session', 'subagents', 'agent-1.jsonl');
  });
  afterEach(async () => {
    await rm(claudeDir, { force: true, recursive: true });
  });

  /** A conversation: a typed prompt, a slash command, a task notification and a peer message, a compaction mid-turn, then a subagent run. */
  const conversation = [
    assistant('before'),
    typed('p1'),
    assistant('a1'),
    result('p1'),
    assistant('a2'),
    user('p2', '<command-name>/commit</command-name>\n<command-args></command-args>'),
    assistant('a3'),
    user('p3', '<task-notification>\n<task-id>b1</task-id>\n</task-notification>', { origin: { kind: 'task-notification' } }),
    assistant('a4'),
    user('p4', 'from a peer', { isMeta: true, origin: { kind: 'peer' } }),
    assistant('a5'),
    typed('p5'),
    assistant('a6'),
    user('p6', 'This session is being continued…', { isCompactSummary: true }),
    user('p6', '<system-reminder>', { isMeta: true }),
    assistant('a7'),
    result('p6'),
    assistant('a8'),
    assistant('a9'),
  ].join('');
  const turnOf = (records: Map<string, UsageRecord>, id: string) => {
    const { auto, promptId } = records.get(`${id}|req_${id}`)!;
    return { auto, promptId };
  };

  it('stamps a format that has the quality fields', () => {
    expect(SCAN_FORMAT).toBeGreaterThanOrEqual(QUALITY_FORMAT);
  });

  it('stamps each call with the scan format and the turn it belongs to', async () => {
    await writeFile(file, conversation);
    const records = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, records, {});

    expect([...records.values()].every(record => record.format === SCAN_FORMAT)).toBe(true);
    // A line before any turn has none; a typed prompt and a slash command start a turn.
    expect(turnOf(records, 'before')).toEqual({ auto: undefined, promptId: undefined });
    expect(turnOf(records, 'a1').promptId).toBe('p1');
    expect(turnOf(records, 'a2').promptId).toBe('p1');
    expect(turnOf(records, 'a3')).toEqual({ auto: undefined, promptId: 'p2' });
    // A task notification and a peer message start a turn Claude Code started.
    expect(turnOf(records, 'a4')).toEqual({ auto: true, promptId: 'p3' });
    expect(turnOf(records, 'a5')).toEqual({ auto: true, promptId: 'p4' });
    expect(turnOf(records, 'a6')).toEqual({ auto: undefined, promptId: 'p5' });
    // The compaction's lines carry an id of their own, but the turn goes on.
    expect(turnOf(records, 'a7')).toEqual({ auto: undefined, promptId: 'p5' });
    expect(turnOf(records, 'a9')).toEqual({ auto: undefined, promptId: 'p5' });
  });

  it('keeps the turn when a line carries no promptId', async () => {
    await writeFile(file, typed('p1') + assistant('a1') + user(undefined, 'a prompt without an id') + assistant('a2'));
    const records = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, records, {});
    expect(turnOf(records, 'a2').promptId).toBe('p1');
  });

  it('puts a subagent\'s calls in the main thread\'s turn, mapped through the main transcript, and never marks them auto', async () => {
    await writeFile(file, typed('p1') + assistant('a1') + user('p3', '<task-notification></task-notification>', { origin: { kind: 'task-notification' } }) + assistant('a2')
    + user('p9', 'compaction', { isCompactSummary: true }) + assistant('a3'));
    await writeFile(subagent, user('p3', 'Explore', { isSidechain: true }) + sub('s1') + user('p3', [{ content: 'x', tool_use_id: 't', type: 'tool_result' }], { isSidechain: true }) + sub('s2')
    + user('p9', 'after the compaction', { isSidechain: true }) + sub('s3') + user('p0', 'unknown id', { isSidechain: true }) + sub('s4'));
    const records = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, records, {});

    expect(turnOf(records, 's1')).toEqual({ auto: undefined, promptId: 'p3' });
    expect(turnOf(records, 's2')).toEqual({ auto: undefined, promptId: 'p3' });
    // p9 is the compaction's id, an alias of the turn p3; an id the main thread never wrote stays raw.
    expect(turnOf(records, 's3').promptId).toBe('p3');
    expect(turnOf(records, 's4').promptId).toBe('p0');
    expect(turnOf(records, 'a3')).toEqual({ auto: true, promptId: 'p3' });
  });

  it('keeps no text of the transcript in the records or the scan state', async () => {
    await writeFile(file, conversation);
    const records = new Map<string, UsageRecord>();
    const state: ScanState = {};
    await scanTranscripts(claudeDir, records, state);
    expect(JSON.stringify([...records.values()]) + JSON.stringify(state)).not.toMatch(/secret prompt text|system-reminder|from a peer/);
  });

  it('gives the same fields read from the start and read in two parts, one line at a time', async () => {
    const lines = conversation.split('\n').filter(Boolean).map(text => `${text}\n`);
    await writeFile(file, conversation);
    const whole = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, whole, {});

    for (const cut of [1, 2, 5, 8, 11, 14, 15, 17]) {
      await writeFile(file, lines.slice(0, cut).join(''));
      const parts = new Map<string, UsageRecord>();
      const state: ScanState = {};
      await scanTranscripts(claudeDir, parts, state);
      await appendFile(file, lines.slice(cut).join(''));
      await scanTranscripts(claudeDir, parts, state);
      expect(parts, `cut after line ${cut}`).toEqual(whole);
    }
  });

  it('stores the turn per transcript, aliases only for ids of a turn it does not open', async () => {
    await writeFile(file, typed('p1') + assistant('a1') + user('p6', 'compaction', { isCompactSummary: true }) + typed('p6x') + assistant('a2'));
    const state: ScanState = {};
    await scanTranscripts(claudeDir, new Map(), state);
    expect(state['proj/session.jsonl']).toMatchObject({ aliases: { p6: 'p1' }, prompt: { id: 'p6x' } });
    expect(state['proj/session.jsonl']!.prompt).not.toHaveProperty('auto');

    // A start line met after a line that carried its id gives the id back.
    await writeFile(file, typed('p1') + user('p2', '<system-reminder>', { isMeta: true }) + typed('p2') + assistant('a1'));
    const next: ScanState = {};
    await scanTranscripts(claudeDir, new Map(), next);
    expect(next['proj/session.jsonl']).toMatchObject({ prompt: { id: 'p2' } });
    expect(next['proj/session.jsonl']).not.toHaveProperty('aliases');
  });

  describe('interruptions', () => {
    const stop = (promptId: string | undefined, extra: Record<string, unknown> = {}) => user(promptId, [{ text: '[Request interrupted by user]', type: 'text' }], extra);
    const interruptedOf = (records: Map<string, UsageRecord>) => [...records.values()].filter(record => record.interrupted).map(record => record.key.split('|')[0]);
    const text = typed('p1') + assistant('a1') + assistant('a2') + stop('p1') + typed('p2') + assistant('a3') + stop('p2x') + typed('p3') + stop('p3') + assistant('a4');
    const lines = text.split('\n').filter(Boolean).map(entry => `${entry}\n`);

    it('marks the last main-thread call of the turn, a line without promptId or with an unknown id included', async () => {
      await writeFile(file, typed('p1') + assistant('a1') + sub('s1') + assistant('a2') + sub('s2') + stop(undefined) + typed('p2') + assistant('a3') + stop('p2x'));
      const records = new Map<string, UsageRecord>();
      const result = await scanTranscripts(claudeDir, records, {});
      expect(interruptedOf(records).sort()).toEqual(['a2', 'a3']);
      expect(records.get('a2|req_a2')?.interrupted).toBe(true);
      expect([...result.changedMonths]).toEqual(['2026-10']);
    });

    it('marks nothing when the turn has no call yet, and never from a subagent\'s transcript', async () => {
      await writeFile(file, typed('p1') + assistant('a1') + typed('p2') + stop('p2') + typed('p3') + stop('p3'));
      // A call without isSidechain in the subagent's file would be marked, were it not for the transcript guard.
      await writeFile(subagent, user('p1', 'Explore', { isSidechain: true }) + sub('s1') + assistant('s2') + stop('p1', { isSidechain: true }) + stop('p1'));
      const records = new Map<string, UsageRecord>();
      await scanTranscripts(claudeDir, records, {});
      expect(interruptedOf(records)).toEqual([]);
    });

    it('gives the same result read from the start and in two parts, whatever the cut', async () => {
      await writeFile(file, text);
      const whole = new Map<string, UsageRecord>();
      await scanTranscripts(claudeDir, whole, {});
      expect(interruptedOf(whole)).toEqual(['a2', 'a3']);

      for (let cut = 1; cut < lines.length; cut++) {
        await writeFile(file, lines.slice(0, cut).join(''));
        const parts = new Map<string, UsageRecord>();
        const state: ScanState = {};
        await scanTranscripts(claudeDir, parts, state);
        await appendFile(file, lines.slice(cut).join(''));
        await scanTranscripts(claudeDir, parts, state);
        expect(parts, `cut after line ${cut}`).toEqual(whole);
      }
    });

    it('marks a call an earlier run stored when the interruption is read in a later run, once', async () => {
      await writeFile(file, typed('p1') + assistant('a1'));
      const records = new Map<string, UsageRecord>();
      const state: ScanState = {};
      await scanTranscripts(claudeDir, records, state);
      expect(state['proj/session.jsonl']?.last).toBe('a1|req_a1');
      await appendFile(file, stop('p1'));
      const result = await scanTranscripts(claudeDir, records, state);
      expect(interruptedOf(records)).toEqual(['a1']);
      expect([...result.changedMonths]).toEqual(['2026-10']);
    });

    it('does not change a record the server\'s cache holds', async () => {
      await writeFile(file, typed('p1') + assistant('a1'));
      const records = new Map<string, UsageRecord>();
      const state: ScanState = {};
      await scanTranscripts(claudeDir, records, state);
      const cached = deepFreeze(records.get('a1|req_a1')!);
      await appendFile(file, stop('p1'));
      await scanTranscripts(claudeDir, records, state);
      expect(cached.interrupted).toBeUndefined();
      expect(records.get('a1|req_a1')?.interrupted).toBe(true);
    });

    it('keeps the mark when a later copy of the message raises its output, and marks a format-10 record read again once', async () => {
      await writeFile(file, typed('p1') + assistant('a1') + stop('p1'));
      const records = new Map<string, UsageRecord>();
      await scanTranscripts(claudeDir, records, {});
      const stored = { ...records.get('a1|req_a1')! };
      delete stored.format;
      delete stored.promptId;
      delete stored.interrupted;

      const old = new Map([['a1|req_a1', stored]]);
      const result = await scanTranscripts(claudeDir, old, {});
      expect(old.get('a1|req_a1')).toEqual(records.get('a1|req_a1'));
      expect([...result.changedMonths]).toEqual(['2026-10']);

      await writeFile(file, typed('p1') + assistant('a1') + stop('p1') + assistant('a1', { message: { id: 'a1', content: [], model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 20 } } }));
      await scanTranscripts(claudeDir, records, {});
      expect(records.get('a1|req_a1')).toMatchObject({ interrupted: true, output: 20 });
    });

    it('keeps no text of the interruption in the records or the scan state', async () => {
      await writeFile(file, typed('p1') + assistant('a1') + user('p1', [{ text: '[Request interrupted by user] secret reason', type: 'text' }]));
      const records = new Map<string, UsageRecord>();
      const state: ScanState = {};
      await scanTranscripts(claudeDir, records, state);
      expect(interruptedOf(records)).toEqual(['a1']);
      expect(JSON.stringify([...records.values()]) + JSON.stringify(state)).not.toMatch(/secret reason|Request interrupted/);
    });
  });

  it('gives a record read before the formats its turn and format without counting its tools twice', async () => {
    await writeFile(file, typed('p1') + assistant('a1', { message: { id: 'a1', content: [{ id: 't1', name: 'Read', input: {}, type: 'tool_use' }], model: 'claude-opus-5-5', usage: { input_tokens: 1, output_tokens: 10 } } }));
    const records = new Map<string, UsageRecord>();
    await scanTranscripts(claudeDir, records, {});
    const stored = { ...records.get('a1|req_a1')! };
    delete stored.format;
    delete stored.promptId;

    const old = new Map([['a1|req_a1', stored]]);
    const result = await scanTranscripts(claudeDir, old, {});
    expect(old.get('a1|req_a1')).toEqual(records.get('a1|req_a1'));
    expect(old.get('a1|req_a1')?.tools).toEqual({ Read: 1 });
    // The record the scan changed is written back to its month file.
    expect([...result.changedMonths]).toEqual(['2026-10']);
  });
});

describe('scanTranscripts session titles', () => {
  let claudeDir: string;
  let file: string;

  const title = (aiTitle: string) => `${JSON.stringify({ aiTitle, sessionId: 's1', type: 'ai-title' })}\n`;
  const custom = (customTitle: string) => `${JSON.stringify({ customTitle, sessionId: 's1', type: 'custom-title' })}\n`;
  const prompt = (content: string) => `${JSON.stringify({ message: { content, role: 'user' }, sessionId: 's1', type: 'user' })}\n`;

  beforeEach(async () => {
    claudeDir = await mkdtemp(join(tmpdir(), 'cca-titles-'));
    await mkdir(join(claudeDir, 'projects', 'proj'), { recursive: true });
    file = join(claudeDir, 'projects', 'proj', 'session.jsonl');
  });
  afterEach(async () => {
    await rm(claudeDir, { force: true, recursive: true });
  });

  it('keeps the latest title, written before or after the messages', async () => {
    const sessions: Record<string, SessionInfo> = {};
    const state: ScanState = {};
    await writeFile(file, title('First') + line('a') + title('Second'));
    expect((await scanTranscripts(claudeDir, new Map(), state, sessions)).sessionsChanged).toBe(true);
    expect(sessions).toEqual({ s1: { source: 'ai', title: 'Second' } });
    expect(malformedLineCount(state)).toBe(0);

    await appendFile(file, line('b') + title('Third'));
    await scanTranscripts(claudeDir, new Map(), state, sessions);
    expect(sessions).toEqual({ s1: { source: 'ai', title: 'Third' } });
  });

  it('titles a conversation without any title line by its first prompt', async () => {
    const sessions: Record<string, SessionInfo> = {};
    const state: ScanState = {};
    await writeFile(file, prompt('<command-name>/clear</command-name>') + prompt('Fix the parser\nIt drops lines.') + line('a') + prompt('Now the tests'));
    expect((await scanTranscripts(claudeDir, new Map(), state, sessions)).sessionsChanged).toBe(true);
    expect(sessions).toEqual({ s1: { source: 'prompt', title: 'Fix the parser' } });

    // Only the first prompt counts, in a later scan too.
    await appendFile(file, prompt('And the docs'));
    expect((await scanTranscripts(claudeDir, new Map(), state, sessions)).sessionsChanged).toBe(false);
    expect(sessions).toEqual({ s1: { source: 'prompt', title: 'Fix the parser' } });
  });

  it('keeps a custom title over a later AI title, across scans', async () => {
    const sessions: Record<string, SessionInfo> = {};
    const state: ScanState = {};
    await writeFile(file, prompt('Fix the parser') + title('Parser fix') + custom('Payroll export') + line('a'));
    await scanTranscripts(claudeDir, new Map(), state, sessions);
    expect(sessions).toEqual({ s1: { source: 'custom', title: 'Payroll export' } });

    await appendFile(file, title('Later AI title') + line('b'));
    expect((await scanTranscripts(claudeDir, new Map(), state, sessions)).sessionsChanged).toBe(false);
    expect(sessions).toEqual({ s1: { source: 'custom', title: 'Payroll export' } });

    // The latest custom title wins.
    await appendFile(file, custom('Renamed'));
    await scanTranscripts(claudeDir, new Map(), state, sessions);
    expect(sessions).toEqual({ s1: { source: 'custom', title: 'Renamed' } });
  });

  it('puts an AI title over the prompt, before or after it', async () => {
    const sessions: Record<string, SessionInfo> = {};
    const state: ScanState = {};
    await writeFile(file, prompt('Fix the parser') + line('a'));
    await scanTranscripts(claudeDir, new Map(), state, sessions);
    expect(sessions).toEqual({ s1: { source: 'prompt', title: 'Fix the parser' } });

    await appendFile(file, title('Parser fix') + line('b'));
    expect((await scanTranscripts(claudeDir, new Map(), state, sessions)).sessionsChanged).toBe(true);
    expect(sessions).toEqual({ s1: { source: 'ai', title: 'Parser fix' } });

    await writeFile(file, title('Parser fix') + prompt('Fix the parser'));
    const fresh: Record<string, SessionInfo> = {};
    await scanTranscripts(claudeDir, new Map(), {}, fresh);
    expect(fresh).toEqual({ s1: { source: 'ai', title: 'Parser fix' } });
  });

  it('reads a title stored without its source as an AI title', async () => {
    const sessions: Record<string, SessionInfo> = { s1: { title: 'Stored AI title' } };
    await writeFile(file, prompt('Fix the parser'));
    expect((await scanTranscripts(claudeDir, new Map(), {}, sessions)).sessionsChanged).toBe(false);
    await writeFile(file, custom('Payroll export'));
    await scanTranscripts(claudeDir, new Map(), {}, sessions);
    expect(sessions).toEqual({ s1: { source: 'custom', title: 'Payroll export' } });
  });

  it('reports no change without a new title', async () => {
    await writeFile(file, title('Same') + line('a'));
    expect((await scanTranscripts(claudeDir, new Map(), {}, { s1: { title: 'Same' } })).sessionsChanged).toBe(false);
    await writeFile(file, line('a'));
    expect((await scanTranscripts(claudeDir, new Map(), {}, {})).sessionsChanged).toBe(false);
  });

  it('collects rate-limit hits without counting them as malformed lines', async () => {
    const hit = `${JSON.stringify({
      error: 'rate_limit',
      isApiErrorMessage: true,
      message: { content: [{ text: 'You have hit your session limit', type: 'text' }], model: '<synthetic>' },
      quotaLimits: { rateLimitType: 'five_hour', resetsAt: 1790999400 },
      sessionId: 's1',
      timestamp: '2026-10-03T01:51:56.989Z',
      type: 'assistant',
      uuid: 'hit-1',
    })}
`;
    const events = new Map<string, ApiEvent>();
    const state: ScanState = {};
    await writeFile(file, line('a') + hit);
    const result = await scanTranscripts(claudeDir, new Map(), state, {}, events);
    expect(result.eventsChanged).toBe(true);
    expect([...events.values()]).toEqual([expect.objectContaining({ key: 'hit-1', kind: 'limit', limitType: 'five_hour' })]);
    expect(malformedLineCount(state)).toBe(0);

    // The same entry read again changes nothing.
    expect((await scanTranscripts(claudeDir, new Map(), {}, {}, events)).eventsChanged).toBe(false);
  });
});

describe('scanTranscripts between full scans', () => {
  const DAY = 86_400_000;
  let claudeDir: string;
  let projects: string;
  let records: Map<string, UsageRecord>;
  let state: ScanState;
  let sessions: Record<string, SessionInfo>;
  let events: Map<string, ApiEvent>;

  const path = (...parts: string[]) => join(projects, ...parts);
  async function write(file: string, content: string, ageMs = 0) {
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, content);
    const when = new Date(Date.now() - ageMs);
    await utimes(file, when, when);
  }

  beforeEach(async () => {
    claudeDir = await mkdtemp(join(tmpdir(), 'cca-partial-'));
    projects = join(claudeDir, 'projects');
    records = new Map();
    state = {};
    sessions = {};
    events = new Map();
    gone.path = undefined;
    vi.mocked(readdir).mockClear();
    vi.mocked(stat).mockClear();
  });
  afterEach(async () => {
    await rm(claudeDir, { force: true, recursive: true });
  });

  async function seedOldAndNew() {
    await write(path('proj', 'old.jsonl'), line('old'), 10 * DAY);
    await write(path('proj', 'old', 'subagents', 'agent.jsonl'), line('old-agent'), 10 * DAY);
    await write(path('proj', 'new.jsonl'), line('new'));
    await write(path('proj', 'new', 'subagents', 'agent.jsonl'), line('new-agent'));
    await scanTranscripts(claudeDir, records, state, sessions, events);
  }

  it('lists the folders and stats the files of recent transcripts only', async () => {
    await seedOldAndNew();
    vi.mocked(readdir).mockClear();
    vi.mocked(stat).mockClear();

    const result = await scanTranscripts(claudeDir, records, state, sessions, events, { full: false });
    expect(result.filesRead).toBe(0);
    expect(vi.mocked(readdir).mock.calls.map(([dir]) => relative(projects, String(dir))).sort()).toEqual([
      '',
      'proj',
      join('proj', 'new'),
      join('proj', 'new', 'subagents'),
    ]);
    expect(vi.mocked(stat).mock.calls.map(([file]) => relative(projects, String(file))).sort()).toEqual([
      join('proj', 'new.jsonl'),
      join('proj', 'new', 'subagents', 'agent.jsonl'),
    ]);
  });

  it('lists the session folder of a main transcript with no state entry, and still leaves its old files alone', async () => {
    await seedOldAndNew();
    delete state['proj/old.jsonl'];
    vi.mocked(readdir).mockClear();
    vi.mocked(stat).mockClear();

    const result = await scanTranscripts(claudeDir, records, state, sessions, events, { full: false });
    expect(result.filesRead).toBe(1);
    expect(vi.mocked(readdir).mock.calls.some(([dir]) => String(dir) === path('proj', 'old', 'subagents'))).toBe(true);
    expect(vi.mocked(stat).mock.calls.some(([file]) => String(file) === path('proj', 'old', 'subagents', 'agent.jsonl'))).toBe(false);
  });

  it('imports the same as a full scan when everything that changed is recent', async () => {
    await seedOldAndNew();
    await appendFile(path('proj', 'new.jsonl'), line('grown'));
    // The same message copied in two files, one of them in a new session folder with a subagent.
    await write(path('proj', 'fresh.jsonl'), line('copy') + line('fresh'));
    await write(path('proj', 'fresh', 'subagents', 'agent.jsonl'), line('copy') + line('fresh-agent'));
    await write(path('proj2', 'other.jsonl'), line('other'));

    const clone = () => ({ events: structuredClone(events), records: structuredClone(records), sessions: structuredClone(sessions), state: structuredClone(state) });
    const full = clone();
    const partial = clone();
    const now = Date.now();
    const fullResult = await scanTranscripts(claudeDir, full.records, full.state, full.sessions, full.events, { full: true, now });
    const partialResult = await scanTranscripts(claudeDir, partial.records, partial.state, partial.sessions, partial.events, { full: false, now });

    expect(partial.records).toEqual(full.records);
    expect([...partial.records.keys()]).toEqual([...full.records.keys()]);
    expect(partial.state).toEqual(full.state);
    expect(partial.sessions).toEqual(full.sessions);
    expect(partial.events).toEqual(full.events);
    expect(partialResult).toEqual(fullResult);
    expect(partialResult.filesRead).toBe(4);
  });

  it('imports a transcript that is not recent at the next full scan', async () => {
    await seedOldAndNew();
    await appendFile(path('proj', 'old.jsonl'), line('woken'));

    const partial = await scanTranscripts(claudeDir, records, state, sessions, events, { full: false });
    expect(partial.filesRead).toBe(0);
    expect(records.has('woken|req_woken')).toBe(false);

    const full = await scanTranscripts(claudeDir, records, state, sessions, events, { full: true });
    expect(full.filesRead).toBe(1);
    expect(records.has('woken|req_woken')).toBe(true);
  });

  it('skips a transcript gone from the disk without failing', async () => {
    await seedOldAndNew();
    // A state entry whose file is gone: nothing lists it, so the run never meets it.
    state['proj/deleted.jsonl'] = { malformed: 0, mtimeMs: Date.now(), offset: 10 };
    await appendFile(path('proj', 'new.jsonl'), line('grown'));
    await write(path('proj', 'vanishing.jsonl'), line('vanishing'));
    gone.path = path('proj', 'vanishing.jsonl');

    for (const full of [false, true]) {
      const result = await scanTranscripts(claudeDir, records, state, sessions, events, { full });
      expect(result.filesRead).toBe(full ? 0 : 1);
    }
    expect(records.has('grown|req_grown')).toBe(true);
    expect(records.has('vanishing|req_vanishing')).toBe(false);
  });
});
