import { describe, expect, it } from 'vitest';

import type { UsageRecord } from './types.ts';

import { mergeRecord, parsePromptLine, parsePromptTitle, parseSkillSignal, parseTitleLine, parseToolCalls, parseToolResults, parseTranscriptLine } from './transcript.ts';

function entry(overrides: { blocks?: unknown[]; model?: string; output?: number; requestId?: string; speed?: string; cacheCreation?: unknown } = {}) {
  return JSON.stringify({
    requestId: 'requestId' in overrides ? overrides.requestId : 'req_1',
    timestamp: '2026-10-02T08:45:17.630Z',
    type: 'assistant',
    message: {
      id: 'msg_1',
      content: overrides.blocks ?? [{ text: 'secret prompt text', type: 'text' }],
      model: overrides.model ?? 'claude-opus-5-5',
      usage: {
        cache_creation_input_tokens: 27003,
        cache_read_input_tokens: 26438,
        input_tokens: 2,
        output_tokens: overrides.output ?? 843,
        speed: overrides.speed ?? 'standard',
        cache_creation: 'cacheCreation' in overrides
          ? overrides.cacheCreation
          : { ephemeral_1h_input_tokens: 27003, ephemeral_5m_input_tokens: 0 },
      },
    },
  });
}

/** `entry()` with the metadata Claude Code writes on every line, plus `extra` on top. */
function entryWithMetadata({ extra = {}, output, thinking }: { extra?: Record<string, unknown>; output?: number; thinking?: number } = {}) {
  const parsed = JSON.parse(entry({ output })) as { message: { usage: Record<string, unknown> } };
  if (thinking !== undefined)
    parsed.message.usage.output_tokens_details = { thinking_tokens: thinking };
  return JSON.stringify({
    ...parsed,
    cwd: 'S:\\Dev\\proj',
    effort: 'high',
    entrypoint: 'claude-vscode',
    gitBranch: 'main',
    isSidechain: false,
    sessionId: 'session-1',
    version: '2.1.284',
    ...extra,
  });
}

