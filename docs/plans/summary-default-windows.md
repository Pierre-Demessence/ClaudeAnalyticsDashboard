# B58 Drop the summary's default windows

Status: next open item B58.2 (the summary stops building the default windows).

## Goal

Stop building, for every `/api/summary` answer, the history tabs' sections that only
fill their placeholder while their first range loads: the tabs already show
"Loading…" then, so the summary builds faster and nothing on screen changes.

## Acceptance criteria

- AC1 WHEN a history tab (Activity, Costs, Tokens, Weeks) opens before its range has
  arrived, it shows "Loading…" alone; WHEN the range arrives, its content. Check:
  `App.test.tsx` ("shows "Loading…" in the content until the first range arrives"),
  `RangePicker.test.tsx`, `history.test.tsx`, and the browser check of B58.2.
- AC2 WHEN the user steps to another range, the previous range's content stays, dimmed,
  until the new one arrives; WHEN a load fails with no range shown yet, the error shows
  alone; with one shown, the error shows beside it, dimmed. Check: the same tests,
  unchanged in what they assert.
- AC3 `DashboardSummary` and the `/api/summary` answer no longer hold `activity`,
  `breakdown`, `sessions`, `daily` or `weekly`; every other field is the same as before.
  Check: the bench on one copy of the data dir before and after (B58.2), compared by a
  scratchpad script.
