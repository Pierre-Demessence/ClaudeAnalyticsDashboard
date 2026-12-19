# B83 Usage layout

## Goal

The dashboard's views sit in two groups, Limits and Usage, ready for the usage views of
B84–B88: the desktop side menu lists all eleven, the 5-hour sessions get a view of their
own, today's Costs, Tokens and Activity cards move to the view each belongs to, and the
phone lands on Summary with a bottom bar of Summary, Conversations and Browse.

Design: canvas page "Usage layout (B83)", boards "Chosen: Desktop A"
(<https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV#artboard-UsageDeskA>) and "Chosen:
Phone 3" (`#artboard-UsagePhone3`), and the note `usage-brief` beside them; decisions "One
menu with Limits and Usage groups; the phone lands on Summary", "History tabs lead with
tokens", "A stored record is shown as a call, not a message". The other boards of the page
are rejected. Binding: the menu, the bars, the headers, the title row, Browse's rows and
Summary's Limits card. Sample: every number and name, and the content of the usage views,
which B84–B88 build. No board draws Conversations, Tools or Insights: they take today's
cards (AC3).

**Board pictures** (maintainer only, git-ignored): `.design/usage-layout/boards/`,
`desk-<frame>-<light|dark>.png` at 1920 px wide and `phone-<frame>-<light|dark>.png` at
390 × 844, rendered from canvas version `1797703031-c0b5` (`render/` and `serve.mjs` beside
them rebuild them). Frames: desk `overview`, `sessions`, `tokens`, `activity`, `projects`;
phone `summary`, `browse`, `tokens`, `activity`, `sessions` (the `project` and
`conversation` frames are B85's and B2's). Each check puts the build's screenshot beside the
picture of the same frame, width and theme. A difference in a binding part is a finding,
except these accepted ones: the filter row, the Tokens | API $ switch, Share, chart
download buttons, Browse's search field and usage values, Summary's cards below Limits
(B84–B88), "Messages" where a board says "Calls" (B91), the content of every card, and,
before B83.6, the phone's bar and header.

## Acceptance criteria

- AC1 The desktop side menu shows the heading Limits over Overview, Weeks, 5-hour
  sessions, Plans, Calibration, then Usage over Tokens, Activity, Projects, Conversations,
  Tools, Insights, each with its icon, the open view highlighted as today. 5-hour sessions
  joins in B83.3. At 1280 × 720 every item and the user menu show without scrolling. Check:
  `SideMenu`/`App` tests; screenshots beside `desk-*`, light and dark; one at 1280 × 720.
- AC2 The usage views and Weeks show the range picker in the title row. The usage views
  share one range; Weeks has its own, never carried to or from them. With none picked, a
  usage view opens on Last 4 weeks and Weeks on Last 3 months. Back, reload and bookmarks
  restore both. Check: `tabs`/`history` unit tests.
- AC3 Each card of today's Activity, Costs and Tokens tabs shows on exactly one view, the
  same component given the same props: Tokens holds the Costs tiles, Daily usage by model,
  Where output goes, Who spends it; Activity holds When you work across the full width (and
  the 5-hour sessions until B83.3); Projects holds By project; Conversations holds Most
  expensive conversations; Tools holds By skill or command; Insights holds Where context
  grows, Cost per message, Cache efficiency. A range without usage shows "No usage in this
  period." instead of the cards on Tokens, Projects, Conversations and Tools; on Insights
  above Cost per message and Cache efficiency, as today's Tokens tab; Activity shows its card
  as today. Check: a test per view (headings, empty state); an `App` test that each of
  today's headings appears once across the views.
- AC4 `#/costs`, with or without a range, opens Tokens on that range; any unknown hash opens
  the landing view (AC9). Check: `tabs` unit test.
- AC5 (B83.3) 5-hour sessions is a Limits view without a range picker. Its first card, "By
  day", holds today's tiles and timeline for 7 days, opening on the 7 days ending today; its
  arrows step 7 days, the forward one disabled on the latest page and the back one on the
  page holding the first stored message. Only the shown 7 days are asked of `/api/range`; a
  page left by quick stepping is aborted; a failed request shows its error as a history tab
  does; the latest page reloads with each summary reload. With Hide names on, the list shows
  no real project name. Activity no longer shows the sessions. Check: `Sessions` tests with
  a fake `loadRange` (each request's `from`/`to`, abort, error, Hide names); screenshots
  beside `desk-sessions-*`, `phone-sessions-*`.
- AC6 The status bar shows on every desktop view but Overview. Check: `App` test.
- AC7 (B83.6) Under 768 px the bottom bar holds Summary, Conversations, Browse; the open one
  is highlighted, any other view highlights Browse; no More sheet. Check: `PhoneShell`
  tests; screenshots beside `phone-*`, light and dark.
- AC8 (B83.6) The phone header of Summary, Conversations and Browse shows the plan and last
  reading above the title, as today; every other view shows instead a "Browse" link with a
  left chevron, to `#/browse`. Refresh and My dashboard stay. Check: `PhoneShell` tests;
  screenshots beside `phone-tokens-*`, `phone-activity-*`.
- AC9 (B83.6) With no view in the hash, the phone opens Summary and the desktop Overview;
  `#/summary` and `#/browse` on the desktop show Overview. Check: `tabs`/`App` tests.
- AC10 (B83.4) Summary shows a Limits card, linking "Overview" in its head, with the same
  weekly and 5-hour values, meters, status chip and states (no reading, estimated, stale, no
  5-hour limit) as the desktop status bar at the same moment; then `ThisWeekCard` as
  Overview shows it. Check: tests rendering the card and `StatusBar` from one summary per
  state; screenshot beside `phone-summary-*`.
- AC11 (B83.5) Browse lists Limits (Overview, Weeks, 5-hour sessions, Plans, Calibration)
  and Usage (Tokens, Activity, Projects, Tools, Insights) under small headings, each row one
  link (icon, label, value, chevron) taking `--hover` on hover and focus. Values: Overview,
  the weekly % and its status word in the status color ("52% · cap likely"); Weeks, "n of
  12 capped" from `weekHistory` and `weekLimitThreshold`; 5-hour sessions, "n% now" while a
  window runs, "≈" where the status bar writes one; Plans, the plan the Plans tab names best
  and its verdict ("Max fits"), none below `canCompare`; Calibration, "Fit ±n%" from
  `rmse`, none without a calibration. Usage rows have no value until B84–B87. Check:
  `Browse` tests per value and absence; screenshots beside `phone-browse-*`, one hovered.
- AC12 The phone's range row (range button, step arrows, dates) shows on the usage views
  and Weeks, as today; 5-hour sessions has none. Check: `PhoneShell` tests.
- AC13 `npm run lint`, `npm test` and `npm run build` pass with no new warning.

## Design

- **View ids** (`dashboard/tabs.ts`): `TABS` gains `group: 'limits' | 'usage'` and lists
  AC1's order; ids `overview`, `weeks`, `sessions`, `plans`, `calibration`, `tokens`,
  `activity`, `projects`, `conversations`, `tools`, `insights`. `ViewId` = `TabId |
  'summary' | 'browse'` is what `useTab`, `App` and `PhoneShell` take; `tabFromHash(hash,
  phone)` maps `costs` to `tokens` and an empty or unknown hash to the device's landing.
  Icons (`tabIcons.ts`, Lucide), matched on the pictures: Timer, Folder, MessagesSquare,
  Wrench, Lightbulb; LayoutGrid and Menu for Summary and Browse.
- **Ranges:** two range groups, `usage` (default `4weeks`) and `weeks` (`3months`).
  `useRangeChoice` keeps a picked choice per group; `HistoryView.picked` becomes
  `{ usage?: RangeChoice; weeks?: RangeChoice }`, and `tabHref(id, picked)` adds the
  group's own. `SideMenu`, `PhoneShell` and the phone's links take that record.
- **Range data:** the fetch, abort and anonymizing of `useHistoryView` move to
  `useRangeData(range, anonymous, reloadKey)`, which `useHistoryView` and `Sessions` both
  call, so Hide names covers the sessions (AGENTS.md: anonymized in one place).
- **Cards** move unchanged (AC3); `Costs.tsx` goes, its tiles to `Tokens.tsx`. Pairs as
  today's tabs pair them in `CardGrid`; a pair whose heights differ by more than a third
  goes 12 + 12. Units and titles stay as today: tokens first, the filter row and the unit
  switch are B84's.
- **5-hour sessions:** `Sessions` takes a page index in component state (0 = the 7 days
  ending today), not kept in the hash as today's page is not, and reads those days through
  `useRangeData`; its card is titled "By day".
- **Limits card:** `StatusBar`'s private `MiniMeter`, `WeeklyPart` and `SessionPart`
  texts and states move to a shared module that both the bar and Summary's stacked card
  render, so they cannot drift. `ThisWeekCard` takes `{ activeMs, row }` as Overview passes
  them.
- **Browse rows** reuse the My dashboard sheet's row look (`SheetItem`), as links.
- **Phone interim** (B83.2 to B83.5): the bar holds Overview, Tokens, Activity, Weeks; the
  More sheet the other views, Summary and Browse included once they exist.
- **README:** its view list follows the two groups; pictures for the views whose look
  changes (Tokens, Activity, 5-hour sessions), none for Projects, Conversations, Tools and
  Insights until B84–B87 build them; `costs-*` removed. AGENTS.md's screenshots line says
  "each view the README shows".
- **Out of scope:** the filter row, the unit switch, Share, the usage views' new content
  (B84–B88), project and conversation pages (B85, B2).

## Checklist

### B83.1 Weeks' own range, Last 4 weeks for the usage views

- [x] `tabs.ts` range groups, `history.ts` (`useRangeData`, `picked` record), `SideMenu`,
  `PhoneShell` links; tests for AC2.
- [x] Docs: AGENTS.md range convention; CHANGELOG.

Visible after: Weeks keeps its own range; Costs and Tokens open on Last 4 weeks.
Needs you: nothing.

### B83.2 Two menu groups and the usage views

- [x] `TABS` groups and ids (no `sessions` yet), `costs` alias, `tabIcons.ts`, `SideMenu`
  headings, `App.tsx` branches, `TitleRow`; `Projects.tsx`, `Conversations.tsx`,
  `Tools.tsx`, `Insights.tsx`; cards moved; `Costs.tsx` deleted; interim phone bar.
- [x] Tests for AC1, AC3, AC4, AC6; existing tests moved, none weakened.
- [x] Screenshots at 1920 beside `desk-overview`, `desk-tokens`, `desk-activity`,
  `desk-projects`, light and dark; one at 1280 × 720.
- [x] Docs: README; AGENTS.md tabs and screenshots lines; `docs/decisions.md` "A
  conversation's project is the directory it started in", "History tabs fetched on demand",
  "Tabs as hash links, no router" (eleven views), "Plan cost: prorated per day"; backlog B2
  and B91 pointers; CHANGELOG.

Visible after: the grouped menu, the new views holding today's cards, Costs gone.
Needs you: nothing.

Decided during the run: Tokens lays out the Costs tiles, then "Daily usage by model" across the full width, then "Where output goes" beside "Who spends it" (their heights are close); the old "Output and context", "Cost" and "Cache" group headings are gone, since no group keeps its cards together. Alternative: a different pairing. Change it in `Tokens.tsx` (B84 rebuilds this view).
Decided during the run: Insights stacks "Where context grows", "Cost per message" and "Cache efficiency" across the full width, since the context card is far shorter than the cost card (the plan's 12 + 12 rule); a period without usage drops Where context grows and keeps the other two under "No usage in this period.", as today's Tokens tab did. Alternative: pair the context card beside the cost card. Change it in `Insights.tsx`.
Decided during the run: the README's Tokens and Activity pictures (and the `costs-*` ones, removed) are retaken from a generated sample data dir, Hide names on, because the maintainer's own data is not reachable from a run. Alternative: keep the old pictures, which show cards that moved. Retake them from real data with the AGENTS.md recipe if the sample look is not wanted.
Decided during the run: until B83.6 the phone bar holds Overview, Tokens, Activity, Weeks, and the More sheet Plans, Calibration, Projects, Conversations, Tools, Insights (the plan's interim bar, with Tokens replacing the dropped Costs tab). Change it in `PhoneShell.tsx`.

### B83.3 5-hour sessions as a Limits view

- [x] `sessions` in `TABS`; `Sessions` paging through `useRangeData`; `Activity` without
  sessions; tests for AC5.
- [x] Screenshots beside `desk-sessions-*`; the phone through the interim More sheet.
- [x] Docs: README; CHANGELOG.

Visible after: 5-hour sessions in Limits, stepping 7 days without a range.
Needs you: nothing.

Decided during the run: the date next to the arrows keeps today's wording, "Sun 13 Dec – Sat 19 Dec", not the board's shorter "Wed 2 – Tue 8 Dec" (month once), since it is the sample's text. Alternative: the shorter form. Change it in `Sessions.tsx` (`paging.text`).
Decided during the run: a page without any session keeps its arrows and says "No 5-hour session in these 7 days." in both cards; a first load that fails shows the error alone, without arrows, as a history tab does. Alternative: show the arrows during the error. Change it in `Sessions.tsx`.
Decided during the run: on the phone, 5-hour sessions is the first row of the interim More sheet (the bar is unchanged until B83.6). Change it in `PhoneShell.tsx` (`MORE_TABS`).

### B83.4 Phone Summary

- [x] Shared limit-status module; `Summary.tsx`; tests for AC10; screenshots beside
  `phone-summary-*`.

Visible after: Summary in the phone's More sheet.
Needs you: nothing.

Decided during the run: the Limits card matches the board where the bar differs: its chip adds the cap time when a cap is expected ("Cap likely · Tue 8 Dec, 03:49"), its 5-hour bar has no limit line and its reset is a clock time ("resets 17:40"), while the status bar keeps the plain chip, both lines and the countdown (AC10 asks for the same values, meters, chip and states, read as the same state with the card's own wording). Alternative: the bar's wording on the card. Change it in `Summary.tsx` (`foot`, `noLimitLine`, `clock`).
Decided during the run: the card's projection ("→ 132%") is plain grey text as the board draws it, while the bar keeps it red when a cap is expected (the chip carries the color on the card). Alternative: red projection. Change it in `summary.css`.
Decided during the run: until B83.6, `#/summary` opens Summary on a phone only and the first row of the More sheet links it; on a desktop it opens Overview (`viewFromHash` in `tabs.ts`). Change it in `tabs.ts` and `PhoneShell.tsx` (`MORE_TABS`).

### B83.5 Phone Browse

- [x] `Browse.tsx` and its values; tests for AC11; screenshots beside `phone-browse-*`.

Visible after: Browse in the phone's More sheet.
Needs you: nothing.

Decided during the run: Calibration's value keeps the fit card's precision, "Fit ±3.1%" ("Fit ±3%" when whole), not the board's rounded "±3%", so a small error never reads "±0%". Alternative: whole numbers. Change it in `browseData.ts`.
Decided during the run: the Overview value adds the status word only once a projection exists (as the status bar shows its chip only then): without one it reads "62%" alone; the Weeks count is over the weeks listed (the last 12, the one in progress included) and the Plans value is the best plan as the Plans tab opens, with its what-if at nothing moved ("Max too small" when no plan fits). Alternative: always a word; Weeks counting finished weeks only. Change them in `browseData.ts`.
Decided during the run: until B83.6, `#/browse` opens Browse on a phone only (Overview on a desktop) and the second row of the More sheet links it, after Summary; Browse's usage links carry the usage range picked so far. Change it in `tabs.ts` and `PhoneShell.tsx` (`MORE_TABS`).

### B83.6 Phone bar, header and landing

- [x] `PhoneShell` bar, back link, landing; More sheet removed; tests for AC7–AC9, AC12.
- [x] Screenshots at 390 beside every `phone-*` frame, light and dark.
- [x] Docs: README ("On a narrow window…"); AGENTS.md shells line; CHANGELOG.

Visible after: the phone opens on Summary; Browse lists every view with its value.
Needs you: look at the desktop and phone on your own data beside the boards (at the end).

Status: B83.1 to B83.6 done; finished, waiting for the user's review.
