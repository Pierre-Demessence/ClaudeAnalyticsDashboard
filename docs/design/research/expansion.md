# Expanding the dashboard beyond limits and cost

The dashboard answers "will I last the week, am I on the right plan" well, and says most things in
dollars. People who use Claude Code think in tokens, and expect a general usage dashboard: tokens
per day, per project, per model, per conversation, how they work and where it goes wrong. This doc
compares the dashboard with six others (`docs/design/references/other-dashboards.md`) and
recommends how to grow it. Once decided, the result goes to `docs/roadmap.md` and the backlog, and
this doc is deleted.

## What the others share

- **Tokens first.** Five of six lead with input, output, cache read and cache write per day, per
  project and per model; dollars are one card or a section. Only TokenTracker reads plan limits.
- **The conversation is the unit people browse:** a sortable, searchable table of conversations
  and a detail page per conversation, down to each prompt.
- **A layer of judgement on top of the numbers:** tips, anomalies, grades, error categories,
  "biggest lever". The numbers alone do not say what to change.
- **Filters that follow the user:** project, model and branch chips kept in the URL, on every view.

## Where this dashboard stands

Already there, mostly in dollars: daily cost by model, hour × weekday heatmap (cost), cost by
project, branch, skill and conversation, output by tool and effort, context growth by tool, cache
efficiency, cost per message, subagents by type, 5-hour windows, weeks, plans, forecasts. Unique
to it: limit forecasts and calibration, plan fit, the what-if without the limit, the taskbar widget.

Stored per message already (`UsageRecord`, `src/core/types.ts`), so most token views need no new
collection: all token kinds (5-minute and 1-hour cache writes, thinking), model, session, project,
`cwd`, branch, entrypoint, Claude Code version, effort, fast mode, sidechain and subagent type,
skill or slash command, tool call counts, input sizes and result sizes, compactions, rate-limit
hits and overloads, conversation titles.

Not stored: tool errors, interruptions, which prompt a call belongs to (`promptId`), lines changed,
stop reason, web search counts, and anything derived from text (command kinds, file paths).

## Recommendations

In order. Each group is a candidate milestone; the first two need no new data.

1. **Tokens as a first-class unit.** A unit switch (tokens / $) on every history tab, tokens by
   default outside the limit views, which stay in % and $. Headline cards with input, output,
   cache read, cache write, sessions, prompts, each with a delta and sparkline (covers B8). Tokens
   per day stacked by type, per project, per model, per branch, per entrypoint and per Claude Code
   version. A year calendar heatmap, streaks and records. A filter bar (project, model, branch) in
   the URL on every history tab, and CSV export (B10).
2. **Conversations and projects as pages.** A conversation explorer (title, project, branch,
   models, duration, tokens, cost, cache %, subagents; search over titles, sort, filters) and a
   conversation page: tokens per call over time, main vs subagents, compactions, tools, cache.
   A project page (B2) built from the same parts. "vs your median" badges and a distribution
   (p50/p90, top 10% share).
3. **Insights.** Cache forensics (each large cache write classified: first call, model switch,
   compaction, idle expiry, unexplained; its cost; a grade), the baseline weight trend (first cache
   write per conversation, i.e. CLAUDE.md and MCP growth), an anomaly feed (a call or conversation
   far above the user's median), savings decomposition (cache and model choice vs all-Opus
   uncached), and a few rule-based tips (Opus for small answers, low cache project, oversized
   tool results). Overloads (B29) fit here.
4. **Quality and friction, with new scan fields.** Tool error count per tool and error category,
   interruptions, prompts (grouping calls by `promptId`: steps and tools per prompt), lines added
   and removed from edit diffs, Bash command kind (build, test, git, install). Each is reduced to a
   flag, a count or a label at scan time, so no text is stored. Needs a `SCAN_FORMAT` bump and a
   Privacy table update.
5. **Sharing and fun.** A share image (heatmap, totals, top model, streak) that respects Hide
   names, a year in review, achievements. Cheap once groups 1 and 2 exist.
6. **Smaller extras, any time:** terminal `today` / `week` commands, speed per model (tokens per
   second), time to first response, a glossary of the token kinds, a hotkey for Hide names.

Not recommended now: other tools (Codex, Cursor), several machines, webhooks and push alerts, a
public gallery or leaderboard, an Explore pivot builder. Each is a large scope for few users of
this dashboard.

Enabler: groups 1 and 2 add many cuts of the same records. One generic range query (measures ×
dimensions × grain, as claude-lens does) behind `GET /api/range` keeps each new card small; it
touches B73 (summary build cost), which should land first or with it.

Navigation: seven tabs organized around limits will not hold these views. Groups 1 and 2 need a
new tab layout, for example Limits (Overview, Weeks, Plans, Calibration) and Usage (Tokens,
Projects, Conversations, Tools, Cache); 3–4 Claude Design options are worth it before planning,
since it changes what sits where for every screen.

## Open questions

Next question ID: Q5

- Q1 Which unit leads the history tabs: tokens (recommended, matching what users expect and the
  other dashboards) or dollars (today), with a switch either way?
- Q2 May the scan derive labels and counts from text it reads but does not keep (error category,
  interruption, command kind, lines changed, repeated-file counts via hashes)? Recommended: yes;
  the stored data stays metadata, and the Privacy table and `stored-data.md` list each new field.
- Q3 Is the order of the recommendation groups right, and which are out?
- Q4 Does the navigation change go through Claude Design options first (recommended) or straight
  into a plan?