- AC4 Hide names masks the history tabs as before and the summary's kept fields
  (`weekHistory`, the status's `lastError`). Check: `anonymize.test.ts`.
- AC5 The Overview and Plans tabs, the status bar and the widget read nothing that is
  dropped and show the same. Check: their existing tests, and the browser check.
- AC6 The summary's bench time before and after, at the stored size and with
  `--extra-months 24`, on the same data dir copy, goes in the B58.2 commit message.
- AC7 `npm run lint`, `npm test` and `npm run build` pass with no new warning.

## Design

- **The view holds no data until a range arrives.** `HistoryView.history` becomes
  optional: absent until the tab's first range has loaded, and on tabs without a range
  (no reader there: Overview, Plans and Calibration take no view; `TitleRow` and
  `PhoneShell` read only `choice`, `range`, `picked`, `onChoose`). `History` is
  `Omit<RangedSummary, 'range'>`, so `planCost` is always present. `pending` goes: on a
  tab with a range it means exactly "no `history` yet".
- **`RangeFrame` hands the content a loaded view.** Its children become
  `(view: LoadedView) => ReactNode`, where `LoadedView` is `HistoryView` with `choice`,
  `range` and `history` required; `RangeFrame` builds that object (narrowing
  `view.history` does not narrow `view`) and calls the function only when data exists. A
  JSX child would be built before `RangeFrame` decides, and today `Costs`, `Tokens`,
  `Sessions` (`useShown`), `UsageChart` and `Activity` read `view.history` outside the
  frame. The tabs' parts take `LoadedView`; `viewOver` returns one.
- **The no-range branches go**, since a range is always present inside the frame:
  - `Sessions.tsx`: `scopeOf`'s "in the last 7 days", `keyOf`'s `'default'`.
  - `Weeks.tsx`: "No weekly window yet.", the list's `'default'` page key.
  - `UsageChart.tsx`: "No usage imported yet."
  - `Heatmap.tsx`: the `ranged` prop and "No usage in the last 4 weeks."
  - `CacheCard`, `MessageCostCard`, `SpendCard`: their "this week", "last 14 days" and
    "No usage this week yet." texts go, and with them their `range` prop.
  - `Tokens.tsx`: `rangeText` (`history.ts`) is deleted, as is `Tokens`'s unused `summary` prop.
  - `Costs.tsx`: `isCurrentWeek`'s `!choice ||`, the `planCost &&` and `planCost?.`
    guards (the `cost > 0` and `ratio !== undefined` tests stay); `CostCards.tsx`'s
    `view.range?.from`.
  - `costsData.ts`: `usageDays` takes a `Range`, not `Range | undefined`.
- **The tabs' `view = defaultView(summary)` default goes**; `view` is required.
  `defaultView` and `defaultHistory` are deleted.
- **`buildSummary` drops the five sections** and what only they need (`chartFrom`,
  `weekStart`, `DAILY_CHART_DAYS`, the `daily` and `weekly` aggregates, `buildBreakdown`,
  `buildActivity`, `buildSessions`, and every import lint then reports unused).
  `prepareSummary`, `weekStartOf`, `planFit` and `weekHistory` stay. `masker()` in
  `anonymize.ts` types its parameters with `RangedSummary[...]`.
- **The builders keep their own default windows** (`buildSessions` without a range,
  `buildActivity` without `cache`/`heatmap`/`messages`, `buildBreakdown` without bounds):
  their tests use them, and removing them is a separate cleanup with no speed gain.
- **Tests move to the ranges.** Tab tests render with `viewOver(input, choice)`; tests
  that edited the summary's sections (`Sessions.test.tsx`) edit `view.history` instead.
  Summary tests asserting the dropped sections assert the same on `buildRanged` over the
  matching span. `ranged.test.ts` tests that compared a range to the summary's windows
  compare it to the builder with the summary's former arguments
  (`buildBreakdown(records, titles, weekStart, Infinity, index)`, `buildSessions` without
  a range, `buildActivity` with `chartFrom` 34 days back and `weekStart`, the `daily`
  aggregate), as `buildSummary` calls them today. `anonymize.test.ts`'s assertions on
  the dropped sections move to `anonymizeRanged`.
- **No CHANGELOG line**: nothing a user sees changes.
- **Edge case:** a browser tab left open across an update runs the old bundle against the
  new server; its history tabs fail while their first range loads, until a reload.
  Accepted: an update restarts the server, and the page is reloaded with it.

## Checklist

### B58.1 The history tabs render only loaded data

- [x] `src/dashboard/history.ts`, `RangePicker.tsx` and the tab files as in Design.
- [x] Tests: `Activity`, `Costs`, `Sessions`, `Tokens`, `Weeks`, `history`, `RangePicker`,
  `PhoneShell` and `costsData` tests drop `pending` and the default view; the Costs test
  "leaves out the plan tiles when the view has no plan cost" goes (that case no longer
  exists). `rangeTesting.ts` builds its view without `defaultView`.
- [x] Check: lint, tests, build. Commit.

Visible after: nothing: the tabs already show "Loading…" until their range arrives.
Needs you: nothing.
Decided during the run: `CacheCard`, `MessageCostCard` and `SpendCard` lose their `range` prop instead of taking it required, and `rangeText` (`history.ts`) is deleted, since once the no-range texts go the prop is never read (it was only tested for truthiness); `Tokens` drops its unused `summary` prop for the same reason (`App.tsx` passes `view` only). Alternative: keep a required, unused `range: string`. To change: re-add the prop and `rangeText` and pass `rangeLabel(view.range, view.ctx.timeZone)` from `Tokens`.

### B58.2 The summary stops building the default windows

- [ ] Before any edit: copy the data dir into the scratchpad; with `CCA_DATA_DIR` on that
  copy, `npm run bench` (stored size and `--extra-months 24`) and
  `npm run bench -- --now <iso> --out <old>`.
- [ ] `src/core/summary.ts`, `src/dashboard/anonymize.ts` as in Design.
- [ ] Tests: `summary.test.ts`, `ranged.test.ts`, `anonymize.test.ts`,
  `src/server/routes.test.ts` (the conversation title and the sessions windows read from
  `/api/range`).
- [ ] Docs: `src/core/ranged.ts`'s comments on `RangedSummary` and `buildRanged`;
  `AGENTS.md`'s history tabs line (`RangeFrame` renders the content once the range's data
  is there); delete B58 from `docs/backlog.md` and the `weekly` rows from B73's list.
- [ ] Check: the same benches on the copy after the change; a scratchpad script parses
  both `--out` files and asserts the old `summary` without the five keys equals the new
  one, and `ranged` and `widget` are equal (AC3). Lint, tests, build. Headless browser on
  a preview server over the copy: each history tab shows its content after "Loading…",
  with and without Hide names, desktop and phone width, no console error; Overview and
  Plans as before.
- [ ] Delete this plan; the commit message names `docs/plans/summary-default-windows.md`.
  Commit.

Visible after: nothing on screen; the summary builds faster (AC6).
Needs you: nothing.
