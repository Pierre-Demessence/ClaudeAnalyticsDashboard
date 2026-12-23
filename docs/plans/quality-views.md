# B87.2 Quality views

Status: approved; boards chosen. Next: finished, waiting for the user's review.

Step of `docs/plans/usage-views.md` (its Design: "Design per step", "One query", "Filters select
calls", "Hash"); answers its AC1–AC3, AC5–AC7 and AC9–AC12 for Tools, the conversation page and
Browse.

## Goal

Tools says how well the tools worked, not only what they used: which ones fail and why, which kinds
of shell command fail, how many calls a prompt takes, and how many lines changed. A conversation page
says which of its tools failed, and Browse gives the share of failed tool calls.

## Changes to the parent (written into it)

- **One query** gains a second exception: a call can hold several tool calls, so "tool" is no
  dimension of a query (each call has one value of each). What Tools counts per tool, per command kind
  and per prompt is one `tools` section of `/api/range`, computed for `view=tools` only, under the same
  filters.
- **Counts** (AC2): tool calls, failures, lines and calls per prompt read the same under either unit,
  as conversations and prompts already do.
- **Filters select calls** gains an exception: the size of a prompt counts all its calls, since a part
  of a prompt cut by a model or a date says nothing of how long prompts run.
- "Steps per prompt" reads "calls per prompt", the word of every new screen.
- B87.2 answers parent AC6 and AC7 too (a new section, filtered).

## What the data holds (28 days, 112,450 calls, all with the quality fields)

| Figure | Measured |
| --- | --- |
| Tool calls | 175,819 over 37 tools (an MCP server's tools as one); Bash 52,800, Read 43,776, Grep 19,927, Edit 19,889 |
| Failed | 4,657, 2.6 % (3.7 % the 28 days before); Bash 1,908 (3.6 %), PowerShell 1,558 (14.7 %), playwright 452 (4.1 %), StructuredOutput 179 (8.8 %), Monitor 38 (13.3 %) |
| Why | command failed 47 %, blocked 29 %, wrong input 10 %, other 7 %, not found 3 %, timed out 3 %, refused by the user 0.6 % |
| Shell commands | 63,394: read 23,302, run 12,515, git 10,360, edit 7,653, system 2,430, other 2,111, check 1,963, test 1,725, build 761, web 407, install 167 |
| Failed per kind | other 11.7 %, system 10.8 %, edit 10.3 %, run 10.2 %, test 8.9 %, check 7.0 %, install 7.0 %, web 3.4 %, git 3.2 %, build 2.9 %, read 1.4 % |
| Calls per prompt | 1,695 prompts: median 13, 90 % under 70, longest 1,446, subagents' calls included; 1 call 6 %, 2–5 20 %, 6–10 19 %, 11–25 23 %, 26–50 17 %, 51–100 9 %, over 100 6 % |
| Interrupted | 13 calls; at most one on any day |
| Lines | +216,735, −16,801 |
| Skills | 22, 36 % of the tokens: commit 2.3B ($641), worktree-task 1.5B ($343), claude-design 697M ($295), user-docs 629M ($164), /run-plan 479M ($114), pc-load 457M ($131) |
| Output | thinking 48 %, tool calls 51 %, reply text 1 % |
| Conversations | 439 of 664 have a failure; median 2, highest 136 |

**Failures per command kind.** A call stores its failures per tool and its commands per kind, not the
two together. When all the commands of a call are of one kind, its shell failures are of that kind:
this holds for 92 % of the commands and 93 % of the shell failures. So a kind has a share of failures
(measured on those calls), but no exact count of them.

## Acceptance criteria

- AC1 Tools and the conversation page's Tools card match the boards chosen in B87.2a, side by side with
  their pictures, light and dark, at 1920 and 390 px, and fit 1280 × 720 without a clipped control;
  Browse's row does at 390 px, the phone alone having it (parent AC11). Check: screenshots beside the pictures.
- AC2 A tool call failed when its result is stored as an error, whatever the kind, blocked and refused
  calls included. A share of failures is failed results over results, over calls with the quality
  fields only, on every screen. Check: core tests with a mix of covered and uncovered calls, and a call
  whose result has not arrived.
- AC3 Tools lists each tool (an MCP server's tools as one) with its calls, its share of failures and its
  output in the unit. The list can be ranked by calls or by failed calls: on the data above, Monitor (285
  calls, 38 failed) is then among its first 10 rows. On desktop every column but the name sorts, by a click
  on its header, and the bar draws the sorted figure; the phone has a By calls | By failed switch, and the
  output under each name. A tool's failures by reason are in its row's readout. Check: core tests; a view
  test of both ranks.
- AC4 Tools gives the failures by reason, largest first, a reason without a failure left out; they sum
  to all failures of the range. Check: a core test of the sum; a view test of every label.
- AC5 Tools gives the shell commands by kind, with each kind's calls and share of failures. The share
  is that of AC2 over the Bash and PowerShell results of the calls whose commands are all of that kind; a
  kind with fewer than 20 such results shows no share. Check: core tests (one kind, two kinds with a
  failure, both shells in one call, a command without its result yet, 19 and 20 results).
- AC6 Calls per prompt gives the median (on the tile only), the 90th percentile and, per band, the share of
  the prompts beside the share of the calls they made, over the prompts that Tokens counts for the same
  range and filters. A prompt's size is all its calls, subagents' included, whatever the range and the
  filters. Under 10 prompts the 90th percentile is absent, as on Conversations. The bands are 1, 2–5, 6–10,
  11–25, 26–50, 51–100 and over 100 calls. Check: core tests (a turn Claude Code started, a subagent, a
  prompt over the range's edge, a filter); a test that the count equals the `prompts` measure.
- AC7 Interruptions and lines added and removed sum the matching calls of the range. Check: core tests.
- AC8 Skills and commands ranks what ran under each by tokens or API $, with the number of prompts it
  ran in; the largest 8, the rest as one row, then No skill, unscaled and without a number of prompts (a
  prompt can run in several rows, so they would not add up). Check: core and view tests, in both units.
- AC9 Where output goes gives thinking, reply text and tool calls, in output tokens or their API price;
  the parts sum to the range's output, and calls stored without tool detail show as Untracked. Check:
  core tests of both sums; a view test in both units.
- AC10 Once 1 call in 100 of a period lacks the quality fields (the rule of Prompts on Tokens,
  `lacksPrompts`), no count built on them shows: the tiles but Tool calls and the prompts per skill read "—"
  without a change, the interruptions go with the content of their card; the reasons, the shell commands and
  calls per prompt read "Not recorded for all of this period."; a tool's readout leaves its reasons out, and
  the list ranks by calls only. A tool's share stays, over the covered calls, and shows "—" only when none
  is covered. Check: view tests at, over and under the limit, and with no covered call.
- AC11 Tools has the filter row and the unit switch, kept in the hash and carried as on Tokens, and
  every card follows them (parent AC1, AC2). Check: `tabs` tests; a view test per card that a filter
  changes its numbers.
- AC12 The conversation page's Tools card shows each tool's failed calls beside its calls, and their
  reasons in the row's readout; a tool without a failure shows none. A conversation past the limit of
  AC10 shows no failure figure at all. Its failures sum to those of the conversation. Check:
  `conversation` and page tests.
- AC13 Browse's Tools row reads "2.6% failed": the share over every call of the Last 4 weeks preset, as
  Tools shows it there without a filter; nothing without a covered result. Check: `browseData` test
  against the Tools figure.
- AC14 With Hide names on, no project name, path, branch or title shows on Tools or in its hash (parent
  AC3); tool and skill names stay, as today. Check: an `anonymize` test that a `view=tools` answer
  seeded with names holds none.
- AC15 Filters matching nothing, and a period without usage, read as on Tokens (parent AC9). Within
  the limit of AC10, a period without a failure says "No tool call failed in this period." in place of
  the reasons, and one without a shell command has no commands card. Check: a test each.
- AC16 `npm run bench` times Tools: its filtered 28-day range takes at most 10 % longer than the unfiltered
  one (parent AC7), its unfiltered one at most 15 % longer than Tokens', and `summary`, kept and after a
  write, at most 5 % longer than before. The kept times decide the first two. Check: the bench output,
  before in B87.2b's commit message, after in B87.2c's and B87.2f's.
- AC17 Each thing on today's two cards is where "Cards today" says, or dropped with the user's agreement
  in B87.2a (parent AC10). Check: the `App` test listing the headings.
- AC18 The new answers read the stored data only and keep the loopback rules (parent AC6). Each item
  adds its CHANGELOG lines and passes `npm run lint`, `npm test` and `npm run build` with no new warning
  (parent AC12). Check: `api` tests; the commands.

## Design

- **Boards** (B87.2a). The options start from the screen `tools` of the canvas page "Usage layout (B83)"
  (`.design/usage-layout/render/UsageScreen.dc.html`), redrawn with real figures:

  | The sketch | Drawn in the options |
  | --- | --- |
  | Tiles: Tool calls, Failed, Interrupted, Lines changed | Tool calls, Failed, Lines changed, and Calls per prompt (new: the median and its change, no sparkline); Interrupted moves under calls per prompt: at 13 in 28 days, a trend says nothing |
  | Tools, ranked by calls, "188 failed" | the same with the share of failures, since counts alone put Bash first and hide PowerShell's 14.7 % |
  | Bash commands by kind, "96 failed" | the real kinds, PowerShell included, titled Shell commands, with a share and no count |
  | Skills and commands: runs, tokens | prompts instead of runs, which are not stored |
  | Subagents | not drawn: Insights' Who spends it has them |
  | (absent) | why calls fail; how calls per prompt spread; where output goes |

  Chosen, on desktop and phone (canvas page "Quality (B87.2)",
  <https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV#page-quality>, the boards titled Chosen; the page's
  note holds the fixed answers): the tools as one sortable table; the reasons and the shell commands in
  cards of their own; calls per prompt as paired bars, prompts beside calls. The rows of the grid: Tools
  7 | Shell commands 5; Why calls fail 5 | Skills and commands 7; Calls per prompt 7 | Where output goes
  5. Without a shell command: Tools 7 | Why calls fail 5; Skills and commands 12. On the phone: Tools, Why
  calls fail, Shell commands, Calls per prompt, Skills and commands, Where output goes. Untracked has a gray
  of its own (`#c6cad1` light, `#50545e` dark), since the border color vanishes on a dark card.

  Pictures: `.design/quality/boards/<name>-light.png` and `-dark.png`: `desk` and `phone`, each also as
  `-failed` (ranked by failed calls), `-usd`, `-uncovered`, `-no-failure`, `-no-shell`, `-no-match` and
  `-no-usage`; `desk-1280`, `phone-browse`, `conversation`, `phone-conversation`, `readout-tool`,
  `readout-skill`, `readout-conversation`, `shell-few` (kinds under 20 results). Not in git: `bash r.sh
  boards p0.json` (then `p1`, `p2`) in `.design/quality` renders them again.
- **Labels.** Reasons: Command failed (`failed`), Blocked before running (`blocked`), Wrong input
  (`invalid`), Not found (`missing`), Timed out (`timeout`), Refused by you (`rejected`), Other error
  (`other`). Kinds: Read files, Run programs, Git, Change files, System, Lint and types, Tests, Builds,
  Web requests, Installs, Other.
- **Cards today**, agreed. By skill or command: Cost becomes the figure in the unit, with
  its share of the total in the readout; the Output column goes. Where output goes: thinking, reply text
  and the total of tool calls stay as one card; its tools join the Tools card as each tool's output, so
  that tools are listed once.
- **Queries** (`core/usageQuery.ts`, `usageQueries.ts`). New sums: `toolCalls`, `toolResults` and
  `toolErrors` (covered calls only, for the share), `linesAdded`, `linesRemoved`, `interrupted`. New
  dimension `skill` (`sessionSkills`). `tools` joins `USAGE_VIEWS`, with named queries for the tiles
  (range, previous period, per day or weekly window) and for skills. `fourWeeks` gains the two sums of
  the share for Browse.
- **Section** (`core/toolUse.ts`): `RangedSummary.tools`, one pass over the matching calls: per tool its
  calls, covered results, failures by reason, output tokens and cost; per command kind its count and the
  results and failures of the calls of that kind alone; the output's parts; the calls-per-prompt spread
  (`spreadOf`) with each band's share of the calls and its median over the previous period.
  `conversation.ts` counts a tool's failures with the same helper.
- **Deleted once unread:** `Breakdown`'s `noSkill`, `otherSkills`, `output`, `skills` and
  `thinkingShare`, with `SkillCard`, `OutputCard`, `skillRows` and their styles; `breakdown.total` stays.
- **No scan change.** Storing failures per kind would cover the last 8 % of the commands, for a
  `SCAN_FORMAT` bump that re-reads every transcript and leaves the calls whose transcript is gone unknown.
- **Tools per prompt** is not drawn: it follows calls per prompt closely (median 18 against 13), so it
  would say the same thing twice.
- **Known limits.** A failed test run counts as a failed command, as Claude Code records it. B94 (a 500
  or a crash on a large data dir) was seen inside `splitOutput`, which this section calls: it can show
  on Tools as it does today.

## Checklist

- [x] **B87.2a** Boards and options; the user chose and agreed to "Cards today" (see "Boards").
- [x] **B87.2b** The bench before any change (AC16); the new sums, the `skill` dimension and the shared
  helper that counts failures (AC2, AC7, AC8). Check: `usageQuery` tests. Visible after: nothing: no view
  asks for them. Needs you: nothing.
- [x] **B87.2c** `core/toolUse.ts`, the `tools` view with its named queries and its section in `/api/range`,
  the bench modes (AC3–AC6, AC9, AC14, AC16, AC18). Check: `toolUse`, `usageQueries`, `ranged`, `api` and
  `anonymize` tests; the bench. Visible after: nothing. Needs you: nothing.
- [x] **B87.2d** Tools joins `FILTER_TABS`, which gives it the filter row and the unit switch and makes the
  client ask `view=tools` (`useHistoryView`); its tiles, the Tools card, skills and where output goes
  replace today's two cards; the fields under "Deleted once unread" go (AC1–AC3, AC7–AC11, AC15, AC17).
  Tests that use Tools as the tab without usage queries or filters (`history`, `tabs`, `App`) take Weeks.
  Check: those and view tests; screenshots. Visible after: Tools with filters, failures per tool and the
  tiles. Needs you: nothing.
  Decided during the run: the info icons of the old cards are gone (a tool's output is an estimate; what
  "Untracked" means; a skill counts what ran until your next prompt), because the chosen boards draw none.
  The alternative keeps an icon beside each card's title; ask for it and it is an `InfoTip` in that card.
  Decided during the run: the readouts of a tool and of a skill are the app's tooltip (the theme's card
  color, above the row), not the boards' dark bubble under it, so that these rows read like every other
  readout. The alternative is a dark variant of the `.tip` style placed under the row; ask for it to get
  the boards' look.
  Decided during the run: past AC10's limit only the failure columns stop sorting, and Calls and Output
  still sort, since "ranks by calls only" is read as no rank by failures and the output needs no quality
  field. The alternative stops Output sorting too: give its column `sorts: known` in `ToolsCard`.
- [x] **B87.2e** Why calls fail, the shell commands and calls per prompt with the interruptions (AC1,
  AC4–AC7, AC10, AC11, AC15, AC17). Check: `App` and view tests; screenshots. Visible after: Tools as its
  board draws it. Needs you: nothing.
  Decided during the run: a period with no prompt of yours (a model filter that leaves subagents' calls alone, say) shows
  "No prompt in this period." in place of the calls-per-prompt chart, with the interruptions still counted, since seven
  empty bands say nothing. The alternative draws the empty chart: drop the `count > 0` test in `PromptsCard`.
  Decided during the run: in a window about 768 to 800 px wide the Tools card draws no bar, so no red one when ranked
  by failed calls, because the bars ran under the call counts there. The alternative keeps them by narrowing the figure
  columns at that width, in place of the `@container (max-width: 481px)` rule of `tools.css`.
- [x] **B87.2f** Failures on the conversation page's Tools card, Browse's Tools value (AC1, AC12, AC13,
  AC16). Check: `conversation`, page and `browseData` tests; the bench; screenshots. Visible after: both.
  Needs you: nothing.
  Decided during the run: Browse gives no Tools value once 1 call in 100 of the last 4 weeks lacks the quality fields,
  because the Failed tile of Tools reads "—" there and AC13 asks for the figure Tools shows. The alternative gives the
  share over the covered calls, as a tool's row does: drop the `lacksPrompts` test in `browseData.ts`.
  Decided during the run: the Tools card keeps the app's sizes where its board differs (rows 32 px apart against 30, a
  180 px name column against 170 on desktop, 10 px between columns against 12, or 8 on the phone, and a first row 7 px
  lower), because they are the sizes of the ranked lists and of this page, which Skills and commands beside it shares.
  The alternative takes the board's on both cards, so that they stay alike: in `conversationPage.css`, no gap between
  their rows, `--rank-name: min(170px, 40%)`, the board's column gaps and a card head without its 30 px minimum.
- [x] **B87.2g** README (what Tools shows, the views with filters); `AGENTS.md`, edited in place since it
  is at its 200 lines (the `tools` section beside `insights`, on the Conventions and `/api/range` lines);
  decisions: "The server answers named usage queries" (the section), rewritten in place, and one new
  entry, the share of failures per command kind and why it is not stored. On "finish": B87 out of the
  backlog and the roadmap, the parent's line ticked, this plan deleted. Check: the diff; `npm run lint`,
  `npm test`, `npm run build`. Visible after: the README. Needs you: look at Tools, a conversation page
  and Browse on your data (at the end).
