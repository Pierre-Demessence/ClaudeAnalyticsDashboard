# B52 Unused value per week

Status: B52.1 and B52.2 done (option A chosen); next: B52.3.

## Goal

The Weeks tab shows, for each week, what the part of the weekly limit left unused at the
reset was worth in plan money, and the total over the weeks shown. The week in progress
shows what its room left is worth, not a loss.

## Acceptance criteria

- AC1 WHEN a finished week has a peak %, THE SYSTEM SHALL value it at the weekly price of
  the plan it ran on (`PLAN_PRICES[plan] × 12 / 52`) × (100 − its `planPercent`) / 100; a
  week that hit the limit (`hit`) is worth exactly 0. Check: unit test (`weekHistory.test.ts`).
- AC2 WHEN a week's usage restarted (parts), THE SYSTEM SHALL add up its parts, each at its
  own plan's weekly price prorated to the part's length and its own final % (`planPercent`),
  a part that hit worth 0. Check: unit test with an upgrade and with a free reset.
- AC3 WHEN a week starts before the subscription start, THE SYSTEM SHALL count only the time
  from that start; a week (or part) that ends before it has no value. Check: unit test.
- AC4 WHEN a week has no peak %, or is estimated from transcripts that start after the
  week's start (`transcriptsFrom`), THE SYSTEM SHALL give it no value: its cell is empty, as
  a "Without the limit" cell without an estimate is, and the total leaves it out. WHEN no
  week of the range has a value, neither the column nor the total is shown. Check: unit
  test and `Weeks.test.tsx`.
- AC5 WHEN a counted week's % is estimated and its value is above 0, THE SYSTEM SHALL show
  its value with the "~" the peak % already uses, and the total with "~" when any such week
  is in it. A hit week shows "$0.00" without "~". Check: `Weeks.test.tsx`.
- AC6 WHEN the week is in progress, THE SYSTEM SHALL show the value of the room left in its
  running part (the whole week when it did not restart) as "`<amount>` left", in the
  secondary text color, and leave it out of the total. Check: `Weeks.test.tsx`.
- AC7 WHEN the Weeks tab shows a range (or its default 12 weeks), THE SYSTEM SHALL show the
  total of the finished weeks of the whole range, not only the Week list's page shown; "–"
  when only the week in progress has a value. Check: `Weeks.test.tsx` with more than 12
  weeks in a range.
- AC8 WHEN the Weeks tab is shown, THE SYSTEM SHALL lay out the column and the total as on
  the chosen board, canvas page "Unused value", board `UnusedA.dc.html` (frames embed
  `UnusedWeeks.dc.html` with `option` a): the total as a fifth tile, which spans the card's
  width on a phone; every existing tile, column and row kept as it is (the Week list still
  fits a 1280 × 720 window, side menu included, without scrolling sideways). Check: screenshots at
  1280 × 720 and 390 px wide, light and dark, with a restarted week, an estimated week, a
  hit week and the week in progress in view, each compared side by side with a picture of
  the chosen board at the same size and theme (`claude-design` skill, Board pictures).

## Design

- **Only the weekly all-models limit counts.** The 5-hour windows and the Fable cap (B14)
  sit inside it: room left there is not money left. A doc comment on the function says so.
- **A week that hit is worth 0**, by the threshold that marks it hit (Settings, default
  `DEFAULT_WEEK_LIMIT_THRESHOLD`): the reading can stop short of 100% when Claude Code
  blocks, and that last bit was not usable.
- **List prices**, monthly × 12 / 52 per week, as `planCost.ts` does without a billing
  date: credits for unused time and the billing day do not change what a week is worth.
