# Backlog

Next ID: B98

Everything not done yet. One line per item; delete an item in the same commit
that completes it. Sections say what kind of work an item is; `docs/roadmap.md`
orders the ones that are scheduled.

Each item starts with a `B<n>` ID taken from the `Next ID:` line above, which is then
incremented. IDs are never reused or renumbered, so a deleted item leaves a gap. Add
a `file:line` pointer where it helps.

## Bugs

Something that exists and shows a wrong number or fails.

- B23 `[widget]` The taskbar widget docks only into a bottom taskbar on the primary monitor (`dock`, `widget/src/dock.rs`: `x` comes from the tray's left edge, the height from the whole taskbar). A side or top taskbar would clip it; fall back to a floating window near the tray, and dock into each monitor's secondary taskbar.
- B43 `subscriptionStartedAt` (the billing day) is read from `~/.claude.json` only by host runs (`npm run dev`, `collect`, a host `npm run dashboard`): the container cannot see that file and the hook runs the collector there, so a Docker-only setup keeps the stored value or none (`readSubscriptionStart`, `src/collector/account.ts`). Mounting the file read-only would fix it, but Claude Code replaces it by rename, which a single-file bind mount may not follow, and it holds the email and account ids.
- B94 `/api/range` on a large data dir can answer 500 ("number N is not iterable") or end the server with a V8 fatal error inside `splitOutput` (`src/core/outputSplit.ts`). Seen with `vite` on Node 24.21.0 and about 209,000 calls: the 500 once in normal use, the crash during some 25 rounds of concurrent range and refresh requests. A fault of V8's compiled code is the likely cause, not confirmed: try `node --no-maglev` and another Node version.
- B95 `[forecast]` The % per dollar ignores Anthropic's usage offers (2× usage from 2026-12-21 to 2027-01-04), so forecasts, plan advice and the drift alert go wrong during and after one, and Opus 5.6 and Sonnet 5.6 are priced as Opus 5 and Sonnet 5 (`PRICES`, `src/core/pricing.ts`). Plan: `docs/plans/usage-offers.md`.
- B97 East of UTC, a day starts an hour off on the two clock change days of a year (Australia, New Zealand): `startOfDay` (`src/core/aggregate.ts`) takes the zone's offset at UTC midnight, which is after the change, so a range or a day that starts or ends there gains or loses an hour of calls.

## Features

New capabilities.

- B1 `[multi-account]` Support several Claude accounts (e.g. a second Pro used when the first is limited). Not needed yet; brainstormed for when it is. Today everything assumes one: one `.credentials.json` read (`readCredentials`, `src/collector/endpoint.ts`), snapshots and records carry no account, so a second account's readings would interleave with the first and corrupt calibration and forecasts. Design: one account per config folder (`CLAUDE_CONFIG_DIR`, the documented way; log out/in in one folder mixes transcripts, which carry no account id). Key each folder by `organizationUuid` from its `.credentials.json` (field exists; that it differs between two accounts is unverified until a second account is logged in). Tag records and snapshots with it, with a one-time migration tagging existing data as account 1 (back up the data dir first; `SCAN_FORMAT` bump last). Dashboard: an account picker scoping readings, windows, forecast and the 5-hour sessions view. Pool calibration (and the 5-hour fit) across accounts of the same plan, never across plans; each point's cost must come from its own account's transcripts. Active pace is a property of the user and is probably pooled too. Open points: the second folder starts empty (global settings, plugins, skills, statusline must be copied or linked); the analytics hook must be installed in it and told which folder it runs for; the Docker container mounts only `~/.claude` and needs the second folder read-only; how the VS Code extension picks a config dir (how to set `CLAUDE_CONFIG_DIR` there) is unchecked and must be verified, since the extension is used daily.
- B2 `[forensics]` Project drill-down page: a project's sessions, weekly cost and cache health, reached from the Projects view's "By project".
- B3 claude.ai vs Claude Code split per week from `claudeCodeShare`, which today feeds the fit and shows only per reading (Calibration tab, `ReadingsCard.tsx`). Design board: `Split.dc.html`.
- B79 The taskbar widget shows neither its version nor that a newer one is out (`widget/`); the dashboard shows both.
- B84 `[usage]` Tokens as the lead unit of the history tabs (decisions: "History tabs lead with tokens"): a Tokens | API $ switch, tokens by default; headline cards (input, output, cache read, cache write, conversations, prompts) with a change vs the previous period and a sparkline (with B8); tokens per day by kind, per project, model, branch, entrypoint and Claude Code version; a year calendar heatmap, streaks and records; a project / model / branch filter bar kept in the hash's query on every history tab; CSV export (B10); on the phone, a Filters button opening a sheet, Summary's This week tiles in tokens (canvas "Usage layout (B83)", frame Summary) and Browse's Tokens and Activity values.
- B85 `[usage]` Conversation explorer and conversation page: a table of every conversation (title, project, branch, models, duration, tokens, cost, cache %, subagents) searchable by title, sortable and filtered; a page per conversation with tokens per call over time, main agent vs subagents, compactions, tools and cache; "vs your usual" badges and the spread of conversations (median, p90, share of the top 10 %). The project page (B2) reuses its parts. A row that opens a page is one link (whole row, `--hover`, a chevron), the page has a back link to its list and its menu item stays highlighted. On the phone, Summary's Recent conversations, Browse's search of projects and conversations, and Browse's Projects count.
- B86 `[usage]` Insights: each large cache write classified (first call, model switch, compaction, idle expiry, unexplained) with its cost and a grade per conversation; the baseline weight trend (first cache write per conversation, i.e. CLAUDE.md, MCP and system prompt growth); a feed of calls and conversations far above the user's median; savings from the cache and from cheaper models against all-Opus uncached; rule-based tips (Opus for small answers, a project with a low cache hit rate, oversized tool results). With B29 and B6. On the phone, Summary's Biggest lever card and Browse's Insights value (the number of tips).
- B87 `[usage]` Quality fields derived at scan time, stored as flags, counts or labels only (decisions: "The scan derives labels from text it does not keep"): tool errors per tool and their category, interruptions, the prompt each call belongs to (`promptId`: steps and tools per prompt), lines added and removed from edit diffs, the kind of a Bash command (build, test, git, install); then their views. Updates the README's Privacy table, `stored-data.md` and the data-dir invariant in `AGENTS.md`; `SCAN_FORMAT` bump last. Browse's Tools value (the share of failed tool calls).
- B88 `[usage]` Sharing: a share image (heatmap, totals, top model, streak) that applies Hide names, a year in review, achievements.
- B89 `[usage]` Small usage extras: terminal `today` / `week` commands, output tokens per second and time to first response per model, a glossary of the token kinds, a keyboard shortcut for Hide names.

## Enhancements

Improvements to something that exists.

### Costs and Tokens

- B91 Show stored records as "Calls", never "Messages" (decisions: "A stored record is shown as a call, not a message"): the This week tile (`ThisWeekCard.tsx:38`), the Messages columns (`CostCards.tsx:183`, `Sessions.tsx:265`) and their tips, "Cost per message" (`MessageCostCard.tsx:23`), "No messages this week yet" and "Messages imported" (`CollectionFacts.tsx:36`).
- B93 Retake the README's `tokens-*` and `activity-*` pictures from the maintainer's own data (they show a generated sample), once B84 has changed Tokens and Activity.
- B6 `[forensics]` Carrying cost per tool ("where input goes"). Every API call is billed for the whole context, so a tool's input cost is an attribution, not a measurement: assume each result stays in the context for the rest of the conversation, so cost = tokens added × later turns × cache-read price, cut short by compaction. A dollar figure per tool, but a model, not an observation. The sizes per result are stored (`UsageRecord.context`, shown in "Where context grows"); the later turns and compactions are not tied to a result yet.

### History ranges

- B8 Compare two periods side by side, or show deltas against the previous period.
- B9 Ranges on the Calibration tab (drift beyond 12 weeks) and on Model ratios.
- B10 Export a range (CSV).

### Forecast

- B12 `[forecast]` Say which limit binds first (5-hour or weekly) and show a probability of hitting each.
- B29 `[forensics]` Server overloads are stored (`events.jsonl`) but not shown anywhere.
- B30 `[forecast]` Correct the API cost per model in the % per dollar fits with Claude Code's credit table (`tengu_amber_tally` in `~/.claude.json`, credits per million tokens per model): a factor on each message's API cost, the model's credits per output dollar over the table's common rate (166.67, that of Haiku 4.5, Sonnet 4.6 and every Fable), and 1 for a model not in the table, so API prices stay the fallback. The table is copied into the code by hand: the collector must not read that file (it holds the email and account ids), and its values change between releases (Opus 5.5 : Sonnet 5.5 went from 1833 : 1250 to 1867 : 1283), so the API-price model stays a backtest option to check each copy. On the maintainer's data (Sonnet 5.5 and Opus 5.5, half the cost each), counting Opus at 1.46× Sonnet per token instead of 2×, every token kind at its API share, cut the ratio backtest's 24-hour error from 0.91 to 0.59 pts and the 5-hour windows off the usual % per $ by over 15 % from 11 to 3 of 111; output or input + output alone did worse than API prices, and the forecast backtest barely moved. Open: the table's units do not match the 5-hour limit (a Max 5x window holds about 14,600 credits, not its 50,000), and only the Opus:Sonnet weight is tested.
- B75 `[forecast]` The weekly forecast misses low on weeks that speed up towards their end (`forecastWindow`, `src/core/forecast.ts`): on the maintainer's data it runs about 9 points under on days 4 and 5 (`npm run backtest:shared -- --steps`), flat pace and active hours alike, and not on the friend's. Which % per dollar the week should use is open with it: the pooled one scores the friend's forecast better and the week's own the friend's next readings (decisions: "Weekly forecast: the week's own ratio and pace").
- B82 `[forensics]` Run the limit-hit check on friends' data: `npm run backtest:shared` does not pass `--hits` (`scripts/share-backtest.ts`). Their windows that hit the 5-hour limit, by plan and model mix, would test the per-model weights (B33, B71) and the 5× between plans on more than the maintainer's 15 windows.

### Weeks

### Plans and what-if

- B21 The current week's pace without the limit on the Overview, next to the forecast (which predicts the real, capped % at reset).

### Taskbar widget

## Waiting for data

Blocked until more history exists, so the result can be judged. Sub-sections are
ordered by how many completed weeks of data the item needs; the week counts are
estimates of when the result becomes judgeable, not limits in the code. An item
moves to its kind's section once the data it waits for exists.

### 3 weeks

- B69 `[forecast]` Check with the ratio backtest (`npm run backtest -- --ratios`) whether the fit gains from the endpoint's one-decimal percentages, once 3 weeks of them are stored (from 2026-12-06): whole readings are rounded up, about half a point high on average, which biases the % per dollar upward, most at low % (a week's first readings). Older and manual readings keep their whole numbers.
- B71 `[forecast]` Check whether the Fable cap explains weeks of one plan disagreeing on the % per dollar (`fitRatio`, `src/core/calibration.ts`): compare the weeks' fit with the share of their cost on Fable, once the readings hold caps for a few weeks (stored from 2026-12-06). One Max 5-hour window, 89 % on Fable, hit the limit at $81 after 36 minutes, against $119–126 for the Sonnet-heavy ones (`npm run backtest -- --hits`): a Fable dollar about 1.5× as heavy, on one window.

