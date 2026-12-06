# B68 Plans tab rework: fit by time blocked, any-model what-if, one comparison table

Status: B68.0 done (layout A and two menus chosen); B68.1 done, its screenshot check open in the main session; B68.2 done; B68.3 done, its screenshot check open in the main session and the plan's finish open until the user's review; finished, waiting for the user's review.

## Goal

The Plans tab recommends the cheapest plan that rarely blocks you, judged by how long each plan's
limits would have kept you waiting, not by how many weeks touched the limit. The what-if moves any
model's work to any other model, and the page no longer jumps when it changes. Your plan and the
recommended plan are told apart at a glance.

## Acceptance criteria

- AC1 WHEN a finished week ran on one plan (a free reset keeps one plan) and hit that plan's
  real limit, THE SYSTEM SHALL count as measured on that plan the hours from the hit (`hitAt`:
  the earlier of a weekly limit event and the first reading at 100% of the plan) to the end of
  the part it hit in (the reset, or the restart of a free reset), summed over its parts. A week
  without `hitAt` (only estimated to reach the limit) or on several plans has none. Check: unit
  tests, a free reset week among them (9 minutes, not the rest of the week).
- AC2 Otherwise THE SYSTEM SHALL estimate a week's blocked hours on a plan as the week's length
  × (1 − 100 / its estimate without the limit on that plan), 0 under 100%. A 5-hour window: its
  length × the same; measured on the plan it ran on from its first limit event, or its cap when
  `capPercent` is 100, to its end; none on a plan without a 5-hour limit (`convertPercent`
  undefined). A window's hours count only before its week ran out on that plan (week end −
  the week's blocked hours), so the same time is not counted twice. Check: unit tests.
- AC3 THE SYSTEM SHALL cap measured hours by the estimate of AC2, at every share: the shifted
  estimate when the share is above 0. Moving 25% of the work can thus clear an hour blocked at
  the very end of a week, and the count does not jump at the first share. Check: unit test,
  including the first share.
- AC4 THE SYSTEM SHALL give each plan its blocked hours per month (weeks plus windows, × 52 / 12
  / weeks compared) and a verdict: fits at 12 h or less, tight up to 48 h, too small above; too
  big when it fits, its busiest week stays under 50% and the next cheaper plan fits.
  `weeksCut` counts weeks and `sessionsCapped` windows with blocked hours above 0 (absent on a
  plan without a 5-hour limit). Check: unit tests at each bound.
- AC5 THE SYSTEM SHALL recommend the cheapest plan that fits, else the cheapest tight one, else
  the one blocking least; WHEN the recommended plan blocks 1 h a month or more, it SHALL name the
  cheapest dearer plan under 1 h and the monthly difference. Check: unit tests; on the
  maintainer's data the recommendation is Max with "Ultra never blocks you, for $100 more a month".
- AC6 WHEN a week ran on one plan, THE SYSTEM SHALL show on that plan its reading × (1 − share ×
  its shift), not the estimate without the limit, in the typical and busiest week and in "Each
  past week on"; other plans, and weeks on several plans, show the estimate. Check: unit test;
  on the maintainer's data Max's busiest week reads 100%, not ≈ 116%.
- AC7 WHEN the user picks a model to move, a model it runs on and a share, THE SYSTEM SHALL
  re-price that model's tokens at the newest model of the target family, for any ordered pair of
  Opus, Sonnet, Haiku and Fable, a dearer target raising the usage; Opus → Sonnet gives today's
  numbers. Check: unit tests against today's `sonnetSaving`.
- AC8 WHEN the what-if changes (models or share), THE SYSTEM SHALL keep every card and row at
  the same place and height, and show the average change in usage after the share buttons
  ("Usage −30%", "Usage +140%", empty at None) in a slot of fixed width. Check: a browser
  check clicking each share and pair at 1280 × 720 and 390 px, comparing element boxes; a
  component test that every slot renders at every share.
- AC9 WHEN the Plans tab is shown, THE SYSTEM SHALL lay it out as the chosen board, canvas page
  "Plans rework", board `PlansReworkA.dc.html` (frames embed `PlansRework.dc.html` with `option`
  a, two menus), desktop and phone, light and dark. Check: screenshots at 1280 × 720 and 390 px,
  light and dark, side by side with the B68.0 board pictures at the same size and theme.
