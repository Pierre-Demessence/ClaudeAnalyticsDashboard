# B87.1 Quality fields at scan time

Status: B87.1a, B87.1b, B87.1c, B87.1d, B87.1e and B87.1f done; finished, waiting for the user's review.

Step of `docs/plans/usage-views.md` (its Design, "Scan fields first"); answers its AC4 and AC5.

## Goal

Each stored call learns the prompt it belongs to, which of its tool calls failed and why, whether
the user interrupted it, the lines its edits added and removed, and the kind of each shell command
it ran, as counts and labels only, so the later views can show them; a call read before this step
says it does not know.

## Acceptance criteria

- AC1 Every call the scan reads carries `format` (the scan format it was read with) and `promptId`,
  the turn it belongs to as "Turns" defines it; a subagent's calls carry the main thread's turn. A
  main-thread call of a turn Claude Code started carries `auto`. `hasQualityFields(record)` is true
  from format 11 on. Check: `scan` tests (a typed prompt, a slash command, a task notification, a
  peer message, a compaction mid-turn, a subagent run after it, a line without `promptId`);
  `quality` test of `hasQualityFields` with literal formats.
- AC2 On the maintainer's transcripts, the turns without `auto` number 95–100 % of the typed-prompt
  and slash-command lines. Check: a read-only script in B87.1a.
- AC3 A failed tool result adds one to `errors[tool][kind]` on the call that made it, `kind` from
  "Error kinds". Check: `quality` tests, every pattern of the table at least once and each
  precedence case; a `scan` test.
- AC4 An Edit or a Write that updates a file adds the `+` and `-` lines of its patch to
  `linesAdded` and `linesRemoved`; a Write that creates a file adds its line count to
  `linesAdded`; no other tool adds lines. Check: `scan` tests per case.
- AC5 Each Bash or PowerShell call adds one to `commands[kind]`, `kind` from "Command kinds".
  Check: a `quality` table test of at least 30 commands, both shells, with `cd`, assignments,
  wrappers, loops and pipes.
- AC6 On the maintainer's transcripts, `other` holds at most 15 % of the failed results (B87.1b)
  and 10 % of the shell calls (B87.1d). Check: a read-only script in each item.
- AC7 A main-thread "[Request interrupted by user…]" line sets `interrupted` on the last
  main-thread call of the same transcript and turn, also when an earlier run stored it; nothing is
  set when the turn has no call yet. Check: `scan` tests, one read and two incremental reads.
- AC8 No new field holds text from the transcript: error texts, commands, patches and file
  contents seeded with a marker string never reach the records or `scan-state.json`. Check: a
  `scan` test on the JSON of both.
- AC9 Reading a transcript from the start, or in two incremental parts, gives the same fields; a
  format-10 record re-read gains them without counting anything twice; a record whose transcript is
  gone keeps no `format`; a record the scan changes is written back to its month file. Check:
  `scan` and `collect` tests.
- AC10 On a copy of the maintainer's data dir (endpoint off), `npm run collect` after the bump
  re-reads once: `backup-format-10/` appears, every call whose transcript is still on disk has
  format 11, and the message files grow by at most 25 %. Check: a throwaway script; the copy
  deleted after.
- AC11 README's Privacy table, `stored-data.md`, the data-dir invariant in `AGENTS.md` and
  `CHANGELOG.md` name the new fields (parent AC4, AC12); lint, test and build pass with no new
  warning. Check: the diff and the commands.

## Error kinds (the user approves them)

Measured with these rules on the maintainer's 9,000 failed results. First the line's
`permissionDecision` (`decision: 'reject'`: `source: 'user_reject'` is `rejected`, other sources
`blocked`) and `toolDenialKind` (`blocked`); else the first 300 characters of the result text,
prefixes `<tool_use_error>`, `### Error` and `Error:` stripped, tried in this order.

| Kind | Meaning | Text it matches | Share |
| --- | --- | --- | --- |
| `rejected` | The user said no | "doesn't want to proceed", "tool use was rejected" | 0.7 % |
| `blocked` | A permission rule, the auto-mode check, a hook or a sandbox stopped it | "permission … denied", "denied by", "hook error", starts "Blocked:", "access denied", "isolated in the worktree", "haven't granted", "classifier gave no verdict" | 29 % |
| `failed` | The command ran and exited with an error | starts "Exit code N" | 45 % |
| `invalid` | The call itself was wrong | "InputValidationError", "Invalid arguments/input", "No such tool", "has not been read yet", "modified since read", "No changes to make", "String to replace not found", "Found N matches", "does not match required schema", "Missing required parameter", "strict mode violation" | 13 % |
| `missing` | A file, command or page that does not exist | "does not exist", "No such file", "ENOENT", "not found", "cannot find", "not recognized", "ERR_CONNECTION_REFUSED", "is not installed" | 3 % |
| `timeout` | It ran out of time | "timed out", "timeout", "Timeout N ms" | 2 % |
| `other` | Anything else, mostly browser-tool script errors | | 8 % |

