# B85 Conversations, with B2

Status: approved; B85a through B85i done. Finished, waiting for the user's review.

Step of `docs/plans/usage-views.md` (its Design: "Design per step", "One query", "Filters select
calls", "Hash", "Hide names"); answers its AC1–AC3, AC5–AC12 for Projects, Conversations, their
pages, Summary and Browse.

## Goal

Projects and Conversations list everything in the range, not a top of it, with the filter row and
the unit switch, and every row opens a page: a project's figures and conversations, or one
conversation call by call. The phone finds them from Summary and from a search on Browse.

```mermaid
flowchart LR
  Projects --> PP[Project page]
  Tokens[Tokens By project] --> PP
  Browse[Browse search] --> PP
  Conversations --> CP[Conversation page]
  PP --> CP
  Summary[Summary recent] --> CP
  Browse --> CP
```

## Changes to the parent (approved with this plan)

- A conversation page shows the whole conversation, so it has the Tokens | API $ switch and no
  filter row; a project page is one project, so its row is Model and Branch.
- The conversation page and Browse's search each have their own route, not a named query: one
  lists calls one by one, the other names everything of all time without a range's full build
  (B94).
- B85 answers parent AC5 too (the conversation page shows prompts).

## Acceptance criteria

- AC1 Each list, page and phone screen matches the boards chosen in B85a, side by side with their
  pictures, light and dark, at 1920 and 390 px wide, and fits 1280 × 720 without a clipped control
  (parent AC11). Check: screenshots beside the pictures, per item.
- AC2 Conversations lists every conversation with a call in the range that matches the filters, and
  its count is their number. A row holds the name (the title, else "project · branch"), the
  project and branch under a title, the project's path on hover or tap, models, start, active
  time, calls, tokens, cost, cache hit and subagent share; all count the matching calls of the
  range. At 1280 px the list drops Models and the start's time, so the title stays readable; a phone
  row holds the name, project, day and the sorted figure. A call without a session id belongs to no
  conversation. Check: core and view tests.
- AC3 Its search narrows the list as the user types, matching any part of the shown name, case and
  accents ignored, as the filter picker's search does (Base UI's filter). Every column sorts both
  ways (on the phone, from a "Sort by" sheet); the default is largest first in the unit; 20 rows a
  page. Search, sort and page come back after opening a
  conversation and going back, and are not in the address. Check: view tests.
- AC4 The spread shows the median, the p90 and the top 10 %'s share of the range's conversations
  under the filters, in the unit, whatever the search. Under 10 conversations p90 and the share
  read "—". The phone shows them as three tiles. The desktop shows them in the header of
  Conversations by size, a pair of bars per size (% of the conversations, % of the tokens or cost)
  under the same filters: under 1m, 1–3m, 3–10m, 10–30m, 30–100m and over 100m tokens; in API $,
  under $0.50, $0.50–2, $2–5, $5–20, $20–50 and over $50. Check: core tests, a value on an edge
  included; view tests.
- AC5 Projects lists every project with a call in the range that matches the filters: name (path
  on hover or tap), conversations, active days, tokens, cost, cache hit, last active, with a CSV
  download of the same rows. Its columns sort as Conversations' do; a phone row holds the name,
  conversations, last active and the unit's figure. Check: core and view tests.
- AC6 A project page shows Tokens and Conversations with their change and trend, active days of
  the range's days, cache hit beside "your usual", last active with its branch, tokens or API $
  per day (per week past 62 days) with the CSV, By branch, and its five largest conversations with
  "All in Conversations". It follows the range, the Model and Branch filters and the unit, over
  its own project; a carried Project filter is neither applied nor counted there, and "Clear all"
  keeps it. Its options are its own models and branches. Check: `api` and view tests.
- AC7 A conversation page shows the whole conversation whatever the range and filters: the tiles,
  tokens or API $ per call, main agent and subagents, tools, skills and commands. Prompts reads
  "—" from 1 call in 100 without the fields it needs (parent AC5). A subagent without an id has no
  number of runs, and a conversation without a tool record has no Tools card. Check: core and view
  tests.
- AC8 Compactions are the main conversation's, each counted and marked once; a subagent's is not.
  Check: a core test with the two events of one compaction and a subagent's.
