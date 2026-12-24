# B84–B88 Usage views

## Goal

The usage views get the content the B83 boards draw as sample: tokens first with a filter
row and a Tokens | API $ switch, a calendar and streaks, a conversation explorer with a page
per conversation and per project, insights, quality figures and a share image, plus the
phone's Summary cards and Browse values that show them.

Design source: canvas page "Usage layout (B83)" (<https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV>),
board "Part: content of the new usage views", note `usage-brief`; pictures in
`.design/usage-layout/boards/` (maintainer only, git-ignored): desk `tokens`, `activity`,
`projects`, `project`, `conversation`; phone `summary`, `browse`, `tokens`, `activity`,
`project`, `conversation`. Their content is **sample**, not chosen: each step chooses its own
(Design, "Design per step"). Decisions: "History tabs lead with tokens", "A stored record is
shown as a call, not a message", "The scan derives labels from text it does not keep", "One
menu with Limits and Usage groups; the phone lands on Summary".

## Acceptance criteria

- AC1 Every usage view (Tokens, Activity, Projects, Conversations, Tools, Insights) shows one
  filter row (Project, Model, Branch) and one Tokens | API $ switch; a project page shows Model,
  Branch and the switch, a conversation page the switch alone; on the phone, a Filters button
  opens the filters in a sheet. The filters and the unit are kept in the hash, carried between usage views like the range, and restored by
  back, reload and a bookmark; limit views and 5-hour sessions ignore them. The year in review and
  achievements have none of these controls: they count every call, in tokens. Check: `tabs` and
  `history` unit tests; a test per view that a filter changes its numbers.
- AC2 With no unit picked, the charts, tiles and rankings of the usage views are in tokens;
  API $ shows them at API prices. Figures that are money by nature (a cost column, a saving,
  a cache write's cost, a tip, the feed of what was far above the usual, the Biggest lever) are in dollars under either unit; counts
  (calls, tool failures, prompts, lines) read the same under both. The limit views stay in % and dollars. Check: a test per view, in both units.
- AC3 With Hide names on, no real project name, path, branch or conversation title shows on
  any new view, page, filter option, Summary card or Browse search result, nor in
  the address bar: the hash names a project, branch or conversation by an opaque key. A share
  image follows a Hide names switch of its own, which starts as the dashboard's. Check:
  `anonymize` tests per new field; a test that the hash holds no real name.
- AC4 The data dir gains only flags, counts and labels from a fixed list (no message text,
  tool input or result, command, path of an edited file); README's Privacy table,
  `stored-data.md` and the data-dir invariant in `AGENTS.md` list each new field. Check:
  `transcript` tests that a field holds no text from its input; the docs diff.
- AC5 A record the scan could not fill (its transcript was gone before B87.1) reads as
  unknown, never 0. A figure built on a new field shows "—" and no change for a period not
  fully covered (Prompts on Tokens: from 1 such call in 100), and a rate (the share of failed
  tool calls) counts covered calls only. Achievements sum the covered calls and show no "—": the
  figure is a minimum, so a tier it reaches is earned. Check: core tests with a mix of covered and uncovered records.
- AC6 `GET /api/range` and any new usage endpoint read the stored data only (never the
  collector, never the usage endpoint) and keep the loopback rules. Check: `api` tests.
- AC7 A filtered range builds from `RecordIndex` slices: `npm run bench` gains a filtered
  28-day range, which takes at most 10 % longer than the unfiltered one. Check: the bench output.
- AC8 A row that opens a page is one link (the whole row, `--hover` on hover and focus, a
  chevron); the page has a back link to its list, and its menu item stays highlighted.
  Check: tests per list; screenshots.
- AC9 Empty and failure states: filters matching nothing show "No usage matches these
  filters." with a link that clears them; a filter value absent from the range stays picked;
  a page whose key matches nothing says so with a back link to its list. Check: a test each.
- AC10 Each of today's cards on the usage views is either on a view after its step or
  dropped with the user's agreement at that step's design gate. Check: the step's `App` test
  that lists the headings.
- AC11 Each view, page and phone screen matches the boards its step chose, side by side with
  their pictures, light and dark, at 1920 and 390 px wide, and fits 1280 × 720 without a
  clipped control. Check: screenshots beside the pictures, per step.
- AC12 Each step updates the docs its change touches (README, CHANGELOG, the tabs and Hide
  names lines of `AGENTS.md`), and `npm run lint`, `npm test` and `npm run build` pass with
  no new warning. Check: the step's diff and the commands.

## Design

- **Design per step.** Each step's plan opens with an item that settles its look before any
  build. Content a B83 board already draws starts from that board: the step redraws it with
  what its data really holds (a figure the data lacks goes, a new one is flagged) and the user
  approves its pictures. Content no board draws (the Conversations list, Tools, Insights, the
  quality figures, the share image, year in review, achievements) gets a round of 3–4 canvas
  options on a new page of the same canvas (`claude-design` skill), after a choice among real
  examples where the look is new to the dashboard (B88). The chosen boards and
  their pictures are named in the step's criteria.
- **One query** (B90) answers every usage card: measures (tokens by kind, cost, calls,
  conversations, prompts, active time…) × a dimension (day, model, project, branch,
  entrypoint, version…) × a grain, under the range and the filters, applied on the
  server. Cards read it instead of their own aggregation; `Breakdown`'s fixed top-N lists stay
  until their card moves. A conversation page (call by call) and Browse's search (names of all
  time) have their own routes, as have achievements (every stored call). What Insights works out from single calls, whole conversations or
  events (cache writes by cause, carrying cost, tips…) is one `insights` section of the range's
  answer, for its view alone and under the same filters. A call can hold several tool calls, so what
  Tools counts per tool, per command kind and per prompt is a `tools` section, on the same terms.