describe('parseTranscriptLine', () => {
  it('extracts usage without any content', () => {
    expect(parseTranscriptLine(entry(), 'proj')).toEqual<UsageRecord>({
      cacheRead: 26438,
      cacheWrite1h: 27003,
      cacheWrite5m: 0,
      input: 2,
      key: 'msg_1|req_1',
      model: 'claude-opus-5-5',
      output: 843,
      project: 'proj',
      toolInput: {},
      tools: {},
      ts: '2026-10-02T08:45:17.630Z',
    });
  });

  it('keeps the session metadata of a main-conversation line', () => {
    expect(parseTranscriptLine(entryWithMetadata({ thinking: 200 }), 'proj')).toMatchObject({
      cwd: 'S:\\Dev\\proj',
      effort: 'high',
      entrypoint: 'claude-vscode',
      gitBranch: 'main',
      sessionId: 'session-1',
      thinking: 200,
      version: '2.1.284',
    });
    expect(parseTranscriptLine(entryWithMetadata(), 'proj')).not.toHaveProperty('sidechain');
  });

  it('keeps the agent type on subagent lines only', () => {
    const subagent = entryWithMetadata({ extra: { isSidechain: true } });
    expect(parseTranscriptLine(subagent, 'proj', undefined, 'Explore')?.agentType).toBe('Explore');
    expect(parseTranscriptLine(subagent, 'proj')).not.toHaveProperty('agentType');
    expect(parseTranscriptLine(entryWithMetadata(), 'proj', undefined, 'Explore')).not.toHaveProperty('agentType');
  });

  it('keeps the agent id on subagent lines only', () => {
    expect(parseTranscriptLine(entryWithMetadata({ extra: { agentId: 'a1b2', isSidechain: true } }), 'proj')?.agentId).toBe('a1b2');
    expect(parseTranscriptLine(entryWithMetadata({ extra: { agentId: 'a1b2' } }), 'proj')).not.toHaveProperty('agentId');
    expect(parseTranscriptLine(entryWithMetadata({ extra: { agentId: '', isSidechain: true } }), 'proj')).not.toHaveProperty('agentId');
  });

  it('marks subagent lines, which have no effort', () => {
    const record = parseTranscriptLine(entryWithMetadata({ extra: { effort: undefined, isSidechain: true } }), 'proj');
    expect(record?.sidechain).toBe(true);
    expect(record).not.toHaveProperty('effort');
  });

  it('counts the tool calls of a message by tool name, without their inputs', () => {
    const blocks = [
      { text: 'secret prompt text', type: 'text' },
      { id: 't1', name: 'Bash', input: { command: 'secret command' }, type: 'tool_use' },
      { id: 't2', name: 'Read', input: { file_path: 'secret.ts' }, type: 'tool_use' },
      { id: 't3', name: 'Read', input: { file_path: 'secret2.ts' }, type: 'tool_use' },
    ];
    const record = parseTranscriptLine(entry({ blocks }), 'proj');
    expect(record?.tools).toEqual({ Bash: 1, Read: 2 });
    expect(JSON.stringify(record)).not.toContain('secret');
  });

  it('sizes the input of each tool call in characters, never keeping it', () => {
    const blocks = [
      { id: 't1', name: 'Bash', input: { command: 'secret' }, type: 'tool_use' },
      { id: 't2', name: 'Read', input: { file_path: 'a.ts' }, type: 'tool_use' },
      { id: 't3', name: 'Read', input: { file_path: 'bb.ts' }, type: 'tool_use' },
      { id: 't4', name: 'Snapshot', type: 'tool_use' },
    ];
    const record = parseTranscriptLine(entry({ blocks }), 'proj');
    expect(record?.toolInput).toEqual({
      Bash: JSON.stringify({ command: 'secret' }).length,
      Read: JSON.stringify({ file_path: 'a.ts' }).length + JSON.stringify({ file_path: 'bb.ts' }).length,
      Snapshot: 0,
    });
    expect(JSON.stringify(record)).not.toContain('secret');
  });

  it('counts the kind of each Bash and PowerShell command of a message, never keeping the command', () => {
    const blocks = [
      { id: 't1', name: 'Bash', input: { command: 'git push secret-marker' }, type: 'tool_use' },
      { id: 't2', name: 'PowerShell', input: { command: 'Get-Content secret-marker.txt' }, type: 'tool_use' },
      { id: 't3', name: 'Bash', input: { command: 'git status' }, type: 'tool_use' },
      { id: 't4', name: 'Bash', input: { command: 7 }, type: 'tool_use' },
      { id: 't5', name: 'Read', input: { command: 'git status' }, type: 'tool_use' },
    ];
    const record = parseTranscriptLine(entry({ blocks }), 'proj');
    expect(record?.commands).toEqual({ git: 2, read: 1 });
    expect(JSON.stringify(record)).not.toContain('secret-marker');
  });

  it('records no command kinds for a message that ran no shell command', () => {
    expect(parseTranscriptLine(entry({ blocks: [{ id: 't1', name: 'Read', input: {}, type: 'tool_use' }] }), 'proj')).not.toHaveProperty('commands');
    expect(parseTranscriptLine(entry(), 'proj')).not.toHaveProperty('commands');
  });

  it('records an empty tool count for a message without tool calls, unlike one imported before tools were kept', () => {
    expect(parseTranscriptLine(entry({ blocks: [] }), 'proj')?.tools).toEqual({});
    expect(parseTranscriptLine(entry(), 'proj')?.tools).toEqual({});
  });

  it('stamps the active skill on a main-conversation message only', () => {
    expect(parseTranscriptLine(entryWithMetadata(), 'proj', 'superpowers:brainstorming')?.skill).toBe('superpowers:brainstorming');
    expect(parseTranscriptLine(entryWithMetadata(), 'proj')).not.toHaveProperty('skill');
    expect(parseTranscriptLine(entryWithMetadata({ extra: { isSidechain: true } }), 'proj', '/commit')).not.toHaveProperty('skill');
  });

  it('never keeps message content', () => {
    const record = parseTranscriptLine(entryWithMetadata({ thinking: 200 }), 'proj');
    expect(JSON.stringify(record)).not.toContain('secret prompt text');
  });

  it('counts cache writes as 5-minute ones when the split is missing', () => {
    const record = parseTranscriptLine(entry({ cacheCreation: undefined }), 'proj');
    expect(record?.cacheWrite5m).toBe(27003);
    expect(record?.cacheWrite1h).toBe(0);
  });

  it('marks fast-mode requests', () => {
    expect(parseTranscriptLine(entry({ speed: 'fast' }), 'proj')?.speed).toBe('fast');
  });

  it('falls back to the message id when requestId is missing', () => {
    expect(parseTranscriptLine(entry({ requestId: undefined }), 'proj')?.key).toBe('msg_1');
  });

  it('skips synthetic entries, other entry types and malformed lines', () => {
    expect(parseTranscriptLine(entry({ model: '<synthetic>' }), 'proj')).toBeNull();
    expect(parseTranscriptLine(JSON.stringify({ message: {}, type: 'user' }), 'proj')).toBeNull();
    expect(parseTranscriptLine('{not json', 'proj')).toBeNull();
    expect(parseTranscriptLine('', 'proj')).toBeNull();
    expect(parseTranscriptLine(entry().replace('2026-10-02T08:45:17.630Z', 'not a date'), 'proj')).toBeNull();
  });
});

describe('parseTitleLine', () => {
  it('reads a conversation title', () => {
    expect(parseTitleLine(JSON.stringify({ aiTitle: 'Fix the parser', sessionId: 's1', type: 'ai-title' }))).toEqual({ sessionId: 's1', source: 'ai', title: 'Fix the parser' });
  });

  it('reads a custom title, written by `claude --name` and `/rename`', () => {
    expect(parseTitleLine(JSON.stringify({ customTitle: 'Payroll export', sessionId: 's1', type: 'custom-title' }))).toEqual({ sessionId: 's1', source: 'custom', title: 'Payroll export' });
  });

  it('ignores other lines and incomplete titles', () => {
    expect(parseTitleLine(entry())).toBeNull();
    expect(parseTitleLine(JSON.stringify({ aiTitle: '', sessionId: 's1', type: 'ai-title' }))).toBeNull();
    expect(parseTitleLine(JSON.stringify({ aiTitle: 'No session', type: 'ai-title' }))).toBeNull();
    expect(parseTitleLine('{"type":"ai-title"')).toBeNull();
    expect(parseTitleLine(JSON.stringify({ customTitle: '', sessionId: 's1', type: 'custom-title' }))).toBeNull();
    // Each type reads its own field.
    expect(parseTitleLine(JSON.stringify({ aiTitle: 'Wrong field', sessionId: 's1', type: 'custom-title' }))).toBeNull();
    expect(parseTitleLine(JSON.stringify({ customTitle: 'Wrong field', sessionId: 's1', type: 'ai-title' }))).toBeNull();
  });
});