## Command kinds (the user approves them)

Measured on the maintainer's 119,000 shell calls. The command is split on `&&`, `||`, `;`, `|` and
newlines; each part drops leading wrappers (`time`, `env`, `nohup`, `sudo`, `timeout N`,
`mise exec … --`, `pnpm exec`, `X=…`, `$x =`, `(`, `{`, `if`, `then`, `do`, `try {`); parts that
are `cd`, `Set-Location`, `pushd`, `export`, `set`, `source`, a comment, a loop or block keyword, or
`echo`/`Write-Host` without a redirect are skipped. The first part left is classified by the first
matching row, its first word's path and `.exe` dropped.

| Kind | Commands | Share |
| --- | --- | --- |
| `git` | `git`, `gh` | 15 % |
| `test` | `vitest`, `jest`, `pytest`, `mocha`, `playwright`; `npm`/`pnpm`/`yarn`/`bun` `(run) test`; `cargo`/`go`/`dotnet`/`deno test` | 5 % |
| `check` | `eslint`, `tsc`, `prettier`, `biome`, `ruff`, `mypy`; `npm (run) lint/typecheck/check/format`; `cargo clippy/check/fmt` | 5 % |
| `build` | `make`, `msbuild`; `npm (run) build`; `cargo`/`dotnet`/`go build`; `vite build` | 1 % |
| `install` | `pip`; `npm`/`pnpm`/`yarn`/`bun` `i/install/add/ci/uninstall/remove/update/audit/outdated/view`; `cargo add/install/update`; `winget`, `choco` | 0.3 % |
| `web` | `curl`, `wget`, `Invoke-WebRequest`, `Invoke-RestMethod`, `iwr`, `irm` | 0.6 % |
| `system` | `ps`, `kill`, `taskkill`, `sleep`, `Start-Sleep`, `docker`, `kubectl`, `ssh`, `Get-Process`, `Stop-Process`, `Start-Process`, `Get-NetTCPConnection`, `netstat`, `Get-CimInstance`, `which`, `where`, `Get-Command`, `Get-Date` | 3 % |
| `read` | `cat`, `head`, `tail`, `grep`, `rg`, `ls`, `find`, `wc`, `tree`, `diff`, `stat`, `du`, `jq`, `sort`, `awk`, `pwd`, `sed` without `-i`, `Get-Content`, `Get-ChildItem`, `Get-Item`, `Select-String`, `Test-Path`, `Resolve-Path` | 42 % |
| `edit` | `mkdir`, `rm`, `mv`, `cp`, `touch`, `ln`, `tar`, `unzip`, `tee`, `patch`, `sed -i`, `cat`/`echo`/`printf` with `>`, `New-Item`, `Remove-Item`, `Move-Item`, `Copy-Item`, `Rename-Item`, `Set-Content`, `Add-Content`, `Out-File` | 7 % |
| `run` | `node`, `python`, `py`, `tsx`, `deno`, `bun`, `npx`, `pwsh`, `bash`, `sh`, `cmd`, `dotnet`, `cargo`, `go`, `uv`, `java`, `ffmpeg`; `npm (run)/exec/start/dev`; `./…`, `&`, a script or `.exe` path | 16 % |
| `other` | Anything else | 7 % |

## Design

- **Record fields** (`core/types.ts`, all optional, absent = none): `format`, `promptId`,
  `auto: true`, `errors: Record<tool, Partial<Record<ErrorKind, number>>>`, `linesAdded`,
  `linesRemoved`, `commands: Partial<Record<CommandKind, number>>`, `interrupted: true`. A failure
  share divides `errors` by the results `context` counts per tool.
- **Coverage** (`core/quality.ts`): `QUALITY_FORMAT = 11`, `hasQualityFields(record)`. The scan
  stamps `format: SCAN_FORMAT` on each record it parses (10 until B87.1f: tests use literals).
  Decision (`docs/decisions.md`, "A record carries the scan format it was read with"): rejected,
  inferring coverage from the fields (an absent count reads 0 and unknown alike) and a date cutoff
  (transcripts vanish per file, not by date).
- **Turns.** `parsePromptLine(line)` (`core/transcript.ts`) reads a user line that holds no tool
  result: its raw `promptId`, whether it is an interruption, and its start: `user` for a typed
  prompt or slash command (`userTexts` non-null, not a notice, or `origin.kind: 'human'`), `auto`
  for a task notification or any other `origin.kind`; none for the rest (meta lines without an
  origin, such as the reminder after a compaction, compaction summaries, local-command output).
  A main transcript's scan state keeps `prompt` (`id`, `auto`) and `aliases` (raw id → turn id).
  A start line whose raw id differs from `prompt.id` opens a turn with that id; any other user
  line, tool results included, with an unknown raw id maps it to the current turn in `aliases`.
  A subagent's user lines carry the main thread's raw ids: they resolve through the `aliases` of
  `<project>/<session>.jsonl`, read before its subfolder in the same scan or stored by an earlier
  one, else stay raw. A line without `promptId` changes nothing. A turn's `auto` is read from its
  main-thread calls; subagent calls carry none (B84 counts prompts from main-thread calls).
