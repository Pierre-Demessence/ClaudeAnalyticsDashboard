# B59 UI polish after the redesign

Status: finished, waiting for the user's review ("finish" deletes this plan and B59).

## Goal

Fix what the redesigned tabs still get wrong at 1280–1920 px and on a phone: a table wider than
its card, a red week that reads below the limit, overlapping version labels, a cut date field,
cards left half empty beside taller ones, a tag repeated on every row, a verdict said twice, and
one bar drawn in the button ink instead of a chart color.

## Acceptance criteria (every item)

- AC1 At 1280 × 720, 1440 × 900 and 1920 × 1080, light and dark: no table or form is wider than
  its card, and no card in a `CardGrid` row is left more than about a third empty beside its
  neighbour (pair cards of similar height, or give one card the whole row).
- AC2 On a phone (390 × 844) each changed card still stacks and fits (`scrollWidth` 375 at 390).
- AC3 Data is drawn in `--series-*`, `--accent-soft`/`--estimate-fill` (estimates) or
  `--critical` (limit), never `--accent`; stripes only mean an estimate (blue) or over the limit
  (red). No new hard-coded color.
- AC4 Nothing shown today is lost unless the item names it as dropped; Hide names still masks
  every project name and title.
- AC5 Lint, tests and build pass; each item adds or updates tests for what it changes (component
  tests in the tab's `*.test.tsx`).

## Items

- [x] B59.1 Weeks
  - Week list: fits its card at 1280, 1440 and 1920 (today the Projects column is cut and the
    table scrolls sideways at 1440). Cap the Projects cell like the Costs tables
    (`src/dashboard/costs.css`, `.cost-scroll` with `container-type: inline-size` and a
    `clamp(…, …cqi, …)` max-width with an ellipsis) and show the full list through `useTip`;
    the other columns keep their content.
  - A restarted week that hit the limit of the plan it ran on before a plan change (the
    "plan change" week of 21 Oct: red at 77% because one part hit Pro's 100%, while the bar shows
    the peak converted to the current plan; `hitOf`, `src/core/weekHistory.ts`) says so: the
    chart column's tooltip and the list's peak cell tooltip name the plan whose limit was hit
    ("Hit the Pro limit before the switch to Max"), and the chart legend reads
    "hit the limit (98% or more of the plan then)", with the threshold from Settings as today.
  - Added by the user during the run: the Peak per week chart shows less (one bar per week, the
    limit line, three legend entries, a 110% top; no without-the-limit boxes, typical-week line or
    projected outline, which the week list and the Overview keep) and its tooltip is at most three
    lines; the week list keeps one line per row, with a compact sessions mark.
  - Decided during the run: week pills show their icon only when the list is 400–1000 px wide
    (labels stay for screen readers and in tooltips); "in progress" gets a clock icon; a live or
    early reading carries no "estimated" note (its "~" says so). Change in `weeks.css`/`Weeks.tsx`.
  - Visible after: the Weeks list fits at 1440 and the 21 Oct week explains its red bar.
  - Needs you: nothing (the user checks the result at the end).
- [x] B59.2 Activity
  - Daily usage chart: the Claude Code version labels leave the top of the chart (13 overlap on
    "Last 4 weeks"). The dashed lines stay; the version shows in the hover tooltip of the day it
    falls on ("Claude Code 2.1.325"), and the legend keeps "Claude Code upgrade". Update the
    CHANGELOG line about labels moving to a second row.
  - "When you work": the heatmap fills its card's height (rows grow with the card), so the card
    beside the taller usage chart is not half empty.
  - Visible after: a clean top on the Activity chart and a full "When you work" card.
  - Needs you: nothing.
- [x] B59.3 Tokens
  - "Where output goes": the per-row "tool call" tag goes; rows are grouped under two small
    headings, "Text" (Thinking, Reply text) and "Tool calls" (the tools, "Other tools" last).
  - "By effort level" stops being its own card: it becomes one split bar (the look of the
    "Main agent / Subagents" bar) inside "Who spends it", headed "Main agent, by effort level".
  - "Who spends it": the Main agent part is drawn in `--series-1` (today `--accent`, the button
    ink) and the Subagents part in `--accent-soft`, text readable on both in both themes.
  - Layout: "Where output goes" (6) beside "Where context grows" (6); "Cost per message" (6)
    beside "Who spends it" (6); "Cache efficiency" (12, its four tiles in one row beside or above
    the chart); "Model ratios" (12). Section headings follow: "Output and context", "Cost",
    "Cache", "Models".
  - "Cache efficiency" chart: a line of the daily share of input read from cache, day labels as
    weekday and date ("Wed 2"), the 90% reference line kept, days under 80% marked red as today;
    the y scale starts near the lowest day (not a fixed 50%) so the line is not squeezed into
    the top band.
  - Visible after: the Tokens tab in its new order, with no half-empty card.
  - Needs you: nothing.
- [x] B59.4 Plans
  - Best plan card: the verdict that repeats the best plan's own card ("Fits every week and
    session…") goes; the card keeps the plan, the switch pill, the price difference and the
    note on plans measured on a smaller one. It takes the whole row.
  - "What if Opus ran on Sonnet?": its own card goes; the same toggle (None, 25%, 50%, All, with
    its info tip) sits at the right of the Plans title row on a wide window, and at the top of
    the tab's content on a phone.
  - Visible after: one card less on Plans, the what-if toggle in the title row.
  - Needs you: nothing.
- [x] B59.5 Calibration
  - The "Calibration" and "Collection" cards merge into one card titled "Calibration", the
    tiles first, then the fit lines, then the collection lines; it sits beside "Limit drift".
  - "Readings" takes the whole row, so its "Add a reading" form shows the full "Weekly reset"
    date and time (today cut to "21:(" at 1440); "Plan history" keeps the whole row below.
  - Visible after: Calibration in three rows, the reset field whole.
  - Needs you: nothing.
- [x] B59.6 Follow-ups after the user's look
  - Tokens: "Where output goes" drops the visible "Where it goes" column head (kept for screen
    readers). The effort bar hides a level that rounds to 0%, shows with a single level, and
    shades each level by name on the `--heat-1`…`--heat-5` ramp (low lightest in light theme), so a level keeps its shade across ranges.
  - Weeks: the median line comes back on Peak per week ("median 83%", legend "median week");
    the column tooltip opens with the week's dates in bold and drops "Peak X%"; the week list's
    date tooltip drops cost, messages and sessions, which the row shows.
  - Visible after: the changes above on Tokens and Weeks.
  - Needs you: nothing.
- [x] B60 Backlog: "Model ratios" may fit Calibration better than Tokens (an idea, not built).
  - Visible after: nothing: a backlog line.
  - Needs you: nothing.

## Decisions

- The Readings table keeps its "Claude Code share" column: it already hides when every reading
  has the same share (`ReadingsCard.tsx`, `isUniform`), and some older readings differ.
- One commit per item, after its review; CHANGELOG lines are written with each item.