describe('parsePromptTitle', () => {
  const user = (content: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ message: { content, role: 'user' }, sessionId: 's1', type: 'user', ...extra });

  it('reads the first non-empty line of a prompt, whitespace collapsed', () => {
    expect(parsePromptTitle(user('\n  Fix   the\tparser  \nIt drops the last line.'))).toEqual({ sessionId: 's1', source: 'prompt', title: 'Fix the parser' });
    expect(parsePromptTitle(user([{ source: { data: '…', type: 'base64' }, type: 'image' }, { text: 'What is wrong here?', type: 'text' }]))).toEqual({ sessionId: 's1', source: 'prompt', title: 'What is wrong here?' });
  });

  it('skips the IDE\'s notes before a prompt', () => {
    const opened = { text: '<ide_opened_file>The user opened app.ts in the IDE.</ide_opened_file>', type: 'text' };
    const selection = { text: '<ide_selection>The user selected line 117 of scan.test.ts:\nconst a = 1;</ide_selection>', type: 'text' };
    expect(parsePromptTitle(user([opened, { text: 'Fix the parser', type: 'text' }]))!.title).toBe('Fix the parser');
    expect(parsePromptTitle(user([selection, opened, { text: '\nExplain this', type: 'text' }]))!.title).toBe('Explain this');
    expect(parsePromptTitle(user(`${opened.text}${selection.text}\nFix the parser`))!.title).toBe('Fix the parser');
    // A message holding only notes has no title: the next prompt gives it.
    expect(parsePromptTitle(user([opened]))).toBeNull();
  });

  it('cuts a long line to 80 characters, ellipsis included', () => {
    const title = parsePromptTitle(user(`${'a'.repeat(100)}\nsecond line`))!.title;
    expect(Array.from(title)).toHaveLength(80);
    expect(title).toBe(`${'a'.repeat(79)}…`);
    expect(parsePromptTitle(user('b'.repeat(80)))!.title).toBe('b'.repeat(80));
    // An emoji is one character, never half of one.
    expect(parsePromptTitle(user(`${'c'.repeat(78)}🙂🙂🙂`))!.title).toBe(`${'c'.repeat(78)}🙂…`);
  });

  it('skips meta, compaction, subagent, tool-result and slash-command lines', () => {
    expect(parsePromptTitle(user('Base directory for this skill', { isMeta: true }))).toBeNull();
    expect(parsePromptTitle(user('This session is being continued…', { isCompactSummary: true }))).toBeNull();
    expect(parsePromptTitle(user('Explore the repo', { isSidechain: true }))).toBeNull();
    expect(parsePromptTitle(user([{ content: 'ok', tool_use_id: 't', type: 'tool_result' }]))).toBeNull();
    expect(parsePromptTitle(user('<command-name>/commit</command-name>\n<command-message>commit</command-message>\n<command-args></command-args>'))).toBeNull();
    expect(parsePromptTitle(user('<command-message>review</command-message>\n<command-name>/review</command-name>'))).toBeNull();
    expect(parsePromptTitle(user('<local-command-stdout>done</local-command-stdout>'))).toBeNull();
  });

  it('skips what Claude Code writes for the user: task notifications, shell commands and interruptions', () => {
    expect(parsePromptTitle(user('<task-notification>\n<task-id>b1</task-id>\n</task-notification>'))).toBeNull();
    expect(parsePromptTitle(user('<bash-input>ls</bash-input>'))).toBeNull();
    expect(parsePromptTitle(user('<bash-stdout>a.txt</bash-stdout><bash-stderr></bash-stderr>'))).toBeNull();
    expect(parsePromptTitle(user([{ text: '[Request interrupted by user]', type: 'text' }]))).toBeNull();
    expect(parsePromptTitle(user([{ text: '[Request interrupted by user for tool use]', type: 'text' }]))).toBeNull();
  });

  it('ignores empty prompts, lines without a session and other lines', () => {
    expect(parsePromptTitle(user(' \n\t'))).toBeNull();
    expect(parsePromptTitle(user([{ source: { data: '…', type: 'base64' }, type: 'image' }]))).toBeNull();
    expect(parsePromptTitle(JSON.stringify({ message: { content: 'No session', role: 'user' }, type: 'user' }))).toBeNull();
    expect(parsePromptTitle(entryWithMetadata())).toBeNull();
    expect(parsePromptTitle('{not json "type":"user"')).toBeNull();
  });
});

