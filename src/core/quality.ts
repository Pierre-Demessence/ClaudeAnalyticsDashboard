import type { CommandKind, ErrorKind, UsageRecord } from './types.ts';

/**
 * The first scan format that stamps the quality fields (the turn a call belongs to, its
 * failed tool calls, interruptions, lines changed and shell command kinds).
 */
export const QUALITY_FORMAT = 11;

/**
 * Whether a call was read with the quality fields. An absent count reads 0 and unknown
 * alike, so only the scan format tells a call with none from one read before they existed.
 */
export function hasQualityFields(record: Pick<UsageRecord, 'format'>): boolean {
  return (record.format ?? 0) >= QUALITY_FORMAT;
}

/**
 * The prompt a call counts: the turn of a main-thread call of a turn the user started. Nothing for
 * a subagent's call or one of a turn Claude Code started, which take part in a prompt without
 * making one count.
 */
export function userPrompt(record: Pick<UsageRecord, 'auto' | 'promptId' | 'sidechain'>): string | undefined {
  return record.sidechain || record.auto ? undefined : record.promptId;
}

/**
 * Calls `add` for each tool of a message with a result back: its name, its results, the failed ones among them and
 * those by reason (absent when none failed). Nothing for a message read before failures were kept
 * (`hasQualityFields`), whose results say nothing of failing. Every share of failures (failed over results) is worked
 * out from this, so that a blocked or refused call is a failure on every screen.
 */
export function eachToolOutcome(
  record: Pick<UsageRecord, 'context' | 'errors' | 'format'>,
  add: (name: string, results: number, failed: number, reasons: Partial<Record<ErrorKind, number>> | undefined) => void,
): void {
  if (!hasQualityFields(record))
    return;
  for (const name in record.context) {
    const reasons = record.errors?.[name];
    let failed = 0;
    for (const count of Object.values(reasons ?? {}))
      failed += count;
    add(name, record.context[name]!.results, failed, reasons);
  }
}

/** Adds failures counted by reason into another count of them. */
export function addFailures(into: Partial<Record<ErrorKind, number>>, failures: Partial<Record<ErrorKind, number>> | undefined): void {
  for (const reason in failures)
    into[reason as ErrorKind] = (into[reason as ErrorKind] ?? 0) + failures[reason as ErrorKind]!;
}

