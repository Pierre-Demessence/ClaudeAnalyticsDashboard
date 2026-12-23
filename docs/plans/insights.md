# B86 Insights, with B29 and B6

Status: B86i built, not reviewed or committed (the uncommitted files are its work); waiting on the answer to its Blocked question. Next: B86i, then B86j.

Step of `docs/plans/usage-views.md` (its Design: "Design per step", "One query", "Filters select
calls", "Hash", "Hide names"); answers its AC1–AC3 and AC5–AC12 for Insights, the conversation
page, Summary and Browse.

## Goal

Insights says what to change, not only what was used: tips worth real money first, then why the
cache was written again, what stays in the context, how heavy a conversation starts, and what was
far above the user's usual. A conversation page gets a cache grade, and the phone's Summary names
the week's biggest lever.

## Changes to the parent (written into it)

- **One query** gains an exception: what Insights works out from single calls or whole conversations
  (cache writes by cause, carrying cost, first calls, tips, the feed, savings) and the overloads, which
  are events, are no measure × dimension. They are one `insights` section of `/api/range`, computed
  only for `view=insights`, under the same filters.
- **Money by nature** (AC2) also covers the feed "Far above your usual" and every tip: a call stands
  out by its price, not its tokens (its context is at most a few times the usual one).
- **Biggest lever** is the week's first tip, not its costliest single event as the B83 board drew it:
  on the maintainer's data that event is $2.50, and the tip it belongs to about $32.
- **Baseline weight** is the whole prompt of a conversation's first call, not its first cache write:
  about 45 % of that prompt is read from a cache another conversation wrote.
- B86 answers parent AC5–AC8 too (prompts in a tip, new answers, filters, rows that open a page).

## What the data holds (28 days, $5,460 at API prices, 662 conversations)

| Figure | Measured |
| --- | --- |
| Cache writes | $1,872: growth $1,334, first calls $321 (subagents $173), after a pause $134, compaction $41, model switch $33, unexplained $9 |
| Carrying cost of tool results | about $870 of $2,167 in cache reads; Read $410, Bash $340 |
| First call | median 58k to 77k tokens per week |
| Far above usual | 47 calls from $1; 34 conversations from 20× the median ($1.50) |
| Savings | $41k from the cache, $28k from cheaper models than Opus |
| Overloads | none stored; the transcripts on disk hold one, as an automatic retry the scan does not read |

## Acceptance criteria

- AC1 Insights, the conversation page's grade, Summary's Biggest lever and Browse's row match the
  boards chosen in B86a, side by side with their pictures, light and dark, at 1920 and 390 px, and
  fit 1280 × 720 without a clipped control (parent AC11). Check: screenshots beside the pictures.
- AC2 Each call that wrote to the cache has one cause, tested in this order within its chain (the main
  conversation, or one subagent): `first` (the chain's first call), `compaction` (`compactedCalls`),
  then, only when it read under half of the previous call's prompt and wrote at least half of what it
  no longer read, `model` (another model than the previous call), `idle` (a pause longer than the
  cache's life: 1 hour once the chain wrote a 1-hour cache, else 5 minutes) or `unexplained`; anything
  else is `growth`, as is a call in no chain (without a session id, or a subagent's without an agent
  id). The card gives each cause's calls and cost, which sum to the cost of all cache writes, and on
  desktop the cost per day (per bucket of the cache hit) of what was new to the cache (`first`,
  `compaction`, `growth`) and of what was written again (the others). Check: core tests, one per cause,
  each edge, and both sums.
- AC3 What a rewrite cost for nothing is the tokens written again at the write price less the read
  price (`extraCost`), for `model`, `idle` and `unexplained` only. A conversation's grade is that
  amount over its cost: A under 2 %, B under 5 %, C under 10 %, D under 20 %, else F; none under $0.50.
  The conversation page shows the grade over the whole conversation. Check: core tests on the edges;
  a page test with and without a grade.
- AC4 Tips come from five rules, each with its amount. Pauses that outlived the cache, and model
  switches within a conversation: the extra cost of AC3. Small prompts on Opus or Fable: the saving at
  Sonnet's price of the prompts the user typed whose main-thread calls are at most 2 and wrote at most
  1,000 output tokens; a call without `promptId` is left out (parent AC5). Tool results over 10,000
  tokens: their carrying cost. A project of 100 calls or more whose cache hit is 3 points or more under
  "your usual": what the gap cost at the write price less the read price, for the costliest such
  project only. A tip shows from $1 and 0.5 % of the range's cost, largest first, and links to where it
  cost most when such a place exists: the conversation, or the project's page. With none: "Nothing
  stands out in this period." Check: core tests per rule, on both sides of each limit; a view test.
- AC5 The feed lists the calls from $1 and the conversations from 20× the median cost of all stored
  ones, as two lists under one switch ("34 conversations", "47 calls"), each costliest first, 10 a
  page: in one list the first pages would hold conversations alone, since no call passes $5. A row
  holds the name, project, time, reason and cost, and is one link to the conversation's page. A
  conversation's cost sums its matching calls of the range, as in Conversations; its reason is "N× your
  median". A call's reason is its cause of AC2, with the pause for `idle`, when cache writes are its
  largest cost, else its largest kind of token. A call without a session id is a plain row. Check: core
  and view tests.
- AC6 The baseline shows the median prompt of the conversations' first main calls per day (per weekly
  window past 62 days) and its change against the previous period, over conversations that start in the
  range; a day without one breaks the line. In API $ it is that prompt's cost. Check: core tests.
- AC7 Carrying cost gives, per tool (an MCP server's tools as one), the tokens its results added and
  the tokens read again because of them; in API $, the cost of those reads. A result is read by each
  later call of its chain, until a compaction or a call whose prompt is under half the previous one's.
  The card says it is an estimate. Check: core tests with a compaction, a drop, a subagent and a chain's
  last call.
- AC8 Savings show what the same tokens would have cost without a cache on the models used, and on
  Opus without a cache, at today's Opus price; the cache's and the models' parts sum to the
  difference with the actual cost. Calls without a price are left out of all three. Check: core tests.
- AC9 Insights has the filter row and the unit switch, both kept in the hash and carried as on Tokens;
  every card follows the filters, and a call's cause is worked out from its whole chain whatever the
  filter (parent AC1, AC2). Check: `tabs` tests; a view test per card, in both units.
- AC10 A request retried after an overload is read as an `overload` event from its first retry alone (a
  `system` line of subtype `api_error` with `error.status` 529 and `retryAttempt` 1). Overloads of one
  conversation within 15 minutes of the last kept one count once, when read, as `dedupeHits` does for
  limit hits. Insights shows the range's count and last time only when there is one. A Project filter
  keeps those of its conversations; a Model or Branch filter hides the line, since an event has neither.
  No new field, no `SCAN_FORMAT` bump: only new lines are read. Check: `events` tests; a view test per
  filter.
- AC11 Summary's Biggest lever shows the first tip of this week over every call, without filters, and
  opens Insights on This week; without a tip the card is absent. Browse's Insights row says "N tips"
  over the Last 4 weeks preset, and nothing for none. Check: `Summary` and `browseData` tests.
- AC12 With Hide names on, no project name, path, branch or title shows on Insights, Summary's lever
  or the hash (parent AC3). Check: `anonymize` tests of the new section and of the lever.
- AC13 Filters matching nothing, and a period without usage, read as on Tokens (parent AC9). Check: a
  test each.
- AC14 `npm run bench` times Insights: its filtered 28-day range takes at most 10 % longer than the
  unfiltered one (parent AC7) and its unfiltered one at most 15 % longer than Tokens'; `summary`, kept
  and after a write, at most 10 % longer than before B86b, and at most 100 ms longer on new data.
  B86b records the figures before it. Check: the bench output, in the commit messages of B86b, B86d and
  B86i.
- AC15 Each thing on today's Insights cards is where "Cards today" says, or dropped with the user's
  agreement in B86a (parent AC10). Check: the `App` test listing the headings.
- AC16 The new answers read the stored data only and keep the loopback rules (parent AC6). Each item
  adds its CHANGELOG lines and passes `npm run lint`, `npm test` and `npm run build` with no new
  warning (parent AC12). Check: `api` tests; the commands.

## Design

- **Boards** (B86a): canvas page "Insights (B86)" (<https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV>),
  board `InChosen` and the ones titled Chosen; the page's note holds the fixed answers. Chosen: the page
  opens with the tips as a list, the figures under it; the causes sit in one card with the cache hit and
  the cache writes per day on desktop, in a card of their own without the day columns on the phone; the
  grade is a letter beside the conversation's cache hit, "7% of the cost lost" under it, and a tooltip
  says what lost means. Pictures: `.design/insights/boards/<name>-light.png` and `-dark.png`: `desk`,
  `desk-usd` (the calls, an overload), `desk-1280`, `desk-1280-five-tips`, `desk-no-tip`,
  `desk-no-match`, `desk-no-usage`, `phone`, `phone-usd`, `phone-no-match`, `phone-no-usage`,
  `phone-summary`, `phone-browse`, `grade-a`, `-c`, `-f`, `-none` and the same as `phone-grade-…`,
  `tooltips`, `feed-empty`. Not in git: `bash r.sh boards p0.json` (then `p1`, `p2`) in
  `.design/insights` renders them again.
- **Cards today**, agreed. Cache efficiency: the chart stays as the cache hit over time, with
  Input from cache as its headline; Saved joins the savings; Cost on cache writes and Cache flushes
  become the cache writes by cause. Cost per message: Over $1 becomes the feed, which keeps the time,
  project and reason; the histogram goes. Where context grows becomes what stays in the context: tokens
  added stay a column, screenshots move to its readout, the share and the card's total go. The cache
  chart's 90 % line becomes "your usual". Who spends it stays and follows the unit, its effort levels as
  rows with amounts; its total and the levels' percentages go, and its By surface, since Tokens ranks
  entrypoints.
- **Cache writes** (`core/cacheWrites.ts`), kept with the record index like the conversation table:
  each call's cause, its extra cost and what a token in its context costs to read until the next cut.
  An extended index redoes only the conversations that changed. It replaces `detectFlushes`, whose
  idle test compared with the median write: both find about the same (265 rewrites, $164, against 289,
  $171). Records and events are two files, so a read between their saves can miss a compaction: a
  conversation whose stored compactions changed is worked out again.
- **Section** (`core/insights.ts`): `RangedSummary.insights` with causes (in total and per bucket),
  baseline, feed, savings, tips, carrying cost and overloads. `insights` joins `USAGE_VIEWS`; Who
  spends it and the cache hit per bucket are named queries, with two new dimensions, `agent` and
  `effort`. A result's later reads count even past the range's end: the range picks what was added, not
  when it was read.
- **Result sizes.** A record sums a call's results per tool, so "over 10,000 tokens" is the average of
  that tool's results in the call: one large result among small ones is missed.
- **Tips on Summary.** `summaryUsage` runs the tip rules on this week and the last 4 weeks; the texts
  are the view's own. A project tip holds a name, so `anonymizeSummary` masks the lever too.
- **Deleted once unread:** `activity.cache`, `activity.messageCost` and `Breakdown`'s `agents`,
  `context`, `effort`, `subagentTypes` and `surfaces`; Tools keeps the rest until B87.2.
- **Known limits.** An event does not say that a subagent compacted, so its next call reads as growth or,
  rarely, unexplained. B94 (a 500 or a crash on a large data dir) can show on Insights as on every range
  view. An overload retried before this step stays unread.

## Checklist

- [x] **B86a** Boards and options as "Boards" says, with real figures at real sizes; ask the user to
  choose and to agree to "Cards today"; record here the chosen boards and the picture paths
  (`.design/insights/boards/`). Check: the `claude-design` skill's board checks. Visible after: the
  canvas page only. Needs you: choose the boards and agree to what is moved or dropped (stops the run).
- [x] **B86b** `core/cacheWrites.ts`: causes, extra cost, grade, reads until the next cut (AC2, AC3,
  AC7's rule); the bench before the change (AC14). Check: its tests; the kept table against one built
  from scratch, also when a compaction arrives after its call. Visible after: nothing. Needs you:
  nothing.
- [x] **B86c** `core/insights.ts`: causes, baseline, feed, savings, carrying cost and tips under a filter
  (AC2–AC8). Check: its tests. Visible after: nothing. Needs you: nothing.
  - Decided during the run: the small prompts tip saves what the main-thread calls would, not their subagents', and
    judges a prompt's size over all its main calls whatever the filters, since a new model for the prompt leaves
    subagents on theirs. Alternative: count the subagents' calls too; change it in `smallPromptTip`
    (`core/insights.ts`).
  - Decided during the run: the project tip prices the gap at each call's own write price (5-minute or 1-hour), which
    comes close to the board's amount. Alternative: the 5-minute price for all, about a third lower; change it in
    `cacheWritePrice` (`core/pricing.ts`).
  - Decided during the run: in the feed, a conversation's time is its first matching call of the range, as
    Conversations' "Started", and under a filter the baseline counts a conversation when its first main call matches.
    Alternative: its last call, and any matching call; change them in `feedOf` and `baselineOf` (`core/insights.ts`).
- [x] **B86d** The `insights` view and its section in `/api/range`, the `agent` and `effort` dimensions, the
  masker, the bench (AC12, AC14, AC16). Check: `usageQuery`, `ranged`, `api` and `anonymize` tests; the
  bench. Visible after: nothing. Needs you: nothing.
- [x] **B86e** Overload retries in `core/events.ts`, their count in the section (AC10's reading). Check:
  `events`, `scan` and `insights` tests. Visible after: nothing. Needs you: nothing.
- [x] **B86f** Insights' tips, savings, cache hit and cache writes by cause; Cache efficiency goes (AC1,
  AC2, AC4, AC8). Check: view tests; screenshots. Visible after: the new head of Insights, without
  filters until B86h. Needs you: nothing.
  - Decided during the run: on the cache hit chart, a low day's value is left out where it would print over a lower
    day's (its tooltip still gives it), and one under its dot leans away from the line where the board centres it.
    Alternative: every value, overlapping; change it in `shownValues` and `belowPlace` (`dashboard/insightsData.ts`).
  - Decided during the run: where the cache or the models came out dearer than what they are compared with, the tile
    reads "The cache adds" or "Pricier models add" with a positive amount, so it claims no saving. Alternative: keep
    the saving's label over a negative amount; change it in `SavingsCard`.
- [x] **B86g** The feed, the baseline, what stays in the context, Who spends it and the overload line;
  Cost per message and Where context grows go, and B91's pointer to `MessageCostCard` (AC1, AC5–AC7,
  AC10, AC15). Check: view tests; screenshots. Visible after: every new card, in tokens. Needs you:
  nothing.
  - Decided during the run: for a call whose reason the boards do not word, the feed reads "Large context" (reading
    its context cost the most) or "Large uncached input". Alternative: other words; change them in `feedReason`
    (`dashboard/insightsData.ts`).
  - Decided during the run: on a phone, a feed row whose line does not fit takes a second one, so its reason stays
    readable under a long project name. Alternative: cut the project name and keep one line; change it in
    `.feed-card .list-sub` (`dashboard/insights.css`).
  - Decided during the run: where the feed table is narrower than 640 px, its When column goes and the date shows under
    the name, so the name and the cost both stay in view. Alternative: scroll the table sideways, as Conversations does;
    change it in the `640px` rule of `dashboard/insights.css`.
  - Decided during the run: a picked feed list that a new range leaves empty stays picked and reads "No conversations
    far above your usual in this period." (or "No calls"). Alternative: switch to the other list; change it in
    `FeedCard`.
- [x] **B86h** The filter row and unit switch on Insights; the fields under "Deleted once unread" go (AC1,
  AC9, AC10, AC13). Check: `tabs` and view tests; screenshots. Visible after: Insights as its board
  draws it. Needs you: nothing.
- [ ] **B86i** The grade on the conversation page, Summary's Biggest lever, Browse's Insights value
  (AC1, AC3, AC11, AC12, AC14). Check: view, `browseData` and `anonymize` tests; the bench;
  screenshots. Visible after: all three. Needs you: nothing.
  - Decided during the run: the share lost under a conversation's grade is rounded down, so it never reads as the next
    grade's (4.9 % reads 4 % beside a B), and under 1 % the tile keeps "your usual". Alternative: round to the nearest
    and write "under 1 %"; change it in `lostShare` (`dashboard/conversationPageData.ts`).
  - Blocked: the item is built and sits uncommitted in the working tree, but one speed limit of AC14 fails. Right after
    new usage, `summary` takes 577 ms where AC14 allows 571 ms (519 ms before B86b, +11 %). Old and new code run in turn
    give about 505 ms against 620 ms (+22 %), so this is a real slowdown: the dashboard's load right after new usage is
    about 0.1 s slower. The time goes to the tips and cache-write causes behind Summary's Biggest lever and Browse's tip
    count. Three rounds of speed work brought it from 656 ms to 577 ms. Every other limit of AC14 is met. A write of only
    a few records is not measured. Which do you want?
    - (A) Accept the slower load after new usage: the item stays as built and AC14 allows it. The load stays faster than
      before B86b on unchanged data (415 ms against 544 ms) and on new data (756 ms against 940 ms), though the later run was on a faster machine state, so these two gains are likely overstated.
    - (B) Get back within 10 % in a further step, either by keeping the tip figures between writes (more code, and kept
      figures that must follow the data) or by fetching the lever and tip count in their own request (the API changes,
      and both appear slightly after the page).
    - Recommendation: A. The delay is hard to notice, it only follows new usage, and the code stays simpler.
- [ ] **B86j** README text; `AGENTS.md` (filters apply to `usage` and `insights`, what `summary.usage`
  masks, the Insights section beside named queries); decisions: "Tokens and Insights: upgrades by
  highest version, outliers from $1" (its pause), "A no-gap cache flush needs the lost read written
  back" (the causes), "Context added per tool" (the carrying cost) and "The server answers named usage
  queries" (the section), each rewritten in place; B86, B29 and B6 out of the backlog, the roadmap entry
  out, the parent's line ticked, this plan deleted. Check: the diff; `npm run lint`, `npm test`,
  `npm run build`. Visible after: the README. Needs you: look at Insights, a conversation page, Summary
  and Browse on your data (at the end).