describe('mergeRecord', () => {
  it('keeps the copy with the highest output, since streamed copies grow', () => {
    const records = new Map<string, UsageRecord>();
    expect(mergeRecord(records, parseTranscriptLine(entry({ output: 3 }), 'p')!)).toBe(true);
    expect(mergeRecord(records, parseTranscriptLine(entry({ output: 607 }), 'p')!)).toBe(true);
    expect(mergeRecord(records, parseTranscriptLine(entry({ output: 3 }), 'p')!)).toBe(false);
    expect(records.size).toBe(1);
    expect(records.get('msg_1|req_1')?.output).toBe(607);
  });

  it('fills the metadata of a record imported before it existed, from the final copy only', () => {
    const records = new Map<string, UsageRecord>();
    mergeRecord(records, parseTranscriptLine(entry({ output: 607 }), 'p')!);

    const earlyCopy = parseTranscriptLine(entryWithMetadata({ output: 3, thinking: 0 }), 'p')!;
    expect(mergeRecord(records, earlyCopy)).toBe(false);

    const finalCopy = parseTranscriptLine(entryWithMetadata({ output: 607, thinking: 120 }), 'p')!;
    expect(mergeRecord(records, finalCopy)).toBe(true);
    expect(records.get('msg_1|req_1')).toMatchObject({ output: 607, sessionId: 'session-1', thinking: 120 });

    // Once filled, a re-read of the same copy changes nothing.
    expect(mergeRecord(records, finalCopy)).toBe(false);
  });

  it('never lowers the counts of a stored record', () => {
    const records = new Map<string, UsageRecord>();
    mergeRecord(records, parseTranscriptLine(entry({ output: 607 }), 'p')!);
    mergeRecord(records, parseTranscriptLine(entryWithMetadata({ output: 3 }), 'p')!);
    expect(records.get('msg_1|req_1')?.output).toBe(607);
  });

  it('keeps the lines changed of the stored record when a later copy replaces it', () => {
    const records = new Map<string, UsageRecord>();
    mergeRecord(records, parseTranscriptLine(entry({ output: 3 }), 'p')!);
    records.set('msg_1|req_1', { ...records.get('msg_1|req_1')!, linesAdded: 4, linesRemoved: 2 });
    expect(mergeRecord(records, parseTranscriptLine(entry({ output: 607 }), 'p')!)).toBe(true);
    expect(records.get('msg_1|req_1')).toMatchObject({ linesAdded: 4, linesRemoved: 2, output: 607 });
  });

  it('keeps the interruption of the stored record when a later copy replaces it', () => {
    const records = new Map<string, UsageRecord>();
    mergeRecord(records, parseTranscriptLine(entry({ output: 3 }), 'p')!);
    records.set('msg_1|req_1', { ...records.get('msg_1|req_1')!, interrupted: true });
    expect(mergeRecord(records, parseTranscriptLine(entry({ output: 607 }), 'p')!)).toBe(true);
    expect(records.get('msg_1|req_1')).toMatchObject({ interrupted: true, output: 607 });
  });
});