### 6 weeks

### 12 weeks

- B32 A model of how pace responds to the room left, to replace the fixed 90% pressure point. The user steers pace toward an even share of the room all week, by feel rather than by calculation: a heavy day is followed by slower days (and rest), a light one by faster days. Near the reset, room left is pushed to 100% on purpose (more projects in parallel, higher effort), mostly in the last day. So the pull runs both ways and all week, not only as a slow-down near the limit. Needs many weeks to tell this steering from a quiet week.
- B33 `[forecast]` A per-family weekly calibration (% per dollar by model family) instead of assuming limits scale with API price, once enough weeks with different mixes exist to tell model mix from a change in the limits. Two weeks of one plan measured 0.028 and 0.099 % per $; the current week's own fit covers it meanwhile. Both figures price Sonnet 5.5 cache reads at twice the list price: re-measure them before reading the gap as the model mix. B30's credit table already gives a weight per model: measure the family fits against it. The limit-hit check (`npm run backtest -- --hits`) shows the mix on the 5-hour limit: Pro windows at High effort hit at $31 all on Opus and at $23–25 at about 70 % Sonnet (a Sonnet dollar about 1.4× an Opus dollar, as B30's table says), Max ones at $119–126 at about 70 % Sonnet, and one plan's calibration reads 65 to 141 % at its hits. Like for like, Max holds about 5× Pro's dollars, on 3 Pro and 2 Max windows.
- B34 `[forecast]` Pace by effort level and fast mode (`UsageRecord.effort`, `speed`), once the per-model pace shows how much the model alone explains.

### Needs a second plan

### No week count (waits for an event)

- B31 `[forecast]` Check whether effort changes the limit per API dollar, once a week mixes Medium and High effort. Seen on 2026-10-19: the first High-effort week (from 2026-10-14) used 40.7% of the weekly limit per $100 against 35.2 and 33.5 on Medium. 5-hour windows agree (median 325 vs 285 % per $100, 5 vs 19 windows). All High windows come after the Medium ones, so a limit change on 2026-10-14 cannot be ruled out; the maintainer's data has no week mixing both (from 2026-10-14 every week is 95% High or more), and its Medium weeks are all on Pro, its High ones on Max. The limit-hit check (`npm run backtest -- --hits`) is as confounded: mostly-Opus Pro windows hit at $32–41 on Medium (to 2026-10-13) and at $31 on High. These figures price Sonnet 5.5 cache reads at twice the list price: re-measure.
- B35 Convert between plans with the measured multipliers (Plans tab, "How far to trust the conversions") instead of the advertised ones; the same for the fit borrowed right after a plan change (`borrowedFit`, `src/core/summary.ts`). Waits for weeks that tell plan from effort: the maintainer's data has the 3 weeks on each plan the card needs (`MIN_DRIFT_WEEKS`), but its Pro weeks ran on Medium effort and its Max weeks on High, so the measured multiplier mixes both effects (B31).
- B38 Price the 4.5-generation models (Opus 4.5, Sonnet 4.5), with their long-prompt prices (`LONG_PROMPT_PRICES`, `src/core/pricing.ts`), if they show up in transcripts; they are flagged as unknown today.
- B39 Treat a `seven_day.resets_at` of null (if the endpoint ever returns it) as "no usage yet" rather than `bad-shape`.
- B40 Check whether a downgrade restarts the weekly usage as the Pro to Max upgrade did on 2026-10-26 (100% to 0%, same reset time); only that upgrade has been seen.
- B96 `[forecast]` Check whether Opus 5.6 and Sonnet 5.6 use more of the limit per API dollar than the 5.5 models. At list prices, two hours on them in the 2× offer used 5.3 % of the week per $100; half of the 8.8 % just before it would be 4.4 %. The offer started within hours of the switch, so only readings after it ends (2027-01-04) tell the two apart. The credit table (B30) may list the new models sooner.

## Technical debt

- B72 The dev server's memory climbed to 3.9 GB over 11 hours while it and the Docker container re-read every transcript at each run. Watch it for a few hours with both running; if it still climbs, find whether the record cache (`src/collector/recordCache.ts`) or kept summaries leak, or whether it is heap Node does not return.
- B92 A build on new data (a server start, a `SCAN_FORMAT` re-scan) still grows with the whole history, about 37 % of the build per year stored (a history range's, about 46 %): `npm run bench -- --extra-months 24` takes 0.95 s on 2M messages against 0.54 s on 204k, since `createRecordIndex` (`src/core/recordIndex.ts`) prices and parses every record once and a changed older month re-indexes everything. Kept and after-a-write builds grow about 4-7 % a year, a range's kept build about 10 % (noisy). Index per month file (a month's times and costs kept while its file is unchanged) if a start or a re-scan of a long history becomes slow.