- AC10 WHEN fewer than 3 weeks are compared, THE SYSTEM SHALL show "Not enough history yet" as
  today; without a calibration, "API value per $" shows "–" as today. Check: existing tests.
- AC11 WHEN the Weeks tab shows "without the limit", THE SYSTEM SHALL keep showing the estimate
  (its median from the weeks' estimates on the current plan, no longer the Plans tab's typical
  week). Check: `weeksData.test.ts`.

## Design

- **Why time, and why 100%.** A week at the limit an hour before its reset costs nothing worth
  paying for; one cut three days short does. Hits are read at the real wall (100%), not the
  Weeks tab's threshold setting, which only marks weeks (`docs/decisions.md`, threshold entry).
- **Core**: `WeekPart.hitAt` and `WeekRow.hitAt` (`weekHistory.ts`). `FitWeek` gains
  `ownBlocked?` (AC1), `hours` and `shifts` (replacing `shift`); `FitSession` gains `ownBlocked?`
  and `shifts`. `PlanFit` drops `overWeeks`, `weeksOver`, `sessionsOver`, gains
  `blockedPerMonth`, `weeksCut`, `sessionsCapped?`. `FitVerdict` is `fits | tight | tooBig |
  tooSmall`. `FIT_MAX_HOURS = 12` and `TIGHT_MAX_HOURS = 48` replace `CLOSE_MAX_WEEKS` and
  `CLOSE_MAX_SESSION_SHARE`. `bestPlan` (AC5), new `alternativeTo(fits, best)`. `weekPercents`
  and `weekFloors` take AC6. `heldBackText` tests `hit` on the cheaper plan's own weeks.
- **What-if pairs**: `ShiftPair` is `` `${from}>${to}` `` over `opus | sonnet | haiku | fable`.
  `pricing.ts`: `saving(record, to)` (cost minus cost at the newest model of `to`:
  `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-fable-5-1`; negative when
  dearer) replaces `sonnetSaving`; `RecordIndex.savings(i)` gives the savings per target, kept per record across builds. `shifts`
  holds each pair with a non-zero cost, computed only for the weeks and windows the plan fit
  reads. The what-if ignores the Fable cap (B14).
- **State**: `App.tsx`'s `shareKey` becomes `whatIf: { from, to, share }`, reset to Opus,
  Sonnet, None on leaving the tab. The first menu lists the four families, the second the other
  three; picking as source the current target moves the target to Sonnet (Opus when the source
  is Sonnet).