describe('mergeRecord tools and skill', () => {
  const toolLine = (name: string, output = 500) => entry({ blocks: [{ id: `id_${name}`, name, type: 'tool_use' }], output });
  const toolsOf = (records: Map<string, UsageRecord>) => records.get('msg_1|req_1')?.tools;

  it('adds up the blocks of one message streamed as several lines, within one scan', () => {
    const records = new Map<string, UsageRecord>();
    const seen = new Set<string>();
    expect(mergeRecord(records, parseTranscriptLine(entry({ blocks: [{ type: 'thinking' }], output: 500 }), 'p')!, seen)).toBe(true);
    expect(mergeRecord(records, parseTranscriptLine(toolLine('Read'), 'p')!, seen)).toBe(true);
    expect(mergeRecord(records, parseTranscriptLine(toolLine('Read'), 'p')!, seen)).toBe(true);
    expect(mergeRecord(records, parseTranscriptLine(toolLine('Bash'), 'p')!, seen)).toBe(true);
    expect(toolsOf(records)).toEqual({ Bash: 1, Read: 2 });
  });

  it('keeps the tools whether the line holding them comes first or last', () => {
    const records = new Map<string, UsageRecord>();
    const seen = new Set<string>();
    mergeRecord(records, parseTranscriptLine(toolLine('Edit'), 'p')!, seen);
    mergeRecord(records, parseTranscriptLine(entry({ blocks: [{ type: 'text' }], output: 500 }), 'p')!, seen);
    expect(toolsOf(records)).toEqual({ Edit: 1 });
  });

  it('replaces the tools of a stored record on the first copy of a later scan, so a re-read does not double them', () => {
    const records = new Map<string, UsageRecord>();
    mergeRecord(records, parseTranscriptLine(toolLine('Read'), 'p')!, new Set());
    expect(mergeRecord(records, parseTranscriptLine(toolLine('Read'), 'p')!, new Set())).toBe(false);
    expect(toolsOf(records)).toEqual({ Read: 1 });
  });

  it('gives a record imported before tools were kept its tools', () => {
    const records = new Map<string, UsageRecord>();
    const old = parseTranscriptLine(toolLine('Read'), 'p')!;
    delete old.tools;
    records.set(old.key, old);
    expect(mergeRecord(records, parseTranscriptLine(toolLine('Read'), 'p')!, new Set())).toBe(true);
    expect(toolsOf(records)).toEqual({ Read: 1 });
  });

  it('adds up the command kinds like the tool counts, and replaces them on a re-read', () => {
    const line = (command: string) => entry({ blocks: [{ id: `id_${command}`, name: 'Bash', input: { command }, type: 'tool_use' }], output: 500 });
    const kindsOf = (records: Map<string, UsageRecord>) => records.get('msg_1|req_1')?.commands;
    const records = new Map<string, UsageRecord>();
    const seen = new Set<string>();
    mergeRecord(records, parseTranscriptLine(line('git status'), 'p')!, seen);
    mergeRecord(records, parseTranscriptLine(line('ls'), 'p')!, seen);
    mergeRecord(records, parseTranscriptLine(line('git log'), 'p')!, seen);
    expect(kindsOf(records)).toEqual({ git: 2, read: 1 });
    expect(mergeRecord(records, parseTranscriptLine(line('ls'), 'p')!, new Set())).toBe(true);
    expect(kindsOf(records)).toEqual({ read: 1 });
    expect(mergeRecord(records, parseTranscriptLine(line('ls'), 'p')!, new Set())).toBe(false);
  });

  it('adds up the input sizes like the tool counts, and replaces them on a re-read', () => {
    const line = (name: string, input: unknown) => entry({ blocks: [{ id: `id_${name}`, name, input, type: 'tool_use' }], output: 500 });
    const sizeOf = (records: Map<string, UsageRecord>) => records.get('msg_1|req_1')?.toolInput;
    const records = new Map<string, UsageRecord>();
    const seen = new Set<string>();
    mergeRecord(records, parseTranscriptLine(line('Read', { a: 1 }), 'p')!, seen);
    mergeRecord(records, parseTranscriptLine(line('Read', { a: 22 }), 'p')!, seen);
    expect(sizeOf(records)).toEqual({ Read: JSON.stringify({ a: 1 }).length + JSON.stringify({ a: 22 }).length });
    expect(mergeRecord(records, parseTranscriptLine(line('Read', { a: 1 }), 'p')!, new Set())).toBe(true);
    expect(sizeOf(records)).toEqual({ Read: JSON.stringify({ a: 1 }).length });
  });

  it('gives a record imported without input sizes its sizes', () => {
    const records = new Map<string, UsageRecord>();
    const old = parseTranscriptLine(toolLine('Read'), 'p')!;
    delete old.toolInput;
    records.set(old.key, old);
    expect(mergeRecord(records, parseTranscriptLine(toolLine('Read'), 'p')!, new Set())).toBe(true);
    expect(records.get(old.key)?.toolInput).toEqual({ Read: 0 });
  });

  it('keeps the skill a message was first stamped with', () => {
    const records = new Map<string, UsageRecord>();
    const seen = new Set<string>();
    mergeRecord(records, parseTranscriptLine(entryWithMetadata(), 'p', '/commit')!, seen);
    mergeRecord(records, parseTranscriptLine(entryWithMetadata(), 'p', 'other')!, seen);
    expect(records.get('msg_1|req_1')?.skill).toBe('/commit');
  });

  it('adds the agent type to a stored subagent record that has none', () => {
    const records = new Map<string, UsageRecord>();
    const subagent = entryWithMetadata({ extra: { isSidechain: true } });
    mergeRecord(records, parseTranscriptLine(subagent, 'p')!, new Set());
    expect(mergeRecord(records, parseTranscriptLine(subagent, 'p', undefined, 'Explore')!, new Set())).toBe(true);
    expect(records.get('msg_1|req_1')?.agentType).toBe('Explore');
    expect(mergeRecord(records, parseTranscriptLine(subagent, 'p', undefined, 'Explore')!, new Set())).toBe(false);
  });

  it('adds the agent id to a stored subagent record that has none', () => {
    const records = new Map<string, UsageRecord>();
    const old = parseTranscriptLine(entryWithMetadata({ extra: { isSidechain: true } }), 'p')!;
    records.set(old.key, old);
    const subagent = parseTranscriptLine(entryWithMetadata({ extra: { agentId: 'a1b2', isSidechain: true } }), 'p')!;
    expect(mergeRecord(records, subagent, new Set())).toBe(true);
    expect(records.get('msg_1|req_1')?.agentId).toBe('a1b2');
    expect(mergeRecord(records, subagent, new Set())).toBe(false);
  });

  it('adds the skill to a stored record that has none', () => {
    const records = new Map<string, UsageRecord>();
    mergeRecord(records, parseTranscriptLine(entryWithMetadata(), 'p')!, new Set());
    expect(mergeRecord(records, parseTranscriptLine(entryWithMetadata(), 'p', '/commit')!, new Set())).toBe(true);
    expect(records.get('msg_1|req_1')?.skill).toBe('/commit');
  });
});

