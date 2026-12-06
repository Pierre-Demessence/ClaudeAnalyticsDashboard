# B56 Dashboard redesign: side menu, status bar and the Tiles look

Status: finished, waiting for the user's review.

## Goal

Every tab takes the layout and look decided on the canvas: a side menu with a user menu, a
limit status bar, pages up to 1760 px wide, a phone layout with a bottom bar, and the
"Tiles, revised" look in light and dark. The tabs become Overview, Activity, Costs, Tokens,
Weeks, Plans and Calibration. Nothing shown today is lost unless this plan names it as dropped.

## Design source

Canvas <https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV> (maintainer only), drawn and chosen
before this plan: page "Layout redesign" (boards "Chosen", "Chosen phone", note `layout-brief`),
page "Look round 2" (board "Chosen: Tiles, revised", note `look2-brief`), page "Chosen look: every
tab" (note `screens-brief`; one board per tab; "Tokens: A chosen (top)"; "Weeks, chosen"; "User
menu and Settings dialog"; "Phone"). Boards titled Rejected are not built.

A local copy for agents, git-ignored because the screenshots hold the maintainer's figures:
`.design/dashboard-redesign/boards/` (`Screen<Tab>-0.jpg` light, `-1.jpg` dark, 1920 px wide;
`ScreenMenus-0/1` user menu, `-2/3` Settings; `ScreenPhone-0..4` Overview, Costs, More sheet,
My dashboard sheet, Range sheet, `-5..9` the same dark) and `.design/dashboard-redesign/source/`
(the boards' code: `kit.js` `tk()` holds every color of both themes, `ui()` every size and weight;
`<tab>.js`/`.html` each card's content; `meter-logic.js` the meter and its labels).

Binding: which cards a tab holds, their order, what each card holds, the shell, the tokens.
Sample: every number, name and date. Where the app's wording changed after a board was drawn,
the app wins: the room left reads in % of the weekly limit a day (decisions.md, "API-equivalent
cost as the usage unit"), never the boards' "$104/day".

"Board compare": screenshots at 1920 × 1080, 1280 × 720 and 390 × 844, light and dark, looked
at in the main session beside the board's screenshot, on a copy of the data dir (`CCA_DATA_DIR`)
with the usage endpoint off in the copy's settings. At 390 px it also asserts in the page that
`document.documentElement.scrollWidth <= 390`.

## Acceptance criteria

Look and kit

- AC1 THE SYSTEM SHALL use the colors of `kit.js` `tk()` for both themes, written as CSS
  variables in both dark blocks of `styles.css`, with the ink color as the accent, and Figtree
  from the app's own bundle. Check: board compare; the network log shows no request leaving the
  loopback host.
- AC2 Sizes follow `kit.js` `ui()`: 14 px body, 15 px/600 card titles, 11 px/700 uppercase tile
  and table-head labels, 22 px/600 tile values, 10 px card radius with a 1 px border, 8 px tiles
  on the inner color, buttons 32 px high with a 1 px border and a 2 px bottom shadow. Check:
  board compare.
- AC3 Model colors and patterns stay as `models.ts` and `Patterns.tsx` define them; estimates
  stay hatched blue; red means over or failing, green fits or OK, amber a warning; each verdict
  has its own icon (check circle, triangle, info circle) and a bold title. Check:
  `models.test.ts` unchanged; board compare; the `color-pairs` check on any color that differs
  from `tk()`.

Shell

- AC4 WHEN the window is 768 px wide or more, THE SYSTEM SHALL show a sticky side menu with a
  border on its right, the brand name from `brand.json`, the seven tabs in order with Lucide
  icons and the open one highlighted, and the user menu button ("My dashboard", plan) at its
  bottom without a border of its own; content is at most 1760 px wide. Check: App test (order,
  `aria-current`); board compare "Overview".
- AC5 WHEN the user menu opens, THE SYSTEM SHALL show the plan and the collector status ("Collector
  OK · ran (time) ago" with a green dot when `status.lastError` is absent, else "Last run failed"
  with a red dot and the error behind an `InfoTip`), then Settings, Hide names (a switch) and Theme
  (Light / Dark). Enter or Space opens it, arrow keys move, Escape closes it and returns focus.
  Hide names masks what the eye button masks today. Check: component test; `anonymize.test.ts`
  unchanged; board compare "User menu and Settings dialog".
- AC6 WHEN a tab other than Overview is open at 768 px or more, THE SYSTEM SHALL show the status
  bar: weekly mini bar with used % and projection, the status pill with the cap time, the room
  left a day as the Overview words it, the 5-hour mini bar with % and reset time, the last reading
  and Refresh. Without a reading the weekly part shows the estimate with "≈" or "No reading yet";
  without a forecast the projection and pill are absent; without a 5-hour session the 5-hour part
  is absent; a stale reading adds "≈" and the warning icon. Overview shows the last reading and
  Refresh in its title row instead; the phone has no status bar. Check: App test for each state;
  board compare "Costs".
- AC7 WHILE a refresh or save runs, THE SYSTEM SHALL disable Refresh and spin its icon; Refresh
  keeps today's tooltip about the endpoint's rate limit; a failed request shows today's error
  text as an alert under the title row. Check: App test.
- AC8 WHEN Settings is picked, THE SYSTEM SHALL open a dialog holding what `SettingsCard` holds
  today (plan, the callout when Claude Code reports another plan, the usage endpoint switch with
  its confirmation, the check interval, the advanced limit-hit thresholds). Cancel discards;
  Save saves, closes the dialog and confirms with a toast that leaves on its own; a failed save
  keeps the dialog open with the error. Check: component test; board compare.
- AC9 Tabs are `#/overview`, `#/activity`, `#/costs`, `#/tokens`, `#/weeks`, `#/plans`,
  `#/calibration`; any other hash, the old `#/usage`, `#/breakdown` and `#/sessions` included,
  opens Overview. Check: `tabs.test.ts`.
- AC10 WHEN a history tab (Activity, Costs, Tokens, Weeks) opens without a range in the hash,
  THE SYSTEM SHALL use its own preset, highlighted in the title row's picker: Activity "Last 4
  weeks", Costs and Tokens "This week", Weeks "Last 3 months". A range the user picked is carried
  to the other history tabs by their links, as today. The picker holds the presets, Custom (with
  its date fields), arrows that step one period and the dates; no "Default" choice. On the first
  open of a range the content area shows "Loading…"; later loads dim the previous data as today.
  Check: `RangePicker.test.tsx`, `history.test.tsx`, `tabs.test.ts`.
- AC11 WHEN the window is under 768 px, THE SYSTEM SHALL show the phone shell: a large title with
  Refresh and My dashboard, a range button on history tabs opening a range sheet (presets and
  Custom, a check on the current one), and a bottom bar (Overview, Activity, Costs, Weeks, More)
  whose More sheet lists Tokens, Plans and Calibration, with More highlighted on those. My
  dashboard opens a sheet with the plan and status, Hide names, Theme and Settings. A sheet closes
  on a scrim tap, Escape or a swipe down. Check: component test; board compare "Phone".
- AC12 WHEN the window is 390 px wide, THE SYSTEM SHALL fit every tab without a horizontal page
  scroll; table rows stack as on `ScreenPhone-1` (Costs). Check: board compare's `scrollWidth`
  assertion on each tab. B56.4 delivers the generic stacking (`TableScroll`); each of B56.6 to
  B56.11 delivers its board's phone rows (a bar under the title, a meta line) wherever the board
  differs, replacing `TableScroll` for that table.
- AC13 WHEN every row of a table holds the same value in a column (source, surface, effort,
  Claude Code share), THE SYSTEM SHALL hide that column; a card whose only row would say so is
  hidden. Check: unit test of the helper; tab tests.
- AC14 A card's explanation sits behind its `InfoTip`; visible text under a title stays only for
  a limit, cost or consequence the user acts on. Text pointing to a place moves with it (the
  endpoint and plan now in Settings, model ratios on Tokens). Check: review against the boards;
  `grep -nE '<[a-z]+[^>]* title=' src/dashboard` finds nothing; `grep -nE "Calibration tab|in
  Calibration|Breakdown|#/(usage|breakdown|sessions)" src/dashboard` finds no link or text.

Tabs

- AC15 Overview: the weekly and 5-hour cards share one structure so their parts line up, as
  board "Overview": head; the status tile beside the Resets tile; the Use left tile with the "If
  you only use" grid of the four models, the current one outlined and a model flagged `lasts`
  reading "lasts"; the meter with its inline labels as `look2-brief` describes; the advice line
  only when there is something to do. Status tile titles by verdict: "Cap likely" or "Limit
  reached" (red, triangle), "Tight" (amber, info circle), "On track" (green, check circle), "Not
  enough history" (neutral, info circle), with the cap time or "lasts the window" under it.
  Under 768 px the meter names its parts in a legend row under the bar. Empty and estimate
  states keep today's texts and warning icon. Check: `Overview.test.tsx` (tile tops of both cards
  aligned is a board-compare point), `Meter.test.tsx`; board compare "Overview", "Phone".
- AC16 Overview's This week card reads the in-progress row of `summary.weekHistory`: API value,
  sessions with the blocked count, messages, active time (`CurrentWeek.activeMs`) and the top
  projects (up to 4). Without that row it shows "No messages this week yet." At a window under
  1440 px it takes a full row under the two limit cards. The model ratio line leaves Overview.
  Budget pacing keeps its series and legend. Check: Overview test, with Hide names masking the
  projects; board compare.
- AC17 Costs: four tiles (API value, with the weekly % under it for "This week" and the cost a
  day otherwise; "(plan) for these days" with "n days"; value for the price; conversations with
  messages); By project (cost-by-model bar, cost, share, cache); By skill or command (bar, output,
  cost, share, then "Other skills (n)" and "No skill" muted last); Most expensive conversations
  (title with project and branch, started, duration, messages, models bar, subagents %, cost),
  20 of them, 10 a page. Check: tab test; board compare "Costs".
- AC18 Activity: Daily usage by model (Dollars/Tokens, Day/Week, Claude Code upgrades marked; a
  version label that would overlap the previous one moves to a second row), When you work
  (heatmap, busiest hour, scale), 5-hour sessions (four tiles and a 7-day timeline with its own
  arrows, starting on the range's last 7 days), and the Session list of those 7 days, 10 a page.
  The tiles and the list follow the 7 days shown. Check: unit tests of the label rows and the
  7-day stats; tab test; board compare.
- AC19 Tokens: four sections in order: Output (Where output goes with the thinking share in its
  head, By effort level), Context and cache (Where context grows; Cache efficiency as dots on a
  scale zoomed around the fixed 90% reference, with its tiles and flushes), Cost (Cost per message
  with its outliers; Who spends it: main vs subagents, subagents by type, by surface), Models
  (Model ratios). Check: board compare "Tokens: A chosen (top)".
- AC20 Weeks: four tiles (weeks, hit the limit with blocked, median peak with the without-the-
  limit median, median cost); Peak per week (estimated weeks hatched, limit hits red, a dashed
  outline to how far a capped week would have gone, this week's projection outlined, typical and
  limit lines); the Week list: week with its plan-change and usage-reset pills, each day as a heat
  cell on one blue ramp with its legend, peak bar, without the limit, cost, sessions with the
  hit/blocked pill, messages, projects, source. The without-the-limit figures cover every week of the range. Check: tab test; board compare
  "Weeks, chosen".
- AC21 Plans: best plan beside What-if; three plan cards (typical and busiest week meters with
  the limit mark, facts, verdict; the current plan outlined); "Each past week on (plan)" with its
  plan toggle; How far to trust the conversions as dots on a scale with the likely range and the
  advertised mark. Check: tab test; board compare "Plans".
- AC22 Calibration: Limit drift as dots on a scale zoomed around the usual ratio (±15% band,
  points outside it square and red, the drift sentence when there is one), the fit tiles and
  facts, Readings with Show more and the add form, Collection, Plan history with its add form; no
  settings card. Check: tab test; board compare "Calibration".

Data and build

- AC23 `CurrentWeek.activeMs` is the active time so far in the current window, pauses over
  15 minutes excluded as in active pace; `FamilyActiveLeft.lasts` is set when `ms` reached the
  time to the reset. Check: unit tests.
- AC24 `RangedSummary.planCost` counts the days from the latest of the range's start, the first
  message and the subscription start (the first message alone without a subscription start) to
  the range's end or now, each day at the plan active then × 12 / 52 / 7 of its monthly list
  price (a week's list price, a day at a time); `ratio` is the range's API value over that cost,
  absent at 0; `plan` is the plan when one covers those days, else absent ("Plans for these
  days"). Check: unit tests for a plan change inside the range, a range longer than the data, a
  range before the subscription and no subscription start.
- AC25 `Breakdown.total.conversations` counts the conversations with a message in the period;
  `Breakdown.conversations` holds the 20 costliest. `RangedSummary.planFit` is built from the
  range's weeks, so without-the-limit figures exist for every listed week. Check: unit tests.
- AC26 `package.json` keeps no `dependencies`; lint, tests, build, `npm run pack:check` and
  `npm audit --audit-level=moderate` pass. Check: those commands.

## Design

- **Libraries.** `@base-ui/react` 1.9.0 (unstyled, accessible, one tree-shaken package; Menu,
  Dialog, AlertDialog for `ConfirmDialog` and the endpoint confirmation, Drawer with swipe to
  close, Toast, Switch) and `@fontsource-variable/figtree` 5.3.0 (OFL). Both pass the 7-day age
  gate, go in devDependencies and are bundled into `dist/` like React; approving this plan approves
  them. Base UI gives behavior only, so the look is the project's own CSS from `kit.js`. Rejected:
  shadcn/ui, which needs Tailwind v4 and copies Tailwind-styled code the chosen look would restyle
  anyway, a second styling system for parts Base UI already gives (shadcn's own default since
  July 2026); Radix, Base UI's predecessor by the same team; a styled kit (MUI, Mantine), whose
  look fights the chosen one. `useTip` stays: it already opens on hover, focus and tap, as the tooltip rule asks.
- **Charts.** Recharts (already bundled, `UsageChart`) draws Peak per week, Cache efficiency and
  Limit drift, with the `Patterns.tsx` fills; `UsageChart`, `PacingChart`, `FitChart` and the
  Plans scales are restyled, not rewritten; the Weeks heat cells and the tiles are HTML.
- **Styles.** Tokens and base rules stay in `styles.css` (dark values in both blocks); a redone
  component's rules go in a CSS file beside it; replaced rules are deleted in the same item.
- **Shell.** `Header.tsx` gives way to `SideMenu`, `UserMenu`, `StatusBar`, `TitleRow`,
  `PhoneShell`; `RangeFrame` moves the picker into the title row. `CardGrid` gains span 8 (the
  Activity row is 8/4) and keeps stretching a row to its tallest cell, so the Costs skills card
  stretches beside projects, a small difference from the board.
- **Ranges.** `useHistoryView(summary, anonymous, tab)` resolves the tab's default preset when the
  hash has none and fetches it through `/api/range` like a picked one. The 5-hour card's 7 days
  and their stats are cut from the range's `sessions` on the client (`sessionsData.ts`).
- **New data.** AC23–AC25. The subscription start is computed once in `prepareSummary` (it is in
  `buildSummary` only today) so `ranged.ts` reads it; `subscriptionStartOf` moves out of
  `valueForMoney.ts` into the plan-cost helper's file before B56.6 deletes the former.
  Everything else on the boards exists: `activeLeftByFamily` on both windows, `WeekRow.days`,
  cache flushes, `subagentTypes`, `surfaces`, `thinkingShare`, `otherSkills`.
- **Dropped on purpose.** The billing-cycle value card (`ValueCard`, `valueForMoney.ts`): "this
  cycle" and "all time" at billing-date charges with upgrade credits give way to the range's
  prorated plan cost, which the picker's "All time" covers. The Activity session list of the
  whole range (25 a page): it lists the 7 days shown.
- **Edge cases.** No reading, no calibration, no 5-hour limit, an empty range, a failed range
  load and a stale reading keep today's behavior and texts in the new frames.
- **Not in scope.** The taskbar widget; metrics beyond the boards; B53 (Refresh refused while a
  collector run holds the lock, which the status bar's Refresh still shows); B55.

## Checklist

Every item: lint, tests, build; board compare for what it changed; review; one commit. A
user-visible item adds or updates its `CHANGELOG.md` Unreleased line (load `user-docs`) and
updates `AGENTS.md` when it changes a convention it states. Tests of replaced components are
rewritten for the new ones, never weakened.

### B56.1 Look foundation

- [x] Add both packages. `styles.css`: `tk()` tokens in `:root` and both dark blocks, Figtree,
  base type; card, tile, button, table, pill and toggle rules from `ui()`. Restyle `Toggle`,
  `Pager`, `VerdictBox`, `InfoTip`, `Tip`; `CardGrid` span 8. `AGENTS.md`: Base UI, styles beside
  components, span 8.

Visible after: every tab in the new colors, font, cards and buttons, still in today's layout.
Needs you: nothing.
Decided during the run: `--accent` is now the ink color (AC1), so every rule that drew data in `--accent` (meter fill, pacing line, week and plan bars, estimate hatches, `Patterns.tsx` stripe) reads `--series-1`, the same blue; the alternative, a new `--data` token, adds a name for a value that already exists. Change by renaming in `styles.css`. `--good-bg` and `--warning-bg` became `--good-soft` and `--warning-soft` (the tiles' tints); `--critical-bg` stays the light hatch stripe and `--critical-soft` is the tint.
Decided during the run: the tile rules of `ui()` (8px inner-color block, 11px/700 uppercase label above a 22px/600 value) are not added here: no tab uses a tile yet, so the rule would sit unused, and the 11px uppercase label reaches table heads only. Each tab build (B56.5 to B56.11) adds its tiles with the shared rule on first use; the alternative, a `.tile` rule now restyling today's `.card` stat blocks, would change layouts this item keeps. Change by adding the rule to `styles.css` and using it in the stat blocks.

### B56.2 New data

- [x] AC23 in `activeTime.ts`/`activePace.ts`/`summary.ts`; AC24 in `ranged.ts` (helper in its
  own core file); AC25 in `breakdown.ts` and `ranged.ts` (`buildPlanFitInput` on the range's
  `weekHistory`). Tests for each.

Visible after: the Breakdown tab's "Most expensive conversations" table lists 20 rows instead of 10 until B56.6 pages it (the CHANGELOG says so); nothing else: the tabs read the new data from B56.5 on.
Needs you: nothing.
Decided during the run: `planCost` counts local days (the range's time zone), each at the plan active when the day starts (a plan change during a day applies from the next one); `ratio` divides the range's whole API value (`breakdown.total.cost`, the figure the Costs tile shows) by the cost, and is left out only when the cost is 0. The alternative, the API value from the first priced day only, would make the ratio disagree with the tile on a range that starts before the subscription. Change by passing `costBetween` over the priced days in `ranged.ts`.
Decided during the run: `CurrentWeek.activeMs` runs from the window's start, not from the start of a restarted part, since the Overview card reads "this week"; the alternative, the running part only, would drop the time before an upgrade. Change by using `running.start` in `prepareSummary`.
Decided during the run: the dashboard's `History` type leaves out `planCost` and `planFit` for now, so the default windows built from the summary stay as they are; B56.3's `useHistoryView` default presets fetch them through `/api/range`. Change by adding them to `defaultHistory` (planFit is already `summary.planFit`).

### B56.3 Desktop shell

- [x] `SideMenu`, `UserMenu`, `StatusBar`, `TitleRow`, Settings dialog with the toast (AC4–AC10);
  `SettingsCard` leaves Calibration; `Header.tsx` deleted; `tabs.ts` ids and `HISTORY_TABS`;
  `useHistoryView` default presets. Today's cards regrouped: Activity (`UsageChart`, `Heatmap`,
  `Sessions`), Costs (`ValueCard`, projects, skills, conversations), Tokens (cache, cost per
  message, output, context, effort, agents, surface, model ratios). Under 768 px the side menu
  shows as a scrolling row of tabs until B56.4. `AGENTS.md`: tab list, history tabs, Hide names.

Visible after: the side menu, user menu, status bar and Settings dialog; the new tabs.
Needs you: nothing.

Decided during the run: each history tab opens on its own preset (Activity 4 weeks, Costs and Tokens this week, Weeks 3 months), kept in `DEFAULT_PRESETS` in `tabs.ts`; the status bar is hidden on Overview, which shows the same figures in its own cards. Change by editing that table or the condition in `App.tsx`.

Decided during the run: the Settings dialog sits in `App.tsx` state and opens from the user menu; the confirmation of the usage endpoint is a nested alert dialog above it, and Escape closes only that one. Change by moving `settingsOpen` into the menu.

Decided during the run: the narrow-screen layout (under 768 px) keeps the side menu as a scrolling row of tabs with the user menu still reachable, as the item says, until B56.4. The Calibration tab's readings table still overflows 390 px; stacked rows are B56.4's AC12.

Decided during the run: the Weeks header's "without the limit" median is absent from the first open, since Weeks now always reads a range and the dashboard's `History` has no range `planFit` yet (the per-week figures still show). B56.9's AC20 restores it from the range's `planFit`. Change by adding `planFit` to `History` and reading it in `Stats`.

### B56.4 Phone shell

- [x] `PhoneShell` with the Drawer sheets (AC11); stacked table rows (AC12).

Visible after: the phone layout with the bottom bar and sheets.
Needs you: nothing.

Decided during the run: the phone range row keeps the arrows that step one period and, for Custom, the two date fields, beside the range button (the board shows the button and the dates only), so the phone loses nothing the desktop picker has. Change by dropping `RangeStep` and `RangeDates` from `PhoneRange`.

Decided during the run: AC12's stacked rows are one rule for every existing table, not one layout per table: `TableScroll` (replacing each `table-scroll` div) copies the column heads onto the cells as `data-label`, and `phone.css` stacks the rows under 768 px (first cell as the title, the others as "head: value", an empty cell gives no line, marked `data-empty` by `TableScroll`). The tables that already had their own phone layout (the Costs outlier table) keep it. The boards' per-card row designs (bars under a title, a meta line) come with each tab's build, B56.6 to B56.11, which can replace `TableScroll` for its tables. The alternative, `data-label` written in each cell's markup, repeats the head text in about 60 cells that those items rewrite anyway.

Decided during the run: the phone or desktop shell is chosen in JS (`usePhone`, a `matchMedia` at 767 px), not by CSS alone, since the two hold different parts (bottom bar, sheets, no status bar); crossing 768 px remounts the page content. The sheets (Base UI Drawer, `modal="trap-focus"`) put their scrim above the bottom bar only, as on the boards, so the bar stays tappable and a bar tap changes the tab and closes the sheet; the bar is hidden from screen readers while a sheet is open. Hide names and Theme close the sheet after the change, as the board's rows do. Change by editing `PhoneShell.tsx` and `phone.css`.

### B56.5 Overview

- [x] AC15, AC16 in `Overview.tsx`, `Meter.tsx`, `meterLayout.ts` (legend row), `FamilyHours.tsx`
  (the grid), a `ThisWeekCard`; `ModelRatioLine` leaves Overview.

Visible after: Overview as on the board, desktop and phone.
Needs you: open the dashboard and judge the look, the shell and Overview on your data, desktop
and phone, before the other tabs follow it (stops the run).
Decided during the run: the status tile's line under its title is the cap time ("around today, 21:12"), "before the reset" for a cap without a time, else "lasts the window" on both cards, as AC15 words it (the board's weekly card says "lasts the week" only in its code). The old verdict line's "a busy pace could reach N%" is gone: the meter's "likely a–b%" already says it. A window without a forecast shows "Not enough history" in the tile and today's "The first projection comes after a few readings." as a line under the meter. Change by editing `statusFoot` and `LimitCard.tsx`.
Decided during the run: the 5-hour card shows "Slow down or switch to a lighter model." under its meter when a cap is expected and the limit is not reached yet, the line the board's code holds (today the 5-hour card had no advice); both "≈ " prefixes on the use-left time stay, as today, though the board's weekly sample has none. Change by editing `limitAdvice` and the use-left tile in `LimitCard.tsx`.
Decided during the run: the use-left tile puts the per-model grid beside its figure only when the card's content is 490 px or wider (a 1920 px window, three cards a row); narrower cards, 1280 px included, stack it under the figure, since two model cells a row do not fit the longest times ("101 h 16 min") in 460 px. The alternative, side by side at every width, clips them. Change by moving the `@container` breakpoints in `overview.css`.
Decided during the run: the pacing chart draws in a view box as wide as its own box (a `ResizeObserver`), so its text keeps one size from a phone to a 1920 px window and it fits at 390 px; the plot is taller (280 box, 240 baseline) to match the board. The alternative, a fixed 1000-unit box scaled to the card, makes its text twice the board's size on a wide window and scrolls on a phone. Change by fixing `width` in `PacingChart.tsx`. Its "Room left" line stays: the advice line only appears when a cap is expected.
Decided during the run: `Overview` takes `phone` from `App` (it already holds `usePhone`) to switch the meter to its legend row, rather than calling `matchMedia` in the card, so the card renders without a browser media query in tests. Change by calling `usePhone` in `LimitCard`.

Items B56.6–B56.11 each build one tab to its criterion, apply AC13 and AC14 to its tables and
cards, and delete the components and CSS it replaces. Each card's content and data are in
`.design/dashboard-redesign/source/<tab>.js`.

### B56.6 Costs

- [x] AC17 from `breakdown` and `planCost`; `ValueCard`, `valueForMoney.ts` and their tests removed.

Visible after: Costs as on its board.
Needs you: nothing.
Decided during the run: the "(plan) for these days" and "Value for the price" tiles are left out when the range has no plan cost (before the first message or the subscription start), instead of showing "$0" or a dash; the dashboard's `History` gets an optional `planCost`, since the summary's default windows have none (the tab always reads a range, so it is there once the content shows). API value's line is the weekly % only for the current week (with "≈" for an estimate), else the cost a day over the days from the first message to now inside the range (`usageDays`). Change by editing `CostTiles` in `Costs.tsx`.
Decided during the run: AC13 is applied to the two columns that can read alike on every row here, Cache (By project) and Subagents (conversations), through `isUniform` (`costsData.ts`; needs two rows or more, compared as the text shown). The other columns carry figures that differ by nature. Change by dropping the `showCache` and `showSubagents` conditions in `CostCards.tsx`.
Decided during the run: the "All messages" total rows and the "skill / slash command / no skill active" lines under the names are dropped (the tiles and the names say them), the two explanation paragraphs of By skill or command join its InfoTip, and "Other skills (n)" keeps a bar beside "No skill" (no bar), both muted and last. `SkillCard` moves from `OutputCards.tsx` to `CostCards.tsx` with the other two cards of the tab.
Decided during the run: the phone rows of the three tables are the board's (name and cost, the bar, a meta line) and the conversation row's meta line also carries the messages and the subagent share, which the board's phone row leaves out, so the phone loses no column the desktop has. A row without a bar (No skill) keeps an empty track so its meta stays on its own line. They are one CSS rule set in `costs.css` for the three tables, with `TableScroll` no longer used by this tab. Change by dropping the `.cost-messages` and `.cost-subagents` rules.
Decided during the run: `Pager` takes an optional `text`, so the conversation card puts "1–10 of 20" at the left of its foot and the buttons at the right, as the board does, instead of the text between the buttons as the Activity session list does. `Summary.value` (the billing-cycle figures, read only by `ValueCard`) goes with `valueForMoney.ts`, so B56.12 need not remove it.
Decided during the run: the README's "Subscription vs API prices" highlight became "Value for the price" in this item, since its card is gone; B56.12 still rewrites the rest of the README. The conversation row's phone separators trail the item before them (`.cost-more`), so a wrapped line never starts with a dot.

### B56.7 Activity

- [x] AC18 from `usage`, `activity.heatmap`, `activity.upgrades`, `sessions`.

Visible after: Activity as on its board.
Needs you: nothing.
Decided during the run: the tiles and the session list read the windows touching the 7 days the timeline shows (`windowsOnDays`, `sessionStats` extracted in `core/sessions.ts` so the figures are the ones `buildSessions` gives), not `sessions.stats`, which keeps counting the whole range; B56.12 can drop that field. The list returns to its first page when the timeline moves. A range of 7 days or fewer has no timeline pager, as before, since the title row's picker already names the dates.
Decided during the run: a Claude Code version label that fits neither of the two rows above the plot (the line stays, the day's tooltip names the version) is left out, instead of printing over its neighbours: on a phone with 11 upgrades in 4 weeks the labels otherwise overlap whatever the row. Label widths are estimated from the character count (`labelWidth`) and the lines' positions from the measured chart width, since Recharts gives no label its neighbours. Change by giving `labelRows` a third row (`UPGRADE_ROWS`).
Decided during the run: AC13 hides the "Without the limit" column too when it is empty on every row (a single row included) or the same on all, and Source when all rows (two or more, as in Costs) have the same one; the heatmap's foot follows its grid, and a phone's timeline blocks drop their icons and the hour row shows every second label; the phone rows of the list are the Costs ones (window and cost, then a meta line) with the peak as text and icons, no bar, and the messages and source kept in the meta so no column is lost. `.cost-tiles` and `.cost-foot` became `.tile-row` and `.card-foot` in `styles.css`, since the Activity cards use them too. The heatmap card's subtitle and the chart's drop the date range, which the title row's picker already says.
Decided during the run: the timeline blocks take the board's look (neutral border for a reading, dashed for an estimate, red for a hit limit, fill in the estimate blue) but keep the hatched red fill for a hit limit and the hatched blue bar of an estimated peak in the list, since AC3 says never color alone.

### B56.8 Tokens

- [x] AC19 from `breakdown`, `activity.cache`, `activity.messageCost`, `modelRatios`.
  `CacheCard` still uses the `.stats` rules in `styles.css`: delete them with it.

Visible after: Tokens as on its board.
Needs you: nothing.
Decided during the run: the cache chart is HTML (a column per day with a dot, a stem and a tooltip), not Recharts as the Design section says: it has at most a few dozen points on a scale fixed from 50% to 100%, the board is plain positioned marks, and the tooltips (`useTip`) then work on hover, focus and tap and can be tested in jsdom. Change by redrawing `CacheCard` with Recharts' `Scatter`. The per-day flush marks under the days are gone, as on the board: the flush count and its extra cost are a tile and each day's tooltip names its flushes. The reference line is labelled "90% reference", since the 90% is fixed and not the user's usual (the board's "usual 90%").
Decided during the run: the "Output total" and "All tool results" rows, the output split bar with its legend and the "Main agent vs subagents" card's own legend are dropped, as the board has none of them; the head carries the totals (output tokens with the thinking share, input tokens with the screenshot count, the cost). The effort card no longer carries the thinking share (it moved to "Where output goes"). Change by adding the rows back in `OutputCards.tsx` and `ContextCard.tsx`.
Decided during the run: AC13 is applied to the Screenshots column of "Where context grows" (left out when no tool sent a screenshot) and the Days column of the model ratios (left out when every pair has the same count). The effort card (the output card then takes the full width) and the "By surface" list are left out when they have a single row, as AC13 names them; the subagent types list keeps a single row, since AC13 does not name it and the row names the type. The four tables reuse the `cost-table` rules and phone rows of `costs.css`, with `tokens.css` adding the Tokens-only parts; the model ratios keep `TableScroll`, whose generic stacked rows serve there since no board draws them on a phone. Change by moving the shared table rules to a file of their own.
Decided during the run: the combined tool share the old split bar showed ("Tool calls 20%") is named in the output InfoTip, since it has no row on the board. At 1280 px "Where context grows" lets its "Tokens added" head wrap onto two lines so the bar keeps about 100 px beside the longest tool name; change by dropping the `white-space: normal` rule in `tokens.css`.
Decided during the run: the outlier list and the cost card name the period only without a range ("Over $1 this week"); with a range the title row already says it. Explanations that sat under the titles (output estimates, the context size, the model ratios, the cache chart's drops, what "saved" and "cache writes" mean) moved behind `InfoTip`s per AC14.

### B56.9 Weeks

- [x] AC20 from `weekHistory`, the range's `planFit`, `current.forecast`.

Visible after: Weeks as on its board.
Needs you: nothing.
Decided during the run: the Peak per week chart is HTML (a column per week with positioned bars, outlines and labels, tooltips through `useTip`), not Recharts as the Design section says, for the reasons of B56.8's cache chart: one board of plain marks, tooltips testable in jsdom. Its scale is fixed at 150%, a bar or an estimate past it is cut there and its label keeps the real figure. A label that would not fit its bar is left out every n-th (measured width, `labelStep`) and, on a phone, shows the peak only; the arrow figures stay in the tooltip. Change by redrawing `PeakChart` with Recharts.
Decided during the run: the typical week is one line at the median on the current plan, as the board draws it; a week that ran on another plan names its own equivalent in its tooltip (`typicalTick`), instead of the tick on every bar of the old list. The old timeline's per-week mark for restarts and blocked sessions moves to the list: the plan-change and usage-reset pills, and a sessions pill that counts weekly-limit hits as blocked (its tooltip says when). Change by adding the tick back in `List`.
Decided during the run: `History` now carries the range's `planFit` (the summary's own on the default windows), so the median without the limit and every week's estimate follow the picked range, as B56.3 said. At 1280 px the week list is wider than its card (the board's nine columns need about 1120 px): it scrolls inside the card, as the other wide tables do, and fits from about 1450 px. Change by lowering `min-width` of `.week-table` and hiding a column.
Decided during the run: AC13 hides Source when every week has the same one and Without the limit when no week has one or all read alike; the chart legend lists only the marks drawn. `useWidth` moved out of `PacingChart.tsx` to its own file since the chart now measures too.
Decided during the run: a week that hit the limit keeps the hatched red fill in the chart and the list (the board's bars are solid red), since AC3 says never color alone, as in B56.7. Change by editing `.wk-bar.hit` and `.week-bar.hit` in `weeks.css`.
Decided during the run: the old note that the day cells are 24 h blocks from the weekly reset sits in an InfoTip on the list's "Cost per day" head, which names the reset time ("Thu 07:00") of the newest week; the cell tooltip stays "Fri: $20.00".

### B56.10 Plans

- [x] AC21 from `planFit`, `multipliers`.

Visible after: Plans as on its board.
Needs you: nothing.
Decided during the run: "Each past week on" is HTML built from the Weeks chart's parts (`wk-*` in `weeks.css`: plot, scale, limit line, bars, value and date labels, thinned by `labelStep`), not a restyled Recharts chart as the Design section says, so the two tabs' charts read alike and its tooltips (`useTip`) are testable in jsdom. The over-limit icon beside a bar's label is gone (the red hatch and the legend say it), and the legend lists only the marks drawn; "limit (100%)" shows on a phone only, where the line's own label is hidden. Change by redrawing `FitChart` with Recharts.
Decided during the run: each plan card's bars run over 0 to 200% of the limit with the limit marked at the middle, as on the board (a bar past 200% is cut); an estimate keeps its solid minimum over the hatch and is written "≈ 190%" with "at least 71%" beside it, without the old parentheses. Change by editing `METER_TOP` in `plansData.ts`.
Decided during the run: the ratio scale of "How far to trust the conversions" is shared by both rows and tops at the next multiple of 4 above the largest advertised or measured ratio (4 at least), so its five ticks are whole (0×, 2×, 4×, 6×, 8× for the sample); the board's fixed 12× would leave a 2× row in its first sixth. The measured dot, range and advertised mark are as on the board. The two explanations under and beside the title (what is advertised, how weeks are converted and measured) join one InfoTip per AC14. Change by editing `ratioScale` in `plansData.ts`.
Decided during the run: the amount a switch changes ("Costs $100 more / month") is bold at the right of the best plan's name row, and shows only when the best plan is not the current one, since the app's text names no other plan when it is (the board's sample names Ultra beside Max). The "What if" card keeps its visible line "Share of Opus work moved to Sonnet", the toggle's label on the board, and moves its "Re-prices the whole tab" explanation into an InfoTip.

### B56.11 Calibration

- [x] AC22 from `limits`, `calibration`, `status`, `planHistory`.

Visible after: Calibration as on its board.
Needs you: nothing.
Decided during the run: Limit drift is HTML (a column per week with a dot, a stem to the usual line and a tooltip through `useTip`), not Recharts as the Design section says, for the reasons of B56.8's cache chart. Its scale is computed from the points and the usual ratio's ±15% band (`driftScale`, `calibrationData.ts`), so a drift of a few points fills the plot, and the dates and value labels are thinned by measured width like the Weeks chart. The usual ratio's label sits in the right margin, the board's sits over the first dots. Change by redrawing `DriftCard` with Recharts' `Scatter`.
Decided during the run: the readings and plan tables keep `TableScroll` and the base `.table` rules, since no board draws them on a phone: a reading stacks as "head: value" lines. AC13 hides Source and Claude Code share when every reading (not only the page shown, so the columns do not jump on Show more) reads alike, and Source of the plan history when every period has the same one. Edit, Remove and Delete are text actions in the row, as on the board; Delete keeps its native confirm. Change by moving the tables to `cost-table` and its phone rows.
Decided during the run: the visible explanations leave per AC14 or the board: the plan history's subtitle (each reading is judged against the plan active when it was taken) and the help texts of both forms sit behind `InfoTip`s; the fit's "Fitted on your readings ..." note became the "Fitted on" fact with an `InfoTip`; the drift alert drops "(half-life 2 weeks)". The old note on the plan history about the billing day is gone with the billing-cycle value card; its one true part, that a first period set by hand marks when the subscription started, is in the "Add a plan period" `InfoTip` (the Costs plan cost reads it). The borrowed-fit note is an amber alert like the drift one. Change by editing `FitCard.tsx` and `PlanHistoryCard.tsx`.

### B56.12 Finish

- [x] Remove summary fields nothing reads any more (`src/dashboard`, `core/widget.ts`,
  `src/server`); `weekHistory` stays for Overview.
- [x] `README.md` (load `user-docs`); `docs/decisions.md`: replace "Limit card status" and
  "Subscription cost from the billing date", add the phone legend row to "Meter labels measured", add the library choice and the bundled font, new
  tab names in headings and text; backlog headings and items naming old tabs (B1, B2, B4, B5,
  B9, B13, B18). Delete B56 from the backlog and roadmap, and this plan.

Visible after: the docs match the app.
Needs you: retake `docs/screenshots/` with Hide names on, or let me take them, since they
publish your figures; then the old `usage-*`, `breakdown-*`, `sessions-*` and `plans-*` pictures are deleted and the `docs/screenshots/` lines of `AGENTS.md` and `CONTRIBUTING.md` name the seven tabs (at the end).
Needs you: AC26 is met except the audit: `npm run pack:check` passes (the packed package installs, serves the page and the summary), and `package.json` keeps no `dependencies`, but `npm audit --audit-level=moderate` still reports 18 vulnerabilities (1 critical, 1 high, 12 moderate, 4 low), all in dev tooling (`eslint` chain, `@typescript-eslint/*`, `zod`; `npm audit --omit=dev` finds none). Updating dev dependencies is outside this item and changes the lockfile, so it is B57: say "go" to update them inside the release-age gate (never `--force`), or accept the audit as is (at the end).
Decided during the run: B58 (the summary's default windows) is kept as a backlog item, a deliberate narrowing of this item's first checkbox: removing them touches about 50 tests and the history tabs' first-load placeholder, a change of its own that deserves its own check with `npm run bench`. Change by doing B58 before "finish".
Decided during the run: B56's backlog and roadmap entries and this plan stay until the user says "finish", as the lifecycle says a run never deletes its plan and both entries point to it. Change by deleting the B56 lines of `docs/backlog.md` and `docs/roadmap.md` and this file in the finishing commit.
Decided during the run: "fields nothing reads" is read as fields no code reads: `DashboardSummary.weeks` and `Sessions.stats` go (the tests use `prepareSummary` and `sessionStats`). The summary's default windows (`activity`, `breakdown`, `sessions`, `daily`, `weekly`) are still read by the history tabs' placeholder, which shows "Loading…" instead, and by about 50 tests built on `defaultView`: dropping them is B58. `CurrentWeek.weekCalibration` stays, for B13 and the tests of the week's own fit.
Decided during the run: the README's tour is a list of the seven tabs without pictures, since the screenshots of the old Usage, Breakdown and Sessions tabs no longer match and `docs/screenshots/` holds none of the new ones; the hero picture (`overview-*.png`) and `plans-*.png`, `usage-*.png`, `breakdown-*.png`, `sessions-*.png` show the old look. Change by retaking the pictures and putting the table back around them.