- **Results** (`parseToolResults`): per result, `error?: ErrorKind` (when `is_error`) and, on a
  line with exactly one result, `linesAdded`/`linesRemoved` from an object `toolUseResult`
  (`structuredPatch` hunk lines, or the `content` of `type: 'create'`); `permissionDecision` and
  `toolDenialKind` count only on such a line. The scan applies them as it applies `context`.
- **Commands** (`parseTranscriptLine`): counted per `tool_use` block like `tools`.
- **Interruptions**: a main transcript's state keeps `last`, the key of its last main-thread call;
  an interruption line sets `interrupted` on that record when its turn is the line's (a line
  without `promptId` uses the current turn).
- **Persistence**, in `scan.ts` and `mergeRecord`: every record the scan changes (a result's
  error or lines, `interrupted`) adds its month to `changedMonths`; `ownRecord` copies `errors`
  two levels deep as it copies `context`; a read from the start resets `errors` and the line
  counts as it resets `context` (`fresh`). `mergeRecord` keeps the stored `promptId` and `auto`
  (else the new copy's), the higher `format`, adds `commands` like `tools`, carries `errors`, the
  line counts and `interrupted` like `context`, and counts all of them in its unchanged check.
- **Size**: about 60 bytes more per call (mostly `promptId`), about 10 % of today's files.
- **Bump last** (B87.1f): `SCAN_FORMAT` 10 → 11 after every other edit and passing tests; a test
  holds `QUALITY_FORMAT <= SCAN_FORMAT`.
- **Docs**: README's Privacy row for transcripts adds failed tool calls and their kind,
  interruptions, lines changed, shell command kinds and prompt ids, and says error texts, commands
  and diffs are read but never kept; `stored-data.md` (`messages-YYYY-MM.jsonl` row, "What is
  never stored"); the `AGENTS.md` data-dir invariant gains "error texts, commands or diffs" on its
  existing lines (199 of 200); `CHANGELOG.md`: "The collector also records which tool calls fail
  and why, interruptions, lines changed and the kind of shell commands, as counts and labels only;
  its next run reads every transcript once more."

## Checklist

- [x] **B87.1a** Turns and coverage: the `RawEntry` fields `promptId`, `origin`; `types.ts`
  `format`, `promptId`, `auto`; `core/quality.ts` (`QUALITY_FORMAT`, `hasQualityFields`);
  `parsePromptLine`; `ScanState` gains `prompt`, `aliases`; `scan.ts` and `mergeRecord`; the
  decision. Tests: AC1, AC2 (script), AC9's turn part. Visible after: nothing: no view reads it
  yet. Needs you: nothing.
- [x] **B87.1b** Tool errors: `ErrorKind`, `errorKind`, `parseToolResults`'s `error` (`RawEntry`
  gains `permissionDecision`, `toolDenialKind`; `RawBlock` `is_error`), `errors`, `ownRecord`.
  Tests: AC3, AC6 (script), AC8, AC9. Visible after: nothing. Needs you: nothing.
- [x] **B87.1c** Lines changed from `toolUseResult`. Tests: AC4, AC8, AC9. Visible after:
  nothing. Needs you: nothing.
- [x] **B87.1d** Command kinds: `CommandKind`, `commandKind`, `commands`. Tests: AC5, AC6
  (script), AC8, AC9. Visible after: nothing. Needs you: nothing.
- [x] **B87.1e** Interruptions: `last`, `interrupted`. Tests: AC7, AC9. Visible after: nothing.
  Needs you: nothing.
- [x] **B87.1f** Docs and bump: the docs above; on a scratchpad copy of the data dir with
  `endpointEnabled` false, `npm run collect` with the bump (AC10), then delete the copy;
  `SCAN_FORMAT = 11` as the last edit; the `QUALITY_FORMAT` test. Verify: lint, test, build.
  Visible after: nothing on screen; the next collector run re-reads every transcript once. Needs
  you: after your review, `npm run docker:up`: once a host run (`npm run dev`) has re-read your
  data dir, the Docker dashboard's older collector stops with "written by a newer version" until
  it is rebuilt (at the end). Finishing the step (on "finish"): tick B87.1 in the parent, delete
  it from `docs/roadmap.md`, cut the scan fields from B87's backlog line (the views stay for
  B87.2), delete this plan.
