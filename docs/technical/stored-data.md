# Stored data

The collector keeps the user's history in the data dir, `~/.claude-code-analytics/`
(or `CCA_DATA_DIR`). It stores numbers and metadata about each conversation, never
what was said beyond a title. The rules (never wipe it, never store content, tests use a temp
`CCA_DATA_DIR`) are in `AGENTS.md`; the README's "Privacy" table lists what the
collector reads.

## What each file holds

| File | Holds |
| --- | --- |
| `messages-YYYY-MM.jsonl` | One file per month. Per message: token counts and session metadata (`sessionId`, `cwd`, `gitBranch`, …); tool names with call counts and the character count of their inputs; the size of each tool's results (characters and screenshots); the skill or slash command name; the subagent's id and type (the type from its `.meta.json`). The quality fields, counts and labels only: `format` (the scan format the call was read with; a call without it was read before these fields existed), `promptId` and `auto` (the turn the call belongs to, and whether Claude Code started it), `errors` (per tool, the failed results by kind: `rejected`, `blocked`, `failed`, `invalid`, `missing`, `timeout`, `other`), `linesAdded` and `linesRemoved` (from the edits' patches), `commands` (per kind of shell command: `git`, `test`, `check`, `build`, `install`, `web`, `system`, `read`, `edit`, `run`, `other`) and `interrupted`. |
| `sessions.json` | Conversation titles, per session, with their source: `custom` (`claude --name` or `/rename`), `ai` (Claude Code's own; also any title stored without a source) or `prompt` (the first line of the first prompt, cut to 80 characters). |
| `events.jsonl` | Rate-limit hits, overloads and compactions: their times and limit types. |
| `snapshots.jsonl` | The plan-limit readings, from the usage endpoint or typed in by hand. |
| `status.json` | The last collector run, and `subscriptionStartedAt`: the one field taken from `~/.claude.json` (`oauthAccount.subscriptionCreatedAt`). |
| `settings.json` | The dashboard's settings, such as `endpointEnabled` and `updateCheck` (the daily npm version check; on when absent). |
| `scan-state.json` | What the scan has read of each transcript, and the scan format. |
| `server.json` | The port of the npm server started last, for the taskbar widget (`docs/technical/widget.md`). A container never writes it. |
| `deleted-readings.jsonl` | The manual readings deleted from the dashboard. Keep it. |
| `backup-format-<n>/` | The message files from before a scan-format re-read. Keep it. |

## What is never stored

- Message content, tool inputs and tool results themselves; a prompt-sourced title in
  `sessions.json` is the one exception.
- Error texts, shell commands and diffs: the scan reads each to derive a label or a count and
  keeps only that.
- A subagent's description, and the text of rate-limit and overload events.
- The account's email or ids from `~/.claude.json`.
- The OAuth token.

## Re-reading every transcript

`SCAN_FORMAT` (`src/collector/store.ts`) is the version of the message files. When
`scan-state.json` holds an older one, the next run copies the message files to
`backup-format-<old version>/` and re-reads every transcript once. When it holds a newer one, the
run stops with a `lastError` instead: writing the older format back would make the newer collector
re-read everything again. `AGENTS.md` says when to bump it.

`scan-state.json` keys each transcript by its path under `~/.claude/projects` written with `/` on
every OS, so the Docker container and a collector on Windows share one data dir; `\` keys a Windows
collector stored earlier are converted when the file is read.
