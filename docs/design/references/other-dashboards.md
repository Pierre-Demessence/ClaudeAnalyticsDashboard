# Other Claude Code dashboards

What six other local dashboards for Claude Code show, as a pool of ideas. Gathered on
2026-12-19 from each repository's default branch (README plus the UI and metric code); refresh or
trim it when it goes stale. `docs/design/research/expansion.md` draws the recommendations from it.

Session management (launching or stopping agents, kanban, task lists, config editors, skill
stores, cloud accounts) is left out.

## Sources

| Tag | Repository | In short |
| --- | --- | --- |
| TT | [xiufengsun/TokenTracker](https://github.com/xiufengsun/TokenTracker) | 49 coding tools, token-first; menu bar, widgets, Wrapped, achievements, plan limits with pace |
| CL | [foyzulkarim/claude-lens](https://github.com/foyzulkarim/claude-lens) | Claude Code only; measure × dimension query engine, cache forensics, session report cards, optional statusline capture |
| TD | [nateherkai/token-dashboard](https://github.com/nateherkai/token-dashboard) | Small Python dashboard; tokens per day/project/model, expensive prompts, rule-based tips |
| AM | [hoangsonww/Claude-Code-Agent-Monitor](https://github.com/hoangsonww/Claude-Code-Agent-Monitor) | Half session control (out of scope); hooks-based observability, workflow and subagent analytics, alerts |
| SN | [chiphuyen/sniffly](https://github.com/chiphuyen/sniffly) | Per-project dashboard; error taxonomy, interruption rate, steps per prompt, share gallery |
| CU | [phuryn/claude-usage](https://github.com/phuryn/claude-usage) | Python dashboard plus VS Code panel; tokens and cost per day, cache hit trend, hourly profile, subagent dispatches |

`[content]` marks an idea that needs text the collector never stores (prompt text, tool inputs,
file paths, commands); it may still work if the text is reduced to a label or count at scan time.

## Token basics

- Headline cards: sessions, prompts, input, output, cache read, cache write, total tokens, each with a delta vs the previous equal period, a sparkline and a drill link (CL, TD, CU).
- Tokens per day stacked by type; cache reads on a separate chart since they are about 100× larger (TD, CU).
- Tokens per project, top N, input vs output (TD, CU). Project detail: active days, average per active day, cache hit rate, share of total, daily chart, token mix (TT).
- Tokens by model as a share donut (TD, CU, TT); model mix over time as a stacked area (CL).
- Per git branch within a project (CU, CL).
- One standard chart with toggles: $ / tokens / calls, hour / day / week / month, previous-period ghost line, 7-day moving average, a "trending up N%" sentence (first half vs second half) (CL).
- Daily table: date, total, input, output, cached, reasoning, conversations; sortable, CSV (TT).
- Rolling 7-day and 30-day totals, average per active day, first tracked date (TT).
- Reasoning tokens as their own type (TT).
- Compact numbers with the exact value on hover or click (TT, TD).

## Time patterns

- Year calendar heatmap of tokens or $ per day, GitHub style (TT, CL); a 3D skyline variant (TT).
- Hour × weekday grid, 7×24 (CL).
- Average day: prompts and output per hour averaged over the range's days, local or UTC, with Anthropic's peak hours shaded (CU).
- Cost by weekday (AM); peak hour and busiest weekday (TT).
- Current and longest streak of active days (TT).
- Session timeline (Gantt) showing parallel sessions (CL); peak and average concurrent sessions (AM).
- Records, all-time: most expensive day, session and prompt, longest session, biggest cache saving (CL); top 10 days (TT).

## Prompts and sessions

- Most expensive prompts, ranked, with the prompt text (TD) `[content]`.
- Sessions table: title, project, models, branch, entrypoint, Claude Code version, duration, prompts, tokens, cost, cache %; search, filters, group by day or project (CL, CU, TT). Subagents nested under their parent with own / subagent / combined tokens (TT).
- Session detail: per-prompt cost bars split main vs subagent, cumulative line, context % trace, compaction markers (CL); turn-by-turn table (TD).
- Prompt detail: API-call waterfall (CL).
- "vs your median" badge and percentile rank for a session and a prompt (CL).
- Compare 2–3 sessions side by side (CL).
- Distribution of sessions or prompts: histogram, p50/p90/p99, Pareto share of the top 10% (CL).
- Scatter with regression line: $ × duration, tokens × prompts, cache % × $ (CL); duration × agents × tokens (AM).
- Full-text search over every prompt, jumping to the turn (CL) `[content]`.
- Raw transcript viewer and message browser (SN, AM) `[content]`.
- Manual tags on sessions, usable as filters (CL).
- Transcript size on disk per session (TT); copy the `claude --resume <id>` command (TT).

## Tools, skills, subagents, MCP

- Top tools by calls (all six); uses per prompt over time for the top tools (SN).
- Tool categories: file ops, search, execution, web, planning, agent, skill, `MCP: <server>` (TT).
- Bash drill-down by kind (build, test, git, install, …), executable and signature such as `npm test` (TT) `[content]`.
- Share of tool calls that are search (Grep, Glob, `ls`/`rg`/`find` in Bash) (SN).
- Tool-to-tool transition Sankey (Read → Edit → Bash) (AM).
- Skills: invocations, sessions, last used, cost of the invoking turns, SKILL.md size, installed but never used (TD, TT).
- Subagents: tokens by type, a per-dispatch table (duration, tool uses, status, tokens, cost), an auto-compact bucket (CU); success rate per type, main model → subagent model flow (AM); outlier runs (TD).
- Recurring subagent sequences with a "make it a skill" suggestion (AM).
- Context composition: tool-result size by originating tool (CL); alert on results over 50k tokens (TD).
- Most-read and most-edited files, most-repeated commands (TD) `[content]`.

## Cache

- Cache hit rate as a card and a daily line, per project and per model (CU, CL, TT).
- Share of cost spent on cache writes (CU).
- 5-minute vs 1-hour cache writes, priced apart (TD, CU, CL, AM).
- Cache leverage: cache read ÷ (input + cache write), shown as "N.Nx" (CL).
- Cache hygiene (CL): each large cache write classified as first call, model switch, compaction, TTL lapse (idle gap) or unexplained, priced in $; net cache benefit per session (can go negative); an A–F grade per session.
- One "biggest lever this week" card: the single largest waste event with a link (CL).

## Context and compaction

- Baseline weight trend: the first cache write per session over time, a proxy for CLAUDE.md, MCP and system-prompt growth (CL).
- Fixed-context estimate from CLAUDE.md, AGENTS.md, SKILL.md files and MCP config, with low / medium / high thresholds (TT).
- A historical `/context`: system prompt, messages, tools, MCP, agents, reasoning, skills over a range (TT).
- Compactions: count, prompts per full context, histogram of sessions by compaction count, tokens freed (SN, AM).
- Context % per prompt and context-growth curves per session (CL).
- Token funnel: output is about 1% of the tokens sent (CL).

## Quality and friction

- Tool errors in 16 regex categories (file not read, string to replace not found, timeout, permission denied, command not found, …), a donut plus error rate over time (SN).
- Interruption rate, overall and per day (SN).
- Steps and tools per prompt, longest chain, distribution of tools per prompt, prompt length over time (SN).
- Session report card with evidence links (CL): edit without a later command, the same command failing 3+ times, edit to an unread file, oversized tool results, CLAUDE.md missing or bloated; a letter grade.
- Edit efficiency: first-pass rate, retries (the same prompt fingerprint again), cost per edit (TT).
- Rule-based tips, dismissable for 14 days (TD): low cache hit per project, the same file read 10+ times, the same command run 15+ times, Opus turns with small outputs and the Sonnet saving, tool bloat, subagent outliers.
- Anomaly feed: a prompt costing more than N× the user's median (CL).

## Outcomes

- Git commits attributed to the one session overlapping them; cost per merged PR; best-value model (TT).
- Lines added and removed; $ per 1,000 lines (CL, from the statusline).

## Models, versions, speed

- Model efficiency: output per $, cache %, tokens per prompt, $ per prompt (CL).
- Claude Code version before/after: the last two versions side by side (CL).
- Entrypoint split: CLI, IDE, SDK (CL).
- Speed: output tokens per second, time to first response, latency p50/p90 per model (TT, CL).
- Savings decomposition: cache discount plus cheaper-model routing against "all Opus, uncached" (CL).
- Fast mode, data residency and web search requests priced (AM, CL).

## Budget and limits

- Monthly budget with a burn-rate projection and the day it is crossed (CL).
- Limit bars with an even-pace marker, "runs out in ~3h", one predictive notification per window (TT).
- Model-scoped weekly windows and extra usage (TT); rolling 5-hour and 7-day token windows without the endpoint (CL).
- A toast when a limit resets after being near it (TT).
- Display currency with live rates (TT).
- Provenance per $ figure: reported, estimated, mixed, unpriced; an unknown price shows as unknown, never $0 (TT, AM, CL).

## Fun and sharing

- Share image: heatmap, top model, streak, lines like "73% loyal to Opus" (TT).
- Year in review with persona awards (night owl, deep thinker, …), tool × model flow, top days (TT).
- Achievements: 15 tracks, bronze to diamond (TT).
- "Books you could have written" from the text typed (SN).
- An auto-written insight sentence under the trend chart (TT).
- ZIP export of chart PNGs plus a PDF (SN); public share link and gallery (SN); leaderboard (TT).

## Navigation and comfort

- Filter bar: project, model, branch, host as multi-select chips, all in the URL; saved views (CL).
- An Explore page: any measure × dimension × grain × chart type (CL).
- A data-table alternative for every chart (CL); CSV on every table (CU, SN, CL, TT).
- Collapsible cards that stay collapsed (CU); drag-to-reorder cards (TT).
- Command palette (AM, TT).
- A "what do these numbers mean?" glossary (TD); "explain this metric" with value bands (AM).
- Live refresh without reload (TD, CL, AM).
- A hotkey that blurs names and text for screenshots (TD).
- Data health page: duplicates removed, unreadable lines, unpriced models (CL).

## Outside the page

- Menu bar with two chosen readouts; desktop widgets for heatmap, top models, limits (TT).
- VS Code side panel (CU, AM).
- Terminal commands `today`, `week`, `stats` (TD, CU, AM).
- Alerts to Slack, Discord or webhooks, browser push, sounds (AM).
- Several machines: over SSH (AM), or labelled scan roots as a host dimension (CL, TT devices).
- Other tools in one view: Codex (CU, AM, TT), Cursor (AM), 49 tools (TT).
- Claude service status, and an exit-IP check (TT).

## Data sources others use

- A statusline add-on writing sidecar files: real cost, lines added and removed, API duration, true context % (CL).
- Hooks for live active / waiting state (TT, AM).
- Transcript fields CL lists as untapped: `pr-link`, permission mode, `system/turn_duration`, `compactMetadata` (trigger, tokens before and after), `toolUseResult.structuredPatch` (edit diffs), `away_summary`.
- `tool_result.is_error`, interruption markers, `stop_reason`, `server_tool_use` counts, `promptId` / `parentUuid` to group calls by prompt (SN, TD, CL, AM).