- AC9 "N× your median" shows on Tokens and Cost from 2× the median of all stored conversations; a
  cache hit sits beside the share over every stored call. Neither depends on the range or the
  filters, and a tooltip on the badge says the median is over all conversations. Check: core tests.
- AC10 The chart draws a row of bars per agent, all rows on one scale, each on the row that holds
  its name, model, calls, tokens and cost; a conversation without subagents has one plain chart. A
  bar is one call up to about one bar per 3 px of plot (rows: 350 bars at 1920 px, 140 at 1280 px,
  95 at 390 px; the plain chart: 520, 300, 115); past it, a bar holds consecutive calls at their
  average per call, and its readout names them. Check: a test of the grouping; screenshots of the
  longest conversation.
- AC11 Each row that opens a page is one link; a page has a back link to its list, and Projects or
  Conversations stays highlighted in the desktop menu (on the phone bar: Browse or Conversations).
  Back, reload and a bookmark restore the page, and a change of range, filter or unit stays on it
  (parent AC8). Check: `tabs` and view tests.
- AC12 With Hide names on, no project name, path, branch or title shows on a list, a page, a
  search result, Summary, the CSV or the address, and a project or a conversation reads the same
  on all of them (parent AC3). Check: `anonymize` tests; a test that the hash holds keys only.
- AC13 An unknown key says "No such project." or "No such conversation." with a back link; a
  project without a call in the range says "No usage in this period." under its name; filters
  matching nothing show the link that clears them (parent AC9). Check: a test each.
- AC14 On the phone, Summary's Recent conversations shows the three latest by last call. Browse's
  search finds projects and conversations of all time, matched as in AC3: nothing while the field
  is empty, then projects and conversations, latest first, up to 3 projects and 10
  conversations, each list then saying how many more match. Its Projects row counts the
  projects with a call in the last 4 weeks. Summary and Browse stay in tokens, over every call.
  Check: `Summary`, `Browse` and `browseData` tests.
- AC15 `/api/range`, `/api/conversation` and `/api/search` read the stored data only, keep the
  loopback rules and refuse an invalid parameter (parent AC6). Check: `api` tests.
- AC16 `npm run bench` times Projects, Conversations and a project page: the filtered 28-day range
  takes at most 10 % longer than the unfiltered one (parent AC7), and `summary` at most 10 % longer
  than before. It also reports the longest conversation's page and the search. Check: the bench
  output, in the item's commit message.
- AC17 Each thing on today's Projects and Conversations cards is where "Cards today" says, or
  dropped with the user's agreement in B85a (parent AC10). Check: view tests.
- AC18 Each item adds its CHANGELOG lines and passes `npm run lint`, `npm test` and
  `npm run build` with no new warning; the step updates README and `AGENTS.md` (parent AC12).
  Check: the commands and the diff.

## Design

- **Boards** (B85a), on a new page of the canvas. The B83 boards `projects` (desk), `project`,
  `conversation` (desk, phone), `summary` and `browse` (phone) are redrawn with what the data
  holds; failed tools leave the page until B87.2. A round of 3–4 options each: the Conversations
  list with its spread, search and sort (desktop and phone together), and how the chart and table
  tell the main agent from a subagent on the same model (color is the model family's). One answer
  each, as they redraw drawn content: the phone's Projects list, Browse's search results, the
  empty and unknown states. The Tokens board's By project rows are drawn as links.
- **Chosen boards** (B85a), on the canvas page "Conversations (B85)"
  (<https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV>): the list's option B on desktop (`CvListB`,
  desktop frames) and A on the phone (`CvListA`, phone frames), the conversation page's option B
  (`CvWhoB`), `CvDesk`, `CvPhones` and `CvStates`. The page's note lists the agreed fixed answers.
  Pictures: `.design/conversations/boards/` (`desk-*` at 1920 px or 1280 px, `phone-*` at 390 px,
  `card-byproject-*`, light and dark, each state the items need), from `python pics.py`, then
  `bash r.sh boards pics-<n>.json` in that folder (needs `playwright-core`).
- **Cards today** (agreed at B85a). By project: the model bar, the share and the active time go; the
  branches move to the page's By branch. Most expensive conversations: Messages reads Calls, the
  subagent share stays in the list and is detailed on the page, the skills move to the page.