- **Filters select calls.** A figure sums the calls that match; a conversation, a prompt or
  an active day counts when one of its calls matches. How many calls a prompt took is the one figure
  that counts all of a prompt's calls. A project page is filtered by its
  project and follows the range; a conversation page shows the whole conversation, whatever
  the range.
- **Scan fields first** (B87.1). The prompt each call belongs to, tool errors and their
  category, interruptions, lines added and removed and the Bash command kind are added to the
  records in one scan change, before the views that read them: the Tokens tile "Prompts", a
  conversation's prompts and failed tools, Browse's Tools value. The error categories and
  Bash kinds are fixed lists that B87.1's plan shows the user. One `SCAN_FORMAT` bump, the last
  edit of B87.1, re-reads every transcript still on disk once and keeps the old files in
  `backup-format-<n>/`; records whose transcript is gone stay unknown (AC5).
- **Hash.** A page is a path under its view (`#/projects/<key>`, `#/conversations/<key>`); the
  filters and the unit are query keys next to the range, and `tabHref` carries them. A key is
  opaque (a short hash of the project path or branch; the session id), never a name.
- **Hide names** masks every new name in `anonymizeRanged` or `anonymizeSummary`, through
  the same masker, so a project reads the same on a view, its page and a filter option.
- **Labels:** a stored record is a "call" on every new screen; B91 renames the old ones.
- **Out of scope:** B89 (small extras), B91 (old labels), B3, B12.

## Checklist

Each step's plan is written when its step comes up, after the steps it depends on, and
splits the step into items of one commit each.

```mermaid
flowchart LR
  B90[B90 one query] --> B84[B84 tokens first]
  B871[B87.1 scan fields] --> B84
  B84 --> B85[B85 conversations]
  B85 --> B86[B86 insights]
  B85 --> B872[B87.2 quality views]
  B871 --> B872
  B84 --> B88[B88 sharing]
```

- [x] **B90** One range query (`docs/plans/range-query.md`). AC6, AC7.
  Depends on: nothing. Visible after: nothing (the same numbers, from one query).
  Needs you: nothing.
- [x] **B87.1** Quality fields at scan time (`docs/plans/quality-fields.md`). AC4, AC5.
  Depends on: nothing. Visible after: nothing on screen; the next collector run re-reads every
  transcript once. Needs you: approve the error categories and Bash kinds (stops the run).
- [x] **B84** Tokens first, with B8, B10 and B93 (`docs/plans/tokens-first.md`). AC1–AC3,
  AC5–AC7, AC9–AC12: the filter row and unit switch on Tokens and Activity (each later step
  adds them to its views), headline tiles with a change against the previous period and a
  sparkline (B8), tokens per day and by model, project, branch,
  entrypoint and version, Activity's calendar, streaks and records, CSV (B10), Summary's This
  week in tokens, Browse's Tokens and Activity values, the README's `tokens-*` and
  `activity-*` pictures (B93); room for B88's Share button. Depends on: B90; B87.1 for the
  Prompts tile. Visible after: Tokens and Activity as their boards draw them. Needs you:
  choose the boards and agree to any card dropped (stops the run); look at it on your data
  (at the end).
- [x] **B85** Conversations, with B2 (`docs/plans/conversations.md`). AC1–AC3, AC5–AC12:
  every conversation searchable, sortable and filtered; a conversation page (tokens per call
  over time, main agent vs subagents, compactions, tools, cache); a project page; "vs your
  usual" badges; the spread of conversations (median, p90, share of the top 10 %); Summary's
  Recent conversations, Browse's search and Projects value. Depends on: B84. Visible after:
  Conversations and Projects open pages. Needs you: choose the boards and agree to any card
  dropped (stops the run); look at it (at the end).
- [x] **B86** Insights, with B29 and B6 (`docs/plans/insights.md`). AC1–AC3, AC5–AC12:
  cache writes classified and graded, baseline weight trend (a first call's whole prompt), outlier feed, savings, tips,
  server overloads, carrying cost per tool, Summary's Biggest lever (the week's first tip), Browse's Insights value.
  Depends on: B85. Visible after: Insights. Needs you: choose the boards and agree to any card
  dropped (stops the run); look at it (at the end).
- [x] **B87.2** Quality views (`docs/plans/quality-views.md`). AC1–AC3, AC5–AC7, AC9–AC12:
  tool failures and their reasons, interruptions, calls per prompt, lines changed, shell command
  kinds, failures on the conversation page, Browse's Tools value. Depends on: B87.1, B85. Visible after: Tools and
  the conversation page show failures. Needs you: choose the boards and agree to any card
  dropped (stops the run); look at it (at the end).
- [ ] **B88** Sharing (`docs/plans/sharing.md`). AC3, AC5, AC6, AC9, AC11, AC12: a share image, year in
  review, achievements. Depends on: B84; B87.1 for the prompts and lines. Visible after: Share on
  Tokens and in the phone's My dashboard sheet, then the year in review and achievements. Needs you:
  pick a direction, then choose the boards (each stops the run); look at it (at the end).