describe('parseSkillSignal', () => {
  const user = (content: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ message: { content, role: 'user' }, type: 'user', ...extra });
  const assistant = (blocks: unknown[]) => JSON.stringify({ message: { id: 'm', content: blocks }, type: 'assistant' });

  it('starts a skill when the model calls the Skill tool', () => {
    expect(parseSkillSignal(assistant([{ name: 'Skill', input: { skill: 'superpowers:brainstorming' }, type: 'tool_use' }]))).toEqual({ name: 'superpowers:brainstorming', kind: 'start' });
  });

  it('starts a command when a prompt begins with a slash command', () => {
    const content = '<command-name>/commit</command-name>\n<command-message>commit</command-message>\n<command-args></command-args>';
    expect(parseSkillSignal(user(content))).toEqual({ name: '/commit', kind: 'start' });
    // Claude Code writes the message first.
    expect(parseSkillSignal(user('<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>12</command-args>'))).toEqual({ name: '/review', kind: 'start' });
    expect(parseSkillSignal(user([{ text: '<ide_opened_file>The user opened app.ts in the IDE.</ide_opened_file>', type: 'text' }, { text: '<command-message>commit</command-message>\n<command-name>/commit</command-name>', type: 'text' }]))).toEqual({ name: '/commit', kind: 'start' });
  });

  it('reads a prompt that only quotes the command markup as a prompt', () => {
    // eslint-disable-next-line no-template-curly-in-string -- the markup as `scan.test.ts` writes it, quoted.
    const quoted = 'const command = (name: string) => user(`<command-name>${name}</command-name>`);';
    expect(parseSkillSignal(user(`Why is this a skill? ${quoted}`))).toEqual({ kind: 'prompt' });
    expect(parseSkillSignal(user([{ text: `<ide_selection>The user selected line 117 of scan.test.ts:\n${quoted}</ide_selection>`, type: 'text' }, { text: 'Explain this', type: 'text' }]))).toEqual({ kind: 'prompt' });
    expect(parseSkillSignal(user('Slash commands are lines holding <command-name>…</command-name>'))).toEqual({ kind: 'prompt' });
  });

  it('ends the skill on a real prompt, as text or as content blocks', () => {
    expect(parseSkillSignal(user('Do item 2'))).toEqual({ kind: 'prompt' });
    expect(parseSkillSignal(user([{ text: 'Do item 2', type: 'text' }]))).toEqual({ kind: 'prompt' });
  });

  it('ignores tool results, meta messages, command output, subagent lines and other lines', () => {
    expect(parseSkillSignal(user([{ content: 'ok', tool_use_id: 't', type: 'tool_result' }]))).toBeNull();
    expect(parseSkillSignal(user('Base directory for this skill', { isMeta: true }))).toBeNull();
    expect(parseSkillSignal(user('<local-command-stdout>done</local-command-stdout>'))).toBeNull();
    expect(parseSkillSignal(user('This session is being continued…', { isCompactSummary: true }))).toBeNull();
    expect(parseSkillSignal(user('Explore the repo', { isSidechain: true }))).toBeNull();
    expect(parseSkillSignal(assistant([{ name: 'Bash', input: { command: 'ls' }, type: 'tool_use' }]))).toBeNull();
    expect(parseSkillSignal(assistant([{ name: 'Skill', input: { skill: '' }, type: 'tool_use' }]))).toBeNull();
    expect(parseSkillSignal('{not json "type":"user"')).toBeNull();
    expect(parseSkillSignal(JSON.stringify({ type: 'ai-title' }))).toBeNull();
  });
});

describe('parseToolCalls', () => {
  it('lists the id and name of each tool call', () => {
    const line = entry({ blocks: [{ text: 'hi', type: 'text' }, { id: 'toolu_1', name: 'Read', type: 'tool_use' }, { id: 'toolu_2', name: 'mcp__a__b', type: 'tool_use' }] });
    expect(parseToolCalls(line)).toEqual([{ id: 'toolu_1', name: 'Read' }, { id: 'toolu_2', name: 'mcp__a__b' }]);
  });

  it('ignores lines without a call, calls without an id and malformed lines', () => {
    expect(parseToolCalls(entry())).toEqual([]);
    expect(parseToolCalls(entry({ blocks: [{ name: 'Read', type: 'tool_use' }] }))).toEqual([]);
    expect(parseToolCalls('{"type":"tool_use" not json')).toEqual([]);
    expect(parseToolCalls(JSON.stringify({ message: { content: [{ id: 'x', name: 'Read', type: 'tool_use' }] }, type: 'user' }))).toEqual([]);
  });
});