- **Figures.** Cache hit = cache read / (input + cache write + cache read). A conversation belongs
  to the directory it started in and to the branch most of its calls ran on; in the list, one that
  straddles the range start counts its calls inside it. Its time is active time (pauses over
  15 minutes excluded, as elsewhere), with its first and last times below, not the board's
  first-to-last duration.
- **Conversation table** (`core/conversations.ts`), kept with the record index like the days
  table: per session its project, branch, title, first and last call, tokens and cost. The medians,
  a project page's name and the search read it.
- **Queries.** The lists and the project page are named queries (`usageQueries.ts`), with new
  measures: first and last call, subagent tokens and cost; a conversation row carries its branch
  and models, a project row its active days. The views `projects`, `conversations` and `project`
  join `USAGE_VIEWS`. `view=project` takes `page=<project key>`, which narrows every answer of the
  view, options included, and returns the project's name and path (absent for an unknown key). The
  browser gets every row and searches, sorts and pages them itself (about 2,000 conversations over
  all time). "All time" runs the same full build as Tokens' does, so B94 can show there.
- **Conversation page** (`core/conversation.ts`), `GET /api/conversation?key=<session id>`, 404
  when unknown: totals, one compact row per call (time, tokens, cost, who), who (main, or a
  subagent's type with its number of `agentId`s), calls per tool (`toolLabel`), skills, compaction
  positions, the usual figures. The browser groups the calls into bars.
- **Search** (`GET /api/search`): every project and conversation from the table (key, name, last
  call, tokens), asked when the field is first used. The browser matches: the typed text is not
  sent.
- **Compactions.** A transcript gives two events per compaction, and an event does not say whether
  a subagent compacted. A compaction is a pair of consecutive main calls with an event between
  them and a smaller context (input + cache) on the second. No stored data changes; B86 reads the
  same function. One after the last main call is not counted.
- **Hash** (`dashboard/tabs.ts`). `#/projects/<project key>` and `#/conversations/<session id>`,
  with the usual query (range, filters, unit): the page key is parsed from the path, kept when the
  query is rewritten and dropped by the back link. A conversation page asks for no range. "All in
  Conversations" sets the Project filter to the page's project. `FILTER_TABS` gains
  `conversations` with its list and `projects` with its list.
- **Hide names** (`dashboard/anonymize.ts`). One label registry per page load, keyed by project
  path, branch and session id, shared by every masker: a label no longer depends on which answer
  came first. `anonymizeRanged` masks the new rows, `anonymizeSummary` the recent conversations,
  and two new maskers the conversation and search answers, applied where they are fetched.
- **Summary and Browse.** `summaryUsage` (`core/usageQueries.ts`) gains the three latest
  conversations, read from the end of the index, and the 4-week project count.

## Checklist

- [x] **B85a** Boards and options as "Boards" says; ask the user to choose and to agree to "Cards
  today"; record here the chosen boards, the picture paths (`.design/conversations/boards/`), the
  bars per width (AC10) and the search result counts (AC14). Check: the `claude-design` skill's
  board checks. Visible after: the canvas page only. Needs you: choose the boards and options, and
  agree to what is moved or dropped (stops the run).
- [x] **B85b** `core/conversations.ts`, `usageQuery.ts`, `usageQueries.ts`, `ranged.ts`,
  `server/api.ts` (views, `page`), `dashboard/anonymize.ts` (registry), `collector/bench/cli.ts`
  (AC9's medians, AC12, AC15, AC16). Check: their tests; the bench. Visible after: nothing. Needs
  you: nothing.
- [x] **B85c** Conversations list: `Conversations.tsx`, `FILTER_TABS`, filters, unit, search, sort,
  spread; `ConversationCard` goes, and B91's pointer to it (AC2–AC4, AC12, AC13, AC17). Rows do
  not open yet. Visible after: the full list. Needs you: nothing.
  Decided during the run: a conversation's subagent share follows the unit (its share of the tokens
  in Tokens, of the cost in API $), so that it matches the unit of the figures and of the spread on
  screen; the alternative, as on the old card, is always the share of the cost. To always give the
  cost's, change `conversationRows` (`dashboard/conversationsData.ts`).
- [x] **B85d** `core/conversation.ts` and `GET /api/conversation` (AC7–AC9, AC15). Check: core and
  `api` tests. Visible after: nothing. Needs you: nothing.
  Decided during the run: a subagent type has no number of runs as soon as one of its calls lacks an
  agent id, rather than the number of ids it does have, which could be too low. To give the known
  ids' number instead, change `buildConversation` (`core/conversation.ts`).
- [x] **B85e** Conversation page: page keys in `tabs.ts`, both shells' back link and highlight,
  chart and cards, its masker, the list's row links, `AGENTS.md`'s tabs and Hide names lines
  (AC7, AC10–AC13). Check: `tabs` and view tests; screenshots. Visible after: a conversation opens.
  Needs you: nothing.
  Decided during the run: on a phone, a tap on a row of the list opens the page, so the row no
  longer shows the project's path, which the page shows on a tap of the project and branch; the
  alternative is a control of its own on each row (`ConversationRows`, `dashboard/Conversations.tsx`).
  Decided during the run: the page lists the subagent types largest first in the unit, under the main
  agent, as the chosen board draws them, so the rows can change order between Tokens and API $. To
  keep the order they first ran in, change `conversationLanes` (`dashboard/conversationPageData.ts`).
  Decided during the run: a bar's readout shows in the row pointed at, kept inside the window, so
  that it stays in view once the main agent's row has scrolled away; the alternative is always the
  top of the chart. To change it, edit `ConversationChart` (`dashboard/ConversationChart.tsx`).
- [x] **B85f** Projects list: `Projects.tsx`, `FILTER_TABS`, filters, unit, CSV; `ProjectCard` and
  `Breakdown`'s project and conversation lists go, their uses in the bench and in the
  `breakdown`, `summary`, `anonymize`, `history` and `routes` tests moved to the query answers
  (AC5, AC12, AC13, AC17). Visible after: the new Projects. Needs you: nothing.
  Decided during the run: the list shows 20 projects a page, as Conversations does and the design's
  "searches, sorts and pages" says; the alternative is every project on one page, as the old card
  did. To change it, edit `PER_PAGE` in `dashboard/Projects.tsx`.
  Decided during the run: the phone list has no "Sort by" and stays largest first in the unit, as
  the chosen board draws it. The alternative is a sort sheet like Conversations'
  (`dashboard/Projects.tsx`).
  Decided during the run: the CSV holds the table's columns and each project's path, with the tokens
  as one total; the alternative is the tokens split by kind, as in Tokens' CSV. To change it, edit
  `projectsCsv` (`dashboard/projectsData.ts`).
- [x] **B85g** Project page, the Projects rows and Tokens' By project rows as links (AC6,
  AC11–AC13). Check: view tests; screenshots. Visible after: a project opens. Needs you: nothing.
  Decided during the run: the page's By branch names the six largest branches, then groups the
  others as "N more branches", since the board draws six and the page has no other list of them;
  Tokens' card names four. To show more or fewer, edit `PAGE_BRANCHES_SHOWN`
  (`dashboard/RankCards.tsx`).
  Decided during the run: on a phone, a tap on a row of Projects opens the project's page, so the
  row no longer shows the project's path, which the page shows on a tap of the name; the
  alternative is a control of its own on each row (`ProjectRows`, `dashboard/Projects.tsx`).
- [x] **B85h** Summary's Recent conversations; Browse's search (`GET /api/search`) and Projects
  count; `AGENTS.md`'s line on `summary.usage` (AC12, AC14–AC16). Visible after: the phone's
  Summary and Browse. Needs you: nothing.
  Decided during the run: the text typed in Browse's search stays when you leave Browse and come
  back, as the lists' searches do; the alternative is an empty field each time the bar opens Browse.
  To change it, edit `browseQuery` in `dashboard/App.tsx`.
  Decided during the run: "All" on Summary's Recent conversations opens the list on its last 4 weeks,
  without the filters or the period picked elsewhere, since the card's three rows are the latest of
  every call. The alternatives are to keep what was picked, or All time, which also holds rows older
  than 4 weeks. To change it, edit `RecentCard` (`dashboard/Summary.tsx`).
- [x] **B85i** README; the decision on what "your usual" covers; B2 and B85 out of the backlog,
  the roadmap entry out, the parent's line ticked, this plan deleted. Visible after: the README.
  Needs you: look at Projects, Conversations, a page of each, Summary and Browse on your data (at
  the end).