- **Core** (`weekHistory.ts`): `WeekRow.unusedValue?: number` (USD) and
  `WeekHistory.stats.unusedValue?: { amount: number; estimated?: true; weeks: number }`
  (finished weeks only, `weeks` the number with a value; absent when none has one, so the
  existing `stats` equality tests stay valid). `WeekHistoryInput.subscriptionStart?: number`.
  A row without parts uses `plan` and `planPercent` over the whole week (a plan change
  without a restart keeps the last reading's plan, as its peak does). The week in progress
  gets the value of its last part only: its earlier parts' room is lost, but counted only
  once the week ends.
- **Subscription start**: `prepareSummary` already returns it, and `summary.ts` and
  `ranged.ts` already destructure it for the plan fit; each passes it to its
  `buildWeekHistory` call too, so the default view and a range give the same numbers.
- **UI** (`Weeks.tsx`), as on the chosen board (option A):
  - The total is a fifth tile of the Weeks summary card, "Unused value", after "Median
    cost": `formatDollars` (whole dollars, like "Median cost"), "~" when estimated, foot
    "over `<n>` weeks" ("over 1 week"), hint "What the weekly limit left unused at each
    reset was worth." A tile already sums the whole range, as the Costs tab's tiles do; a
    footer row under the paged Week list would read as the page's total. On a phone (two
    tiles a row) the fifth tile spans both columns rather than sitting alone at half width.
  - The Week list's column "Unused value" sits after "Without the limit" and before
    "Cost", next to the peak it comes from and the other dollar figure. Cells use
    `formatUsd` like "Cost" ("$4.62", "~$4.62", "$30.00 left"), so they may not add up to
    the whole-dollar tile exactly. Its `InfoTip`, two lines: "What the weekly limit left
    unused at the reset was worth." / "The week in progress: what its room left is worth."
  - Phone: the cell is a `cost-meta cost-more` item of the row's meta line, after "without
    the limit", with the unit " unused" (`--unit`); the week in progress has none, its
    text says "left"; an empty cell is hidden (`.week-table td:empty`).
  - The Peak per week chart stays as it is.
- **Weeks not listed** (no reading and no message) are not counted. With the endpoint on,
  every week has readings; without it, an idle week is missing from the list as it
  already is.
- **Not in scope**: the widget, the Plans tab, the Costs tab's tiles, a billing-cycle view.

## Checklist

### B52.1 Unused value in the week history

- [x] `weekHistory.ts`: the `subscriptionStart` input, `unusedValue` per row (parts
  prorated, clipped to the subscription start, 0 for a hit, the last part only for the
  week in progress, none for AC4's cases), the stats total over finished weeks with its
  `estimated` flag (weeks above 0 only) and `weeks` count.
- [x] `summary.ts` / `ranged.ts`: pass `subscriptionStart` to both `buildWeekHistory` calls.
- [x] Tests for AC1–AC4 and the total's rules (in-progress left out, estimated flag, count).
- [x] Check: `npm run lint`, `npm test`, `npm run build`.

Visible after: nothing: the API carries the new numbers; the tab shows them with B52.3.
Needs you: nothing.

### B52.2 Draw the column and the total

- [x] Load the `claude-design` skill. On the project's canvas (see `AGENTS.md`), a page
  "Unused value" with two boards of the Weeks tab as it is now (screenshots of the tab at
  1280 × 720 and 390 px as the reference): option A, the tile and the column (the layout
  above); option B, the column and a footer row of the Week list ("Total" in the row
  head, the amount under the column), the tiles unchanged. Each at desktop and phone
  width, light and dark, with a restarted week, an estimated week, a hit week, a week
  without a value and the week in progress.

Visible after: nothing in the app: the two boards on the canvas.
Needs you: pick a board, or ask for changes (stops the run).

Decided: the user chose option A (`UnusedA.dc.html`); `UnusedB.dc.html` is titled Rejected.
The boards draw the main column at 1280 px without the side menu: in a real 1280 × 720
window the Week list card is about 960 px wide, so the existing columns are tightened to
make room (B52.3's `weeks.css` item), and the board's column widths stand for that.
Board pictures of option A (desktop 1280 and phone 390, light and dark) are in
`C:/Users/pierr/AppData/Local/Temp/claude/s/183766264417/scratchpad/b52-boards/b52-a-*.png`;
remake them by the skill's Board pictures steps if that folder is gone.

### B52.3 Column and total on the Weeks tab

- [ ] `Weeks.tsx`: the column, its "~", "left" and empty forms, and the total tile.
- [ ] `weeks.css`: the cell's alignment and phone unit; the fifth tile spanning the row
  on a phone; retune the container-query widths of the pills and the day strip and the
  projects' cap so the table still fits at 1280 × 720.
- [ ] `Weeks.test.tsx`: AC4–AC7.
- [ ] Screenshots for AC8 side by side with the board pictures, looked at in the main
  session.
- [ ] `CHANGELOG.md` Unreleased › Added: one line (load the `user-docs` skill).
- [ ] Finish: move to `docs/decisions.md` the choices a reader would question (a hit week
  is worth 0; list prices, not the billing cycle), delete B52 from `docs/backlog.md` and
  `docs/roadmap.md`, delete this plan.
- [ ] Check: `npm run lint`, `npm test`, `npm run build`.

Visible after: the Weeks tab has an "Unused value" tile in its summary and an "Unused
value" column in the Week list.
Needs you: look at the Weeks tab on your data and say whether the amounts look right
(at the end).