- **UI** as board A (`Plans.tsx`, `BestPlanCard.tsx`, a `PlanTable.tsx` replacing
  `PlanFitCards.tsx`, `WhatIf.tsx`, `plans.css`):
  - What-if in the title row (atop the content on a phone): "What if [model] work was done by [model]",
    native `<select>`s styled like the Settings dialog's plan select, the `Toggle`, the usage slot.
  - Best plan card: heading, name, tag ("your plan" / "switch from X"), "Saves $X / month" /
    "Costs $X more / month"; the verdict line ("Blocks you ≈ 1 h a month. A typical week uses
    87% of it.", "Never blocks you. …"; tight and too small use the same words with their
    icon); the alternative line ("Ultra never blocks you, for $100 more a month."); the
    held-back note ("Measured partly on a smaller plan whose limits you ran into: if you held
    back, expect to use more than this."). Each line has a reserved slot, one line high on
    desktop and two on a phone, kept when empty.
  - Table "Each plan on your last N weeks", in `TableScroll` on desktop: Plan ("Recommended"
    filled tag, "Your plan" grey tag), Price, Fit (icon and Fits, Tight, Too small, Too big),
    Typical week and Busiest week (value and today's meter), Blocked a month, Weeks cut short,
    5-hour capped ("x of N", "no limit"), API value per $. The recommended row is tinted
    (`--surface-1`). Info tips: "How long a plan's limits would have kept you waiting, per
    month."; "Weeks that ran out before their reset."; API value per $ keeps its text. On a
    phone `Plans` renders the board's stacked rows instead (name, tags, price; fit word and
    "Blocked ≈ … a month" or "Never blocks you"; the typical week bar; a meta line).
  - Hours: "never", "under 1 h", "≈ N h" under 48 h, else "≈ N days".
  - "Each past week on" opens on the recommended plan (`chartPlan` undefined until picked);
    "How far to trust the conversions" stays.
- **Known limit**: with 3 weeks compared, one long block weighs more than with 10;
  `MIN_FIT_WEEKS` stays 3.

## Checklist

### B68.0 Draw the tab

- [x] Canvas page "Plans rework": options A, B, C; what-if as two menus or one menu of pairs.

Decided: A with two menus, and AC6. Board pictures (1280 and 390 px, light and dark, share None;
desktop light at share All for the usage slot) are in
`C:/Users/pierr/AppData/Local/Temp/claude/s/295971870267/scratchpad/b68-boards/`; remake them by
the `claude-design` skill's Board pictures steps if that folder is gone.

Visible after: nothing in the app: the boards on the canvas.
Needs you: nothing.

### B68.1 Fit by time blocked

Depends on: B52 committed (it edits `weekHistory.ts` and `weeksData.ts`).

- [x] `weekHistory.ts`: `hitAt` on parts and rows; tests.
- [x] `planFit.ts`: AC1–AC6, the fields and constants above; rewrite `planFit.test.ts` cases.
- [x] `plansData.ts` (`cardVerdict`, `bestVerdict`, `overText`, `FIT_KIND`, `heldBackText`),
  `PlanFitCards.tsx`, `BestPlanCard.tsx`: the new fields and verdict words in today's layout.
- [x] `weeksData.ts`: AC11; fix the comments of `uncappedOf` and `uncappedMedian`.
- [x] Fixtures and tests: `plansData.test.ts`, `weeksData.test.ts`, `Plans.test.tsx`,
  `App.test.tsx`, `Sessions.test.tsx`, `Weeks.test.tsx`.
- [x] Screenshot of the Plans tab (desktop, light) looked at in the main session.
- [x] Check: `npm run lint`, `npm test`, `npm run build`.

Decided during the run: `evaluatePlans`, `weekPercents` and `weekFloors` take the what-if pair as an
optional last argument, `opus>sonnet` by default; B68.1 fills `shifts` from the existing `shift` (the
pair `opus>sonnet` only, through a `shiftsOf` helper) until B68.2 computes every pair. Why: the
plan's design reads `shifts` by pair. Alternative: add the argument in B68.2. Change: remove the argument and
the `shiftsOf` helper in `planFit.ts`.

Decided during the run: the user chose to cap measured hours by the estimate at every share (AC3
and AC5's check disagreed on the maintainer's data: Max read ≈ 15 h and was tight, with a jump at
the first share). `blockedHours` in `planFit.ts` has no `share` test any more, and AC3 and its unit
test are reworded to match. Alternative: measured hours stand alone at share 0. Change: restore
the `share > 0` test and AC3's old wording.

Visible after: in today's layout, the Plans tab recommends by time blocked (Max on the
maintainer's data) and its cards say "Blocked … a month".
Needs you: nothing.

### B68.2 What-if for any pair of models

Depends on: B68.1.

- [x] `pricing.ts`, `recordIndex.ts`: `saving(record, to)`; tests (AC7).
- [x] `weekHistory.ts`, `sessions.ts` (`withShift`), `summary.ts`, `ranged.ts`, `planFit.ts`:
  `shifts` in place of `shift`, only where the plan fit reads them.
- [x] `npm run bench` and `npm run bench -- --extra-months 6` before and after: the timings go
  in the commit message.
- [x] Check: `npm run lint`, `npm test`, `npm run build`.

Decided during the run: `shifts` is computed for the weeks listed (`weekHistory.ts`) and the windows of
those weeks (`withShifts` in `sessions.ts`) only; `FiveHourWindow.shift`, which the Sessions tab never
read, is dropped, and `withProjects` no longer prices anything. Why: the plan says `shifts` replaces
`shift` only where the plan fit reads them, and four targets cost more than one. Alternative: keep
`shifts` on every window. Change: call `withShifts` in `withProjects` and add `shifts` to `FiveHourWindow`.

Decided during the run: the shared pair types and the sums live in a new `core/shifts.ts`
(`ShiftPair`, `Shifts`, `DEFAULT_PAIR`, `addSavings`, `shiftsOf`), with `NAMED_FAMILIES` in `family.ts`,
so `weekHistory.ts` and `sessions.ts` do not import `planFit.ts`. Alternative: keep the types in
`planFit.ts`. Change: move them back and import them from there.

Bench (summary, this machine's data dir, `--now 2026-12-06T12:00:00Z`, 153k messages, then 594k with
`--extra-months 6`; three runs each, alternating, the first build timed apart from the median of the next
five): without the cache of savings, the first build takes 498–505 ms and a later one 354–383 ms
(780–806 and 579–590 ms with `--extra-months 6`), against 404–428 and 302–325 ms before the what-if
priced three targets. With it, the first build takes 530–543 ms and a later one 327–347 ms (853–928 and
521–553 ms with `--extra-months 6`): a later build is about 8% above the one-target figure, the first one
after a start about 30% above it, and the
cache holds about 19 MB of heap (28 MB with `--extra-months 6`). `bench -- --out` files of the code
without and with the cache are identical byte for byte (summary, widget and range, with and without
`--extra-months 6`), and with every `shift` and `shifts` key removed they match the one-target code's.

Savings are cached per record across builds (`WeakMap` in `recordIndex.ts`): only the first build
after the server starts re-prices.

Visible after: nothing: the dashboard still offers Opus on Sonnet until B68.3.
Needs you: nothing.

### B68.3 The tab as board A

Depends on: B68.2.

- [x] `App.tsx`, `TitleRow.tsx`, `WhatIf.tsx`: the `whatIf` state, two menus, the usage slot.
- [x] `Plans.tsx`, `BestPlanCard.tsx`, `PlanTable.tsx` (delete `PlanFitCards.tsx`), `plans.css`.
- [x] `Plans.test.tsx`: AC5's lines, AC8's slots, AC10.
- [x] Browser check for AC8; screenshots for AC9 beside the board pictures, looked at in the
  main session.
- [x] `CHANGELOG.md` Unreleased: Changed (the recommendation by time blocked, the table) and
  Added (any pair of models in the what-if); load the `user-docs` skill.
- [ ] Finish: in `docs/decisions.md`, replace "Plans tab: best plan by verdict, Opus as Sonnet at
  today's price" (fit by time blocked, 12 h and 48 h, measured hours on the plan a week ran on,
  readings on it) and fix the threshold entry's sentence on "a plan's weeks over"; delete B19 and
  B68 from `docs/backlog.md` and B68 from `docs/roadmap.md`; delete this plan.