/** How a failed result's text is read: only its start, which holds the error. */
const ERROR_TEXT_LENGTH = 300;
/** The wrappers some tools put before the error. */
const ERROR_PREFIX = /^(?:\s*(?:<tool_use_error>|### Error|Error:))+\s*/i;

/** The kinds a text can match, in precedence order; `other` is what none matches. */
const TEXT_KINDS: ReadonlyArray<readonly [Exclude<ErrorKind, 'other'>, RegExp]> = [
  ['rejected', /doesn't want to proceed|tool use was rejected/i],
  ['blocked', /permission.*denied|denied by|hook error|^Blocked:|access denied|isolated in the worktree|haven't granted|classifier gave no verdict/i],
  ['failed', /^Exit code \d+/i],
  ['invalid', /InputValidationError|Invalid (?:arguments|input)|No such tool|has not been read yet|modified since read|No changes to make|String to replace not found|Found \d+ matches|does not match required schema|Missing required parameter|strict mode violation/i],
  ['missing', /does not exist|No such file|ENOENT|not found|cannot find|not recognized|ERR_CONNECTION_REFUSED|is not installed/i],
  ['timeout', /timed out|timeout/i],
];

/** What Claude Code wrote beside a refused tool call. */
export interface ErrorHints {
  /** The `permissionDecision` of the result's line. */
  decision?: { decision?: string; source?: string } | null;
  /** The `toolDenialKind` of the result's line. */
  denial?: string;
}

/**
 * The kind of a failed tool result. The line's own record of a refusal comes first (a rejected
 * decision: the user's own `rejected`, any other source `blocked`; a denial kind: `blocked`), else
 * the start of the result text decides. The text is read here and never kept.
 */
export function errorKind(text: string, hints: ErrorHints = {}): ErrorKind {
  if (hints.decision?.decision === 'reject')
    return hints.decision.source === 'user_reject' ? 'rejected' : 'blocked';
  if (hints.denial)
    return 'blocked';
  const start = text.slice(0, ERROR_TEXT_LENGTH).replace(ERROR_PREFIX, '');
  return TEXT_KINDS.find(([, pattern]) => pattern.test(start))?.[0] ?? 'other';
}

/** Words that start a part which does nothing of its own: moving around, setting up a shell, or a loop or block keyword. */
const SKIPPED_WORDS: ReadonlySet<string> = new Set([
  '.',
  'case',
  'catch',
  'cd',
  'chdir',
  'done',
  'esac',
  'export',
  'fi',
  'finally',
  'for',
  'foreach',
  'function',
  'popd',
  'pushd',
  'set',
  'set-location',
  'sl',
  'source',
  'until',
  'while',
]);
/** What a part may start with before its program: wrappers, block openers, assignments. Each is dropped, and the rest read. */
const WRAPPERS: readonly RegExp[] = [
  /^(?:time|nohup|sudo|env|if|then|do|else|elif)\s+/i,
  /^[({})]\s*/,
  /^try\s*\{\s*/i,
  /^timeout\s+\d\S*\s+/i,
  /^mise\s+(?:exec|x)\b.*?\s--\s+/i,
  /^pnpm\s+exec\s+/i,
  /^[A-Z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s*/i,
];
/** A PowerShell assignment `$x =`, `$env:X =`, with what it assigns after it. */
const POWERSHELL_ASSIGNMENT = /^\$[\w:.]+\s*[+\-*/]?=\s*/;
/** What an assignment gives the variable when it is a literal rather than a command. */
const LITERAL_START = /^["'\d@]/;

/** A shell command split on `&&`, `||`, `;`, `|` and newlines outside quotes, its comments dropped. */
function splitParts(command: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: string | undefined;
  for (let i = 0; i < command.length; i++) {
    const char = command[i]!;
    if (quote) {
      current += char;
      if (char === quote)
        quote = undefined;
    }
    else if (char === '"' || char === '\'') {
      quote = char;
      current += char;
    }
    else if (char === '#' && (current === '' || /\s$/.test(current))) {
      // A comment's apostrophe would open a quote that swallows the commands after it.
      while (i + 1 < command.length && command[i + 1] !== '\n')
        i++;
    }
    else if (char === ';' || char === '\n' || char === '|' || (char === '&' && command[i + 1] === '&')) {
      parts.push(current);
      current = '';
      if ((char === '|' || char === '&') && command[i + 1] === char)
        i++;
    }
    else {
      current += char;
    }
  }
  parts.push(current);
  return parts;
}

/** The part with its leading wrappers and assignments dropped; empty when nothing is left to run. */
function stripWrappers(part: string): string {
  let rest = part.trim();
  for (let changed = true; changed;) {
    changed = false;
    for (const wrapper of WRAPPERS) {
      const stripped = rest.replace(wrapper, '');
      if (stripped !== rest) {
        rest = stripped;
        changed = true;
      }
    }
    const assigned = rest.replace(POWERSHELL_ASSIGNMENT, '');
    if (assigned !== rest) {
      rest = LITERAL_START.test(assigned) ? '' : assigned;
      changed = rest !== '';
    }
  }
  return rest.trim();
}

/** Whether a part writes to a file with `>`: quoted text, `2>&1` and output thrown away do not count. */
function redirects(part: string): boolean {
  const bare = part
    .replace(/"[^"]*"|'[^']*'/g, '')
    .replace(/\d*>&\d+/g, '')
    .replace(/\d*>>?\s*(?:\/dev\/null|\$null|nul)\b/gi, '');
  return bare.includes('>');
}

const PROGRAM_KINDS = new Map<string, Exclude<CommandKind, 'other'>>();
for (const [kind, programs] of [
  ['git', 'git gh'],
  ['test', 'vitest jest pytest mocha playwright'],
  ['check', 'eslint tsc prettier biome ruff mypy'],
  ['build', 'make msbuild'],
  ['install', 'pip winget choco'],
  ['web', 'curl wget invoke-webrequest invoke-restmethod iwr irm'],
  ['system', 'ps kill taskkill sleep start-sleep docker kubectl ssh get-process stop-process start-process get-nettcpconnection netstat get-ciminstance which where get-command get-date'],
  ['read', 'cat head tail grep rg ls find wc tree diff stat du jq sort awk pwd sed get-content get-childitem get-item select-string test-path resolve-path'],
  ['edit', 'mkdir rm mv cp touch ln tar unzip tee patch new-item remove-item move-item copy-item rename-item set-content add-content out-file'],
  ['run', 'node python python3 powershell py tsx deno bun npx pwsh bash sh cmd dotnet cargo go uv java ffmpeg'],
] as const) {
  for (const program of programs.split(' '))
    PROGRAM_KINDS.set(program, kind);
}

const PACKAGE_MANAGERS: ReadonlySet<string> = new Set(['bun', 'npm', 'pnpm', 'yarn']);
const INSTALL_COMMANDS: ReadonlySet<string> = new Set(['add', 'audit', 'ci', 'i', 'install', 'outdated', 'remove', 'uninstall', 'update', 'view']);
/** The kind of a script or subcommand named like one (`test`, `lint:fix`), if it is. */
const SCRIPT_KINDS: ReadonlyArray<readonly [Exclude<CommandKind, 'other'>, RegExp]> = [
  ['test', /^test(?::|$)/],
  ['check', /^(?:lint|typecheck|check|format)(?::|$)/],
  ['build', /^build(?::|$)/],
  ['run', /^(?:exec|start|dev)(?::|$)/],
];
/** What `cargo`, `go`, `dotnet` and `deno` do for each subcommand; any other subcommand runs a program. */
const TOOL_SUBCOMMANDS: Readonly<Record<string, Readonly<Record<string, Exclude<CommandKind, 'other'>>>>> = {
  cargo: { add: 'install', build: 'build', check: 'check', clippy: 'check', fmt: 'check', install: 'install', test: 'test', update: 'install' },
  deno: { test: 'test' },
  dotnet: { build: 'build', test: 'test' },
  go: { build: 'build', test: 'test' },
};
/** `sed`'s flag for editing the file in place (`-i`, `-i.bak`, `-ni`, `--in-place`). */
const IN_PLACE_FLAG = /^(?:-[A-Za-hj-z]*i[\w.]*|--in-place(?:=.*)?)$/;

/** Package-manager options whose next word is a value (`npm --prefix widget test`), not the subcommand. */
const VALUE_FLAGS: ReadonlySet<string> = new Set(['--cwd', '--dir', '--filter', '--prefix', '--workspace', '-C', '-F', '-w']);

/** The words that are not options, the value of a `VALUE_FLAGS` option included. */
function positionalWords(words: readonly string[]): string[] {
  const positional: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    if (VALUE_FLAGS.has(word))
      i++;
    else if (!word.startsWith('-'))
      positional.push(word);
  }
  return positional;
}

/** The words of a part, quotes dropped from each and the brackets that close a group (`(npm start)`) from the end of a bare one. */
function wordsOf(part: string): string[] {
  return (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(word => /^["']/.test(word) ? word.replace(/^["']|["']$/g, '') : word.replace(/[)}]+$/, ''));
}

/** A program's name without its folder, its case or its `.exe`; `scripted` when it is a path or a script file. */
function programOf(word: string): { name: string; scripted: boolean } {
  const name = word.slice(Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1).toLowerCase().replace(/[)}].*$/, '').replace(/\.(?:exe|cmd|bat)$/, '');
  return { name, scripted: /[\\/]/.test(word) || /\.(?:exe|cmd|bat|ps1|sh)$/i.test(word) };
}

/** The kind of the first command left in a part (never an empty one). */
function kindOfPart(part: string): CommandKind {
  if (/^&[\s"'$]/.test(part))
    return 'run';
  const [first = '', ...rest] = wordsOf(part);
  const { name, scripted } = programOf(first);
  const [sub = '', after = ''] = PACKAGE_MANAGERS.has(name) ? positionalWords(rest) : rest.filter(word => !word.startsWith('-'));
  if (PACKAGE_MANAGERS.has(name)) {
    if (INSTALL_COMMANDS.has(sub))
      return 'install';
    const script = sub === 'run' || sub === 'run-script' ? after : sub;
    const kind = SCRIPT_KINDS.find(([, pattern]) => pattern.test(script))?.[0];
    if (kind)
      return kind;
    return name === 'bun' ? 'run' : 'other';
  }
  const subKind = TOOL_SUBCOMMANDS[name]?.[sub];
  if (subKind)
    return subKind;
  if (name === 'vite' && sub === 'build')
    return 'build';
  if (name === 'sed')
    return rest.some(word => IN_PLACE_FLAG.test(word)) ? 'edit' : 'read';
  if (name === 'cat' || name === 'echo' || name === 'printf')
    return redirects(part) ? 'edit' : name === 'cat' ? 'read' : 'other';
  return PROGRAM_KINDS.get(name) ?? (scripted ? 'run' : 'other');
}

/**
 * The kind of a shell command (a Bash or PowerShell call): the command is split into its parts,
 * each drops its wrappers, and the first part that does something decides. A command whose parts
 * all do nothing of their own (`cd`, `echo`, a comment) is `other`. The command is read here, never kept.
 */
export function commandKind(command: string): CommandKind {
  for (const part of splitParts(command)) {
    const rest = stripWrappers(part);
    if (!rest)
      continue;
    const word = programOf(wordsOf(rest)[0] ?? '').name;
    if (SKIPPED_WORDS.has(word))
      continue;
    if ((word === 'echo' || word === 'write-host' || word === 'write-output') && !redirects(rest))
      continue;
    return kindOfPart(rest);
  }
  return 'other';
}
