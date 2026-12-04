// @vitest-environment node
import { appendFile, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ApiEvent, SessionInfo, UsageRecord } from '../core/types.ts';
import type { ScanState } from './store.ts';

import { listTranscripts, malformedLineCount, scanTranscripts } from './scan.ts';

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

describe('scanTranscripts session titles', () => {
  let claudeDir: string;
  let file: string;

  const title = (aiTitle: string) => `${JSON.stringify({ aiTitle, sessionId: 's1', type: 'ai-title' })}\n`;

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
    expect(sessions).toEqual({ s1: { title: 'Second' } });
    expect(malformedLineCount(state)).toBe(0);

    await appendFile(file, line('b') + title('Third'));
    await scanTranscripts(claudeDir, new Map(), state, sessions);
    expect(sessions).toEqual({ s1: { title: 'Third' } });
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
