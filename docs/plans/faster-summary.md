# B51 Faster dashboard load

## Goal

Opening the dashboard shows its numbers in well under half a second instead of about
2 s, and each month of extra history slows it far less than today (about 0.5 s per
month of the maintainer's use now).

Measured on the maintainer's data (137,500 messages over 3 months, 80 MB of month
files): reading and parsing the month files takes about 0.35 s on the host (0.7 s in
the Docker container), `buildSummary` about 1.7 s. The build is spread over many steps
that each walk every stored message, most of them for views that show only the last
days or weeks: `buildActivity` 0.38 s, `fiveHourWindows` 0.24 s (computed twice, once
again inside `buildSessions`), `familyPaces` + `modelRatios` + `activeHourlyPace`
0.33 s, `aggregate` 0.2 s, `buildWeekHistory` 0.19 s, `sessionProjects` 0.11 s (built
four times). One pass that works out every message's time and cost takes 35 ms.

The slow Refresh (listing and stating transcripts in the collector) is B54, outside
this plan.

## Acceptance criteria

- AC1 WHEN the summary, the widget view and a history range are built from the same
  data at the same instant and time zone, THE SYSTEM SHALL return the same JSON as
  before this plan, byte for byte. Check: `npm run bench -- --now <iso> --out <file>`
  on the real data dir before the first item and after each item, files compared;
  the existing tests pass unchanged.
- AC2 WHEN `npm run bench` runs on the maintainer's data, THE SYSTEM SHALL build the
  summary in at most 300 ms (median of 5 runs, host). Check: bench output.
- AC3 WHEN `npm run bench -- --extra-months 12` adds a year of copied older history,
  THE SYSTEM SHALL build the summary in at most 1 s. Check: bench output (today's
  code takes several seconds).
- AC4 WHEN a request reaches the server and no month file changed since the previous
  request, THE SYSTEM SHALL answer from the messages it already holds, without reading
  the month files again. Check: unit test on the store cache.
- AC5 WHEN a month file changed (size or modification time) or appeared or vanished
  since the previous request, THE SYSTEM SHALL read that file again, and only that one.
  Check: unit test.
- AC6 WHEN several requests arrive while the messages are being loaded, THE SYSTEM
  SHALL load them once for all. Check: unit test.
- AC7 WHEN the dashboard opens with unchanged data, THE SYSTEM SHALL answer
  `/api/summary?collect=0` in at most 400 ms on the host. Check: timed fetch against
  `npm run dashboard` (second request).

## Design

- **Bench** (`src/collector/bench/cli.ts`, `npm run bench`), read-only like the
  backtest: loads the data dir, times load, `buildSummary`, `widgetView` and
  `buildRanged` (last 4 weeks), prints medians of 5 runs, and with `--out` writes the
  three results as JSON with a fixed `--now` and `--tz` (default UTC) for AC1.
  `--extra-months <n>` prepends copies of the stored messages shifted back by whole
  multiples of the stored span (keys suffixed) until `n` months are added.
- **Record index** (`core/recordIndex.ts`), built once in `prepareSummary` and
  returned in `PreparedSummary`: the records sorted by time, each one's time and cost
  in typed arrays, `between(from, to)` (binary search, a slice), `costBetween`
  (prefix sums; replaces `createCostIndex`), `sessionsTouching(from, to)` (every
  record of each session with a record in the range, for steps that follow a
  conversation from its start), and `projectOf` / `skillOf` built once
  (`sessionProjects`, `sessionSkills`).
- **Windowed steps read their window.** Each step bounded to a time span gets
  `between` or `sessionsTouching` of that span instead of all records: daily chart,
  daily costs, active paces and model ratios (28 days), breakdown and message costs
  (current week or range), heatmap and cache (their ranges; flush detection and
  outlier pauses on `sessionsTouching`, since a conversation's cache state runs from
  its start), sessions (7 days or range), week history (its shown weeks; the first
  message time comes from the index).
- **Full-history steps stay full, once each:** `fiveHourWindows` (a window's start
  depends on the chain of earlier windows), computed in `prepareSummary` and passed to
  `buildSessions` instead of recomputed; the weekly aggregate; Claude Code upgrades (the
  highest version so far); unknown models. These read the index's time and cost arrays
  rather than parsing dates and prices again.
- Steps keep their signatures where callers outside the summary (tests, backtest)
  pass plain records; a step that needs the index takes it as an optional input.
- **Server cache** (`collector/store.ts` or a small module beside it): keeps each
  month file's parsed records keyed by its size and modification time, reloads only
  changed, new or removed files, and shares one in-flight load between concurrent
  requests. `/summary`, `/widget`, `/range` and the POST routes all read through it.
  Collector runs keep reading the files themselves (B54).
  It holds about 105 MB for the maintainer's 137,500 messages, about 35 MB more per
  month at that pace; the server process today peaks at that much on every request
  anyway, then frees it.
- No stored format changes, no `SCAN_FORMAT` bump, no new dependency.

## Checklist

### B51.1 Bench

- [x] `npm run bench` as designed; `AGENTS.md` Commands and `CONTRIBUTING.md` scripts
  table list it. Run it on today's code and keep its `--out` file (scratchpad) as the
  AC1 reference, with the `--now` used.

Visible after: nothing: a developer tool.
Needs you: nothing.

### B51.2 Record index and shared work

- [x] `core/recordIndex.ts` with tests (sorting, `between` edges, `costBetween` equal
  to the old `createCostIndex` on the same records, `sessionsTouching`).
- [x] `prepareSummary`, `buildSummary` and `buildRanged` build it once; `sessionProjects`,
  `sessionSkills` and `fiveHourWindows` run once per build.
- [x] AC1 holds; bench times recorded in the commit message.

Visible after: the dashboard opens faster (roughly a third of the build gone).
Needs you: nothing.

### B51.3 Windowed steps

- [x] Each step listed under "Windowed steps" reads its slice; edge tests for a session
  that starts before its window and a message exactly on a window bound.
- [x] AC1, AC2 and AC3 hold; bench times in the commit message. `CHANGELOG.md`
  Unreleased: the dashboard opens faster.

Visible after: the dashboard's first numbers appear in about half a second.
Needs you: nothing.

### B51.4 Messages kept between requests

- [ ] The server cache as designed, with tests for AC4–AC6; `api.ts` reads through it.
- [ ] AC7 timed on `npm run dashboard`; `AGENTS.md` Layout line for the cache.

Visible after: the first numbers appear almost at once, the widget and history tabs
answer faster too.
Needs you: after `npm run docker:up`, open the dashboard and check the first summary
request in the browser's Network tab (at the end).