describe('parseToolResults', () => {
  const user = (content: unknown) => JSON.stringify({ message: { content, role: 'user' }, type: 'user' });

  it('sizes a text result, an array of text blocks and images, never keeping the content', () => {
    const line = user([
      { content: 'twelve chars', tool_use_id: 'toolu_1', type: 'tool_result' },
      { content: [{ text: 'abcde', type: 'text' }, { source: { data: 'x'.repeat(5000), type: 'base64' }, type: 'image' }, { text: 'fg', type: 'text' }, { tool_name: 'Read', type: 'tool_reference' }], tool_use_id: 'toolu_2', type: 'tool_result' },
    ]);
    const sizes = parseToolResults(line);
    expect(sizes).toEqual([{ id: 'toolu_1', chars: 12, images: 0 }, { id: 'toolu_2', chars: 7, images: 1 }]);
    expect(JSON.stringify(sizes)).not.toContain('twelve');
  });

  it('reads the kind of a failed result, never keeping its text', () => {
    const line = user([
      { content: 'Exit code 1\nsecret failure text', is_error: true, tool_use_id: 'toolu_1', type: 'tool_result' },
      { content: [{ text: 'File does not exist.', type: 'text' }], is_error: true, tool_use_id: 'toolu_2', type: 'tool_result' },
      { content: 'Exit code 1', is_error: false, tool_use_id: 'toolu_3', type: 'tool_result' },
      { content: 'Exit code 1', tool_use_id: 'toolu_4', type: 'tool_result' },
    ]);
    const sizes = parseToolResults(line);
    expect(sizes.map(size => size.error)).toEqual(['failed', 'missing', undefined, undefined]);
    expect(sizes[2]).not.toHaveProperty('error');
    expect(JSON.stringify(sizes)).not.toContain('secret');
  });

  it('reads the refusal of a line with a single result, and ignores it on a line with several', () => {
    const refused = { permissionDecision: { decision: 'reject', source: 'user_reject' }, toolDenialKind: 'permission-rule' };
    const one = JSON.stringify({ message: { content: [{ content: 'Exit code 1', is_error: true, tool_use_id: 'toolu_1', type: 'tool_result' }] }, type: 'user', ...refused });
    expect(parseToolResults(one)[0]!.error).toBe('rejected');
    const denied = JSON.stringify({ message: { content: [{ content: 'plain', is_error: true, tool_use_id: 'toolu_1', type: 'tool_result' }] }, toolDenialKind: 'hook', type: 'user' });
    expect(parseToolResults(denied)[0]!.error).toBe('blocked');
    const two = JSON.stringify({ message: { content: [{ content: 'plain', is_error: true, tool_use_id: 'toolu_1', type: 'tool_result' }, { content: 'plain', is_error: true, tool_use_id: 'toolu_2', type: 'tool_result' }] }, type: 'user', ...refused });
    expect(parseToolResults(two).map(size => size.error)).toEqual(['other', 'other']);
  });

  it('counts the lines of a patch and of a created file from the line\'s one result, never keeping their text', () => {
    const one = (toolUseResult: unknown) => JSON.stringify({ message: { content: [{ content: 'ok', tool_use_id: 'toolu_1', type: 'tool_result' }] }, toolUseResult, type: 'user' });
    const patch = { structuredPatch: [{ lines: [' keep', '-a', '+b', '+c', '\\ No newline at end of file'] }, { lines: ['-d'] }, null, { lines: 'x' }, { lines: [1, '+e'] }] };
    expect(parseToolResults(one(patch))[0]).toEqual({ id: 'toolu_1', chars: 2, images: 0, linesAdded: 3, linesRemoved: 2 });
    expect(parseToolResults(one({ content: 'a\nb\n', structuredPatch: [], type: 'create' }))[0]).toEqual({ id: 'toolu_1', chars: 2, images: 0, linesAdded: 2 });
    expect(parseToolResults(one({ content: 'a\n\nb', type: 'create' }))[0]!.linesAdded).toBe(3);
    expect(parseToolResults(one({ content: '', type: 'create' }))[0]).not.toHaveProperty('linesAdded');
    for (const other of [undefined, null, 'Error: no', 7, { file: { content: 'a\nb' }, type: 'text' }, { content: 'a', type: 'update' }, { structuredPatch: [] }])
      expect(parseToolResults(one(other))[0]).toEqual({ id: 'toolu_1', chars: 2, images: 0 });
    expect(JSON.stringify(parseToolResults(one({ ...patch, oldString: 'secret' })))).not.toContain('secret');
  });

  it('ignores the patch of a line with several results', () => {
    const two = JSON.stringify({ message: { content: [{ content: 'ok', tool_use_id: 'toolu_1', type: 'tool_result' }, { content: 'ok', tool_use_id: 'toolu_2', type: 'tool_result' }] }, toolUseResult: { structuredPatch: [{ lines: ['+a'] }] }, type: 'user' });
    expect(parseToolResults(two).map(size => size.linesAdded)).toEqual([undefined, undefined]);
  });

  it('counts a result without content as empty', () => {
    expect(parseToolResults(user([{ tool_use_id: 'toolu_1', type: 'tool_result' }]))).toEqual([{ id: 'toolu_1', chars: 0, images: 0 }]);
  });

  it('ignores other lines', () => {
    expect(parseToolResults(user('plain prompt'))).toEqual([]);
    expect(parseToolResults(user([{ text: 'a "tool_result" mention', type: 'text' }]))).toEqual([]);
    expect(parseToolResults(entry({ blocks: [{ content: 'x', tool_use_id: 'toolu_1', type: 'tool_result' }] }))).toEqual([]);
    expect(parseToolResults('{"type":"user","tool_result" not json')).toEqual([]);
  });
});