- [x] Check: `npm run lint`, `npm test`, `npm run build`.

Decided during the run: the usage slot shows the change in usage weighted by each compared week's demand
(`usageChange` in `plansData.ts`), "Usage −28%" on the maintainer's data at All. Why: the plan says "average
change" without the weights, and the tab's % are demand-based. Alternative: a plain mean of the weeks'
`shifts`. Change: `usageChange`.

Decided during the run: the "at least N%" text under an estimated typical or busiest week is a tooltip on its
value (focus, hover, tap), and the best plan card has no "x% of Opus work on Sonnet" tag nor the what-if's info
tip, since the title row already says the pair and the share and the board draws neither. Why: the board's
table rows hold one line, and a second line would change a row's height with the what-if. Alternative: the
minimum as a second line in the cell. Change: `Value` in `PlanTable.tsx`.

Decided during the run: the best card's reserved lines are two lines high below 1100 px, not only on a phone
(a one-line slot wraps in a narrow desktop window and would jump), and on a phone the "Saves / Costs" amount has
its own reserved line under the plan name, since beside the name it wraps only when the best plan is not yours.
Each phone card thus has one empty line more than the board when nothing is to say. The chart's legend keeps
two lines on a phone for the same reason. Alternative: let those lines grow, as AC8 forbids. Change: `.fit-slot`,
`.fit-action` and `.fit-legend` in `plans.css`.

Visible after: the Plans tab as board A: the best-plan card, the table, the two-menu what-if,
no jumps when it changes.
Needs you: look at the tab on your data and say whether the recommendation and hours look
right (at the end). Also say whether you accept two differences from board A: on a phone the
"Saves / Costs" amount keeps a reserved line under the plan name (board A: the verdict line
right under the name), and the what-if has no info tip saying the numbers are estimates
(keep a short one next to the usage slot, or not) (at the end).
