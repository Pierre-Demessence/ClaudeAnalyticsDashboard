# B84 Tokens first, with B8, B10 and B93

Status: approved; B84a through B84i done. Finished, waiting for the user's review.

Step of `docs/plans/usage-views.md` (its Design: "Design per step", "One query", "Filters select
calls", "Hash", "Hide names"); answers its AC1–AC3, AC5–AC7 and AC9–AC12 for Tokens, Activity,
Summary and Browse.

## Goal

Tokens and Activity count usage in tokens, with a switch to API dollars and a Project, Model and
Branch filter kept in the address. Tokens gets headline tiles with their change against the
previous period, a CSV download and rankings by project, model, branch, client and version.
Activity gets a year calendar, streaks and records. The phone's Summary shows this week in tokens,
and Browse says how much and how steadily the user worked.

## Changes to the parent (approved with this plan)

- B84 puts the filter row and the unit on Tokens and Activity only; B85 adds them to Projects and
  Conversations, B86 to Insights, B87.2 to Tools (its line gains AC1). Until then the filters are
  carried between the views that read them, and the others have none in their hash.
- B84 answers parent AC6 and AC7 too (its line gains them).
- Decision "The server answers named usage queries" is updated (the endpoint takes the view); a
  decision "A change compares the same elapsed span" is added.

## Acceptance criteria

- AC1 Tokens and Activity match the boards chosen in B84a, side by side with their pictures, light
  and dark, at 1920 and 390 px, fit 1280 × 720 without a clipped control and leave the board's
  Share slot empty; Summary's This week and Browse's rows match theirs at 390 px (parent AC11).
  Check: screenshots beside the pictures, per item.
- AC2 Each Tokens tile (Input, Output, Cache read, Cache write, Conversations, Prompts) shows the
  range's sum, its change against the previous period (a Lucide arrow and a %) and a sparkline per
  day (per weekly window past 62 days), zero-filled to the range's end or today. No change shows
  for All time or when the previous period starts before the first stored call or has none. Check:
  `tokensData` tests on fixed rows.
- AC3 The previous period of a preset is the same preset one step back; of a custom range, the same
  number of days just before it. When the range includes now, both are cut to the time elapsed in
  the range: "This week" on its third day compares with the first three days of last week. Check:
  `range` tests.
- AC4 Prompts counts the distinct `promptId` of main-thread calls without `auto`; under a filter, a
  prompt counts when one of those calls matches. When at least 1 call in 100 of the range (or of
  the previous period) lacks the quality fields, Prompts shows "—" (or no change) (parent AC5).
  Check: `usageQuery` tests with typed, auto, subagent and uncovered calls; `tokensData` tests on
  each side of the limit.
- AC5 Tokens are input + output + cache read + cache write. With no unit in the hash, every tile,
  chart, ranking, the calendar and the hour grid are in tokens; API $ shows them at API prices,
  Conversations and Prompts stay counts, and Value for the price is in dollars either way (parent
  AC2). Summary and Browse are always in tokens. Check: a `Tokens` and an `Activity` test per unit.
- AC6 On Tokens and Activity: a desktop filter row (Project, Model, Branch) and the Tokens | API $
  switch, or on the phone a Filters button (with the count picked) opening a sheet. A filter
  changes every figure of both views; Value for the price is hidden while one is set (its figures
  are about the whole plan) (parent AC1). Check: a test per view that a filter changes its numbers.
- AC7 The filters and the unit live in the hash (`project=<key>`, `branch=<key>`, `model=<id>`,
  repeatable, at most 100 each; `unit=usd`), are restored by back, reload and a bookmark, and are
  carried by every link to Tokens and Activity (menu, Browse, phone bar). Choosing a range keeps
  them, and changing them keeps the range. Check: `tabs` and `history` tests.
- AC8 A filter's options are the range's values, unfiltered, by tokens; a branch shows its
  project's name beside it; calls without a branch have no option. A picked value absent from the
  range stays picked, under the name seen earlier in the session with Hide names off, else "Not in
  this range" (parent AC9). Filters matching nothing show "No usage matches these filters." with a
  link that clears them. Check: tests each.
- AC9 With Hide names on, no project name, path or branch shows in a filter option, a ranking or
  the hash (parent AC3). Check: `anonymize` tests of the new answers; a test that the hash holds
  keys only.
- AC10 Activity's tiles: active days of the range's days up to today, the current streak (days in a
  row with a call, ending today, or yesterday while today has none), the longest streak of all the
  stored days with its dates, the busiest day and the busiest weekday hour. The calendar covers the
  12 months to today; the hour grid shows each weekday hour's sum divided by the number of that
  weekday in the range up to today. All follow the filters and the unit. Check: `usageQuery` and
  `Activity` tests.
- AC11 The download on Tokens per day saves `claude-usage-<from>-<to>.csv`: one line per day (or
  weekly window) and model, with input, output, cache read, cache write and API cost, under the
  filters (B10). Check: a test of the text.
- AC12 Summary's This week shows its board's tiles for the current weekly window, with the change
  against the same span of the previous window, or "No calls this week yet."; its link opens
  Tokens on This week without filters. Browse shows the token total of the Last 4 weeks preset and
  Activity's current streak. Check: `Summary` and `browseData` tests.
- AC13 `GET /api/range` takes `view` (absent: only the queries no view claims, as Weeks asks) and
  `prevFrom`/`prevTo` (both or neither, checked like `from`/`to`), answers 400 to an invalid one,
  reads the stored data only and keeps the loopback rules (parent AC6). Check: `api` tests.
- AC14 `npm run bench` times each view: its filtered 28-day range takes at most 10 % longer than
  its unfiltered one (parent AC7), Activity's at most 10 % longer than Tokens', and `summary` at
  most 10 % longer than before B84b. Check: the bench output, in the item's commit message.
- AC15 Every card of today's Tokens and Activity is on a view as "Cards today" says, or dropped with
  the user's agreement in B84a (parent AC10). Check: the `App` test listing each view's headings.
- AC16 Each item adds its CHANGELOG lines and passes `npm run lint`, `npm test` and `npm run build`
  with no new warning (parent AC12). Check: the commands.

## Design

- **Boards** (B84a). The B83 boards `tokens` and `activity` (desk, phone), `summary` and `browse`
  (phone) are redrawn on a new page of the canvas with what the data holds. Two pieces no board
  draws get a round of 3–4 options: the filter picker (desktop menu and phone sheet together) and
  the Value for the price card. The empty state takes one answer.
- **Chosen boards** (B84a), on the page
  <https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV#page-tokens-first>: `TfDesk` (desktop),
  `TfPhones` (phone), the filter picker's option A (`TfPickerA`), Value for the price's option C on
  desktop (`TfValueC`) and D on the phone (`TfValueD`), and `TfStates`. The page's note lists the
  agreed fixed answers. Across a plan change the plan line reads "N days" with an info button
  holding one line per plan ("Pro: 10 days × $0.66 = $6.60"); with one plan, "N days of Max" and no
  button. Pictures: `.design/tokens-first/boards/` (`desk-*` at 1920 px, `phone-*` at 390 px, light
  and dark, each state the items need), from `node render.cjs render boards pics.json` in that
  folder (needs `playwright-core`).
- **Cards today** (agreed at B84a). API value, Subscription cost and Value for the price become one
  Value for the price card under By model, keeping "$ a day" and the per-plan detail; the "% of the
  weekly limit" foot goes (Overview shows it). The Conversations tile's "N messages" foot goes: the
  Prompts tile takes its place. Daily usage by model
  becomes Tokens per day: the page's switch replaces its Dollars | Tokens toggle, the range sets
  its grain (replacing Day | Week), and it keeps the upgrade ticks. Its bars stay stacked by model
  family (the board), not by token kind (the backlog line): cache reads would fill every bar.
  Where output goes moves to Tools, Who spends it to Insights: neither view has filters before its
  step, so no Tokens card ignores a filter; its client split lives on in By branch's Entrypoint
  tab. Activity's heatmap becomes When you work. Summary's This week card becomes the token tiles;
  Overview keeps today's card. B8's side-by-side comparison stays in the backlog.
- **Queries** (`usageQuery.ts`, `usageQueries.ts`). New measures: `prompts` (AC4), `uncovered`
  (calls without `hasQualityFields`) and the API cost per token kind (`costParts`). A second
  dimension `split` adds `splitKey` to a row; the names stay those of the first dimension, so
  `maskRow` is unchanged. A grain `hour` buckets by local weekday and hour. A named query names
  its span: the range, or `previous`. Totals come from a query without grain (a prompt spanning
  midnight counts once). Filter options are `unfiltered` queries by project, model and branch.
- **Days cube.** The calendar and the streaks read a table kept with the record index (built once
  per index, its last days redone when the index is extended): per local day, project key, branch
  key and model, the tokens, cost per kind and calls. Any filter reads it without a pass over the
  records, which keeps the all-time span off them (AGENTS: never every record).
- **The endpoint answers a view.** A named query lists the views reading it; `/api/range` answers
  those of `view`. `loadRange` and `useRangeData` send the view, the filters and the previous
  period, and key their fetch by all of them.
- **Previous period** (AC3) is one function of `core/range.ts`: the client sends its result, and
  `buildSummary` uses it for the weekly window.
- **Hash** (`dashboard/tabs.ts`). `FILTER_TABS` (`tokens`, `activity`; later steps add theirs)
  carry the filters and unit as `HISTORY_TABS` carry the range: `tabHref(id, picked, filters)` for
  every caller, and one writer keeps both when either changes.
- **Pieces.** The picker is Base UI's Combobox (`multiple`, a search field, check marks), already a
  dependency; the phone sheet is `Sheet.tsx`, opened like the range sheet. Names remembered for
  AC8 are the unmasked ones, keyed by key; with Hide names on, an absent value reads "Not in this
  range".
- **Summary side.** `buildSummary` gains `usage` through `runQuery` and named queries, unfiltered:
  this weekly window's tiles by day, the previous window's same span, the streaks (days cube) and
  the Last 4 weeks token total.

## Checklist

- [x] **B84a** Boards and options as "Boards" says; ask the user to choose and to agree to "Cards
  today"; record the chosen boards and picture paths here. Check: the `claude-design` skill's
  board checks. Visible after: the canvas page only. Needs you: choose the boards and options and
  agree to the cards moved or dropped (stops the run).
- [x] **B84b** Queries, days cube, endpoint, previous period, `loadRange`/`useRangeData`, bench per
  view, both decision edits (AC3, AC4, AC13, AC14). Check: `usageQuery`, `usageQueries`, `range`,
  `ranged`, `recordIndex`, `api`, `history`, `anonymize` tests; the bench. Visible after: nothing
  (no view reads them yet). Needs you: nothing.
  Decided at the review: each view's last answer stays in the page, so that coming back to Tokens or
  Activity is instant; only the first opening shows "Loading…" (`useRangeData` in
  `dashboard/history.ts`).
  - Bench: about 208,000 messages, median of 5, in ms: new data / after a write / kept.
  - Bench: `summary` 594 / 439 / 340 before B84b, 639 / 388 / 281 after.
  - Bench: Tokens 28 days 732 / 704 / 561, filtered 663 / 624 / 497.
  - Bench: Activity 28 days 714 / 630 / 443, filtered 677 / 575 / 436.
  - Plan fix: B84c's `Visible after:` line names B84g, the item with the unit switch.
  - (copy these into this item's commit message)
- [x] **B84c** Tokens' tiles and Tokens per day with the CSV, in tokens; the old tiles and Daily
  usage go (AC1, AC2, AC4, AC11). Visible after: the new head of Tokens, in tokens only until
  B84g. Needs you: nothing.
  Decided at the review: a tile's trend line names the day or week and its figure under the pointer
  or a tap, on Tokens and on Summary.
  Decided at the review: Prompts shows its count unless at least 1 call in 100 lacks the fields it
  needs, so that a few calls whose transcripts are gone do not hide it (`UNCOVERED_LIMIT` in
  `dashboard/tokensData.ts`). The limit is the period's: a day of the trend line counts only its
  calls that have the fields.
  Decided during the run: the CSV's columns are `date` (`week_start` past 62 days), `model` (the
  full model id), `input`, `output`, `cache_read`, `cache_write` and `api_cost_usd`, and a day or
  model without calls has no line, so a spreadsheet gets raw counts and nothing to filter out. The
  alternative is model family names or a line of zeros per empty day (`usageCsv` in
  `dashboard/usageData.ts`).
  Decided during the run: Tokens per day shows every day of the range up to today, with an empty
  slot for a day without calls, so that it lines up with the tiles' sparklines. The alternative is
  bars only for the days with calls (`UsageChart.tsx`).
  Decided during the run: where the board and the app's look differ, the app's is kept: amounts
  read k, m and bn rather than M and B, blocks stay 20 px apart, and the range and date controls
  are unchanged, so Tokens reads like the other views. The alternative is the board's look, set in
  `dashboard/format.ts` for the amounts and `styles.css` for the gap.
  Decided during the run: Tokens per week ticks every week in which Claude Code was upgraded and its
  tooltip names the latest version, so with frequent releases nearly every bar has a tick. The
  alternative is naming every version of the week in the tooltip (`toBuckets` in
  `dashboard/usageData.ts`).
  Decided during the run: a tile's change that rounds to 0% shows a flat arrow, so that a small fall
  does not read as a rise. The alternative is the figure without an arrow (`TrendTile.tsx`).
- [x] **B84d** Tokens' By model, Value for the price, By project (top 5, a link to Projects), By
  branch | Entrypoint | Version (top 4 and the rest); Where output goes to Tools, Who spends it to
  Insights (AC1, AC15). Visible after: Tokens as its board draws it. Needs you: nothing.
  Decided during the run: By version lists the four newest versions, newest first, then "N older
  versions", as the board words it, so the version in use is always in view. The alternative is the
  four with the most tokens (`versionRanking` in `dashboard/tokensData.ts`).
  Decided during the run: Value for the price shows the plan's cost and the amount a day in whole
  dollars, as the app showed them before, so a Pro day reads "≈ $1" for $0.66. Its lines per plan
  read "≈" where the board reads "=", because a day's price rounded to cents does not multiply out
  to the total. The alternative is the board's cents and "=" (`dashboard/ValueCard.tsx`).
- [x] **B84e** Activity's tiles, calendar and When you work, in tokens; `Heatmap.tsx`,
  `Activity['heatmap']` and `heatmapOf` deleted (AC1, AC10, AC15). Visible after: the new
  Activity. Needs you: nothing.
  Decided during the run: when a range starts or ends mid-day, as the weekly ones do, Activity
  counts that whole day in Active days, Busiest day and When you work, so they agree with the
  calendar. The alternative is only the calls inside the range's hours (`span` of `hours` in
  `core/usageQueries.ts`).
  Decided during the run: in a narrow desktop window (the calendar's card under 720 px) the
  calendar scrolls sideways from today, as on the phone, instead of shrinking to days too small to
  point at. The alternative is every month in view at any width (`dashboard/activity.css`).
  Decided during the run: a range without any usage, such as This week just after the reset, shows
  only "No usage in this period." as Tokens does, so the calendar and the streaks, which do not
  depend on the range, are hidden with the rest. The alternative is keeping the calendar and the two
  streak tiles there (`dashboard/Activity.tsx`).
- [x] **B84f** Filters and unit in the hash and state, links and range writer (AC7). Visible after:
  nothing (no control yet). Needs you: nothing.
- [x] **B84g** The desktop filter row, the phone Filters sheet and the unit switch on Tokens and
  Activity; options, empty state, Value for the price hidden under a filter, Hide names (AC5, AC6,
  AC8, AC9). Visible after: filters and API $ on both views. Needs you: nothing.
  Decided during the run: the Model filter lists each model ("Opus 5.5", "Opus 4.7"), where the
  board lists families, so one version can be looked at alone. The alternative is one option per
  family (`filterOptions` in `dashboard/filtersData.ts`).
  Decided during the run: a value checked in an open list stays where it is and moves to the top the
  next time the list opens, so nothing shifts under the pointer. The alternative is moving it at once
  (`dashboard/Filters.tsx`).
  Decided during the run: on a phone narrower than 390 px, the range button of Tokens and Activity
  drops its calendar icon, as the board draws it, so the range, the filters and the unit stay on one
  line. The alternative is keeping the icon and letting the unit switch wrap (`dashboard/filters.css`).
  Decided during the run: on a phone, a filter's list shows "Clear" only with a value picked in that
  filter, as the desktop menu does, where the board also draws it with none, so that no button does
  nothing. The alternative is always showing it (`FilterSheet` in `dashboard/Filters.tsx`).
  Decided during the run: in API $ the filters' options keep their token amounts, since they are
  there to pick from and are ordered by tokens (AC8). The alternative is dollars, which needs the
  cost in the three option queries (`core/usageQueries.ts`).
  Decided during the run: a range with no usage at all reads "No usage in this period." even with
  filters set, because the period, not the filters, leaves it empty. The alternative is "No usage
  matches these filters." and Clear filters whenever a filter is set (`dashboard/Tokens.tsx`,
  `dashboard/Activity.tsx`).
  Decided during the run: a name too long for its filter is cut off on the desktop button, with a
  tooltip, and wraps in the phone sheet, where a tap on the row opens the list. The alternative is
  cutting it off in the sheet too (`dashboard/filters.css`).
- [x] **B84h** Summary's This week and Browse's Tokens and Activity values (AC1, AC12). Visible
  after: the phone's Summary and Browse. Needs you: nothing.
  Decided during the run: Browse's Tokens row has no value when the last 4 weeks hold no call, and
  Activity's none while no streak runs, as the other rows do without data. The alternative is "0 in
  4 weeks" and "0-day streak" (`dashboard/browseData.ts`).
- [x] **B84i** README pictures `tokens-*` and `activity-*` retaken from a copy of the maintainer's
  data dir in a temp `CCA_DATA_DIR`, Hide names on (B93); README text, `AGENTS.md`'s tabs and Hide
  names lines; B84, B10 and B93 deleted and B8 cut to its side-by-side half in the backlog, the
  roadmap entry deleted, the parent's line ticked, this plan deleted. Visible after: the README.
  Needs you: look at Tokens, Activity, Summary and Browse on your data (at the end).
  Decided during the run: the README's Tokens and Activity pictures show the custom range 24 Nov to
  21 Dec instead of Last 4 weeks, which holds three calls without a transcript and read "—" for
  Prompts before the limit of B84c. The alternative is retaking them on Last 4 weeks.