describe('parsePromptLine', () => {
  const user = (content: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ message: { content, role: 'user' }, promptId: 'p1', type: 'user', ...extra });
  const result = [{ content: 'ok', tool_use_id: 't', type: 'tool_result' }];

  it('starts a turn on a typed prompt or a slash command, with or without an origin', () => {
    expect(parsePromptLine(user('Fix the parser'))).toEqual({ id: 'p1', interruption: false, start: 'user' });
    expect(parsePromptLine(user([{ text: 'Fix it', type: 'text' }], { origin: { kind: 'human' } }))).toEqual({ id: 'p1', interruption: false, start: 'user' });
    expect(parsePromptLine(user('<command-name>/commit</command-name>\n<command-args></command-args>'))).toMatchObject({ start: 'user' });
    expect(parsePromptLine(user('<command-name>/commit</command-name>', { origin: { kind: 'human' } }))).toMatchObject({ start: 'user' });
  });

  it('starts an auto turn on a task notification or any other origin, meta lines included', () => {
    expect(parsePromptLine(user('<task-notification>\n<task-id>b1</task-id>\n</task-notification>'))).toMatchObject({ start: 'auto' });
    expect(parsePromptLine(user('done', { origin: { kind: 'task-notification' } }))).toMatchObject({ start: 'auto' });
    expect(parsePromptLine(user('hello from a peer', { isMeta: true, origin: { kind: 'peer' } }))).toMatchObject({ start: 'auto' });
  });

  it('starts nothing on tool results, meta lines, compaction, command output, shell notices or subagent lines, but reads their id', () => {
    for (const line of [
      user(result),
      user('<system-reminder>', { isMeta: true }),
      user('This session is being continued…', { isCompactSummary: true }),
      user('<local-command-stdout>done</local-command-stdout>'),
      user('<bash-input>ls</bash-input>'),
      user('Explore the repo', { isSidechain: true }),
      user('Explore the repo', { isSidechain: true, origin: { kind: 'coordinator' } }),
      user(result, { origin: { kind: 'human' } }),
    ]) {
      expect(parsePromptLine(line)).toEqual({ id: 'p1', interruption: false });
    }
  });

  it('flags an interruption of the main thread, which starts no turn', () => {
    expect(parsePromptLine(user([{ text: '[Request interrupted by user]', type: 'text' }]))).toEqual({ id: 'p1', interruption: true });
    expect(parsePromptLine(user([{ text: '[Request interrupted by user for tool use]', type: 'text' }], { promptId: undefined }))).toEqual({ interruption: true });
    expect(parsePromptLine(user([{ text: '[Request interrupted by user]', type: 'text' }], { isSidechain: true }))).toEqual({ id: 'p1', interruption: false });
  });

  it('reads no id from a line without one, and ignores other lines', () => {
    expect(parsePromptLine(user('A prompt', { promptId: undefined }))).toBeNull();
    expect(parsePromptLine(user('A prompt', { promptId: '' }))).toBeNull();
    expect(parsePromptLine(entry())).toBeNull();
    expect(parsePromptLine('{not json "type":"user"')).toBeNull();
  });

  it('keeps no text of the line', () => {
    expect(JSON.stringify(parsePromptLine(user('secret prompt text')))).not.toContain('secret');
  });
});

describe('mergeRecord turns', () => {
  const copy = (extra: Partial<UsageRecord>, output = 5) => ({ ...parseTranscriptLine(entry({ output }), 'p')!, ...extra });

  it('gives a record read before the quality fields its turn and format, and tells the map changed', () => {
    const records = new Map<string, UsageRecord>();
    mergeRecord(records, copy({}));
    expect(mergeRecord(records, copy({ auto: true, format: 10, promptId: 'p1' }))).toBe(true);
    expect(records.get('msg_1|req_1')).toMatchObject({ auto: true, format: 10, promptId: 'p1' });
    expect(mergeRecord(records, copy({ auto: true, format: 10, promptId: 'p1' }))).toBe(false);
  });

  it('keeps the stored turn, and the higher format, when a later copy replaces the record', () => {
    const records = new Map<string, UsageRecord>();
    mergeRecord(records, copy({ format: 11, promptId: 'p1' }, 3));
    mergeRecord(records, copy({ auto: true, format: 10, promptId: 'p2' }, 9));
    const merged = records.get('msg_1|req_1')!;
    expect(merged).toMatchObject({ format: 11, output: 9, promptId: 'p1' });
    expect(merged).not.toHaveProperty('auto');
  });

  it('adds nothing to a record whose copies hold no turn', () => {
    const records = new Map<string, UsageRecord>();
    mergeRecord(records, copy({}, 3));
    expect(mergeRecord(records, copy({}, 9))).toBe(true);
    expect(records.get('msg_1|req_1')).not.toHaveProperty('promptId');
    expect(records.get('msg_1|req_1')).not.toHaveProperty('format');
  });
});

describe('mergeRecord context', () => {
  it('keeps the result sizes when a later copy of the message replaces the record', () => {
    const records = new Map<string, UsageRecord>();
    mergeRecord(records, parseTranscriptLine(entry({ output: 3 }), 'p')!);
    records.get('msg_1|req_1')!.context = { Read: { chars: 10, images: 0, results: 1 } };
    mergeRecord(records, parseTranscriptLine(entry({ output: 9 }), 'p')!);
    expect(records.get('msg_1|req_1')).toMatchObject({ context: { Read: { chars: 10, images: 0, results: 1 } }, output: 9 });
  });
});
