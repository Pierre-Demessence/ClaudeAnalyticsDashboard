# B95 Limits stay right through a usage offer, and the 5.6 models are priced

Status: approved, to be built in a worktree. Next: B95.2.

## Goal

Forecasts, time left, plan advice and the Calibration tab stay right during Anthropic's 2× usage
offer and after it ends, and Opus 5.6 and Sonnet 5.6 cost what Anthropic charges for them.

## Facts

- The offer (<https://support.claude.com/en/articles/19096155-holiday-2026-usage-promotion>): from
  2026-12-21 11:00 PT (19:00Z) to 2027-01-03 16:00 PT (2027-01-04 00:00Z), usage counts half toward
  the 5-hour and the weekly limits, on Pro, Max and Ultra. Usage before the start keeps its %.
  Anthropic may end it early.
- Prices (<https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6>): Opus 5.6 $4 / $20, Sonnet 5.6
  $2 / $10 per million input / output tokens. Cache reads $0.20 and $0.10, as on the 5.5 models (the
  `claude-api` skill's model notes).
- `prefixOf` (`src/core/pricing.ts`) falls back to `claude-opus-5` and `claude-sonnet-5`: too dear.
- Records hold tokens and readings hold the raw %, so past days correct themselves.

## Acceptance criteria

- AC1 A `claude-opus-5-6` message costs the same as the same tokens on `claude-opus-5-5`, and
  `claude-sonnet-5-6` as `claude-sonnet-5-5`, every token kind included. Check: `pricing.test.ts`.
- AC2 WHEN readings before, during and after an offer come from one true rate, the weekly and the
  5-hour fits return that rate. Check: `calibration.test.ts`, `summary.test.ts`.
- AC3 At a flat $100 a day and 0.1 % per dollar, a week outside the offer projects to 70 %, one
  inside it to 35 %, and the week 2026-12-30 20:00Z to 2027-01-06 20:00Z to 49.2 % (4 days 4 h at
  half, 2 days 20 h in full), asked before or after the offer ends. A 5-hour window at 40 %, whose past
  sessions spent $10 from there on, at 4 % per dollar, projects to 80 % outside the offer, 60 % inside
  it and 70 % when it ends halfway through the time left. Check: `forecast.test.ts`, for each method
  that has a `k`.
- AC4 WHEN the projected limit or the active time left falls after the offer's end, it counts the
  time before the end at half and the rest in full. Check: `forecast.test.ts`, `activePace.test.ts`.
- AC5 Weeks inside or across the offer with an unchanged true rate are not marked off and raise no
  "the limit may have changed" alert on the Calibration tab. Check: `limits.test.ts`.
- AC6 The Plans tab counts an offer week at the normal rate: a Max week read at 40 %, all inside the
  offer, weighs 80 % on Max and 400 % on Pro, and a 5-hour session doubles the same way, stopped by
  the limit or not. Weeks and Sessions keep showing the % that was read, with no "without the limit"
  estimate because of the offer, and a Pro week read at 60 % is not called one that ran into its limit.
  Check: `planFit.test.ts`, `plansData.test.ts`, `weeksData.test.ts`, `sessionsData.test.ts`.
- AC7 Without a message or reading inside an offer, and with no window reaching into one, every
  number is unchanged. Check: the existing tests pass unedited, except those asserting 5.6 prices.
- AC8 The cost of usage (every spend figure, per week, session, day, model or project) is the same with
  or without an offer. Dollars worked out from a % (a week's unused value, a plan's API value) follow
  the %. Check: `summary.test.ts`, the same records with `offers` given and empty.
- AC9 The three texts of "On screen" show in the case each names and in no other: the "Offer" row is
  gone once the offer has ended. Check: `Calibration.test.tsx`, `Plans.test.tsx`, and screenshots.
- AC10 WHEN a stored model takes its price from a shorter name in the price list, and the rest of its name
  is not a date (`-20251001`), the Calibration card says which price it counts at ("No price for Opus 5.7
  yet: counted as Opus 5."). An exact or dated name shows nothing, and a model nothing matches keeps
  "counted as $0". Check: `pricing.test.ts`, `summary.test.ts`, `Calibration.test.tsx`.

## Design

**One rate, two meters.** `k` (% per dollar) always means the normal rate. A dollar spent during an
offer weighs `1 / multiplier` of a dollar on the limit. Costs shown stay in plain dollars; only a
conversion between dollars and % uses the weight.

New `src/core/offers.ts`, pure:

- `Offer { from; to; multiplier }` (ms, `to` exclusive) and `OFFERS`, the one constant to edit when an
  offer is added or ends early. Entries stay after their end: the fits and the 12-week views still read
  those weeks. Functions take `offers = OFFERS`, and `SummaryInput` an optional `offers`, for tests.
- `limitCost(costBetween, offers)` returns a `costBetween` in limit dollars: the cost less, per offer,
  the cost of the overlap × `(1 - 1 / multiplier)`. `RecordIndex` does not change.
- `limitMs(from, to)`: the span with offer time weighted the same way; `afterLimitMs(from, ms)` is
  its inverse.
- `offerAt(ms)`: the running offer, for the Calibration tab, and to weigh one record where there is no
  span to subtract from (`pressureByCost`, the cost per family `capsNow` adds).

**Past usage** (limit dollars in place of dollars): `calibrationPoints`, `fiveHourCalibrationPoints`,
`endedPartPercent`, `weeklyShares`, the usage since a reading and since the week's start in
`prepareSummary`, `capsNow`, `driftWindows` (its ratio; `cost` stays in dollars), the estimated 5-hour
peak in `fiveHourSpans`, the transcript-only weeks and `pressureByCost` in `buildWeekHistory`, and
`runRatioBacktest` with the 5-hour hit report in `backtest.ts`. `PreparedSummary` carries both
functions under distinct names, so a caller picks one on purpose.

**Future usage** (`forecast.ts`, `schedule.ts`, `activePace.ts`): paces and past sessions' costs stay
in plain dollars; the hours they fall in are weighted.

- Flat methods: `limitMs` replaces the clock for the time left, the time elapsed and the handover to
  the window's own pace. The cap time is found with `afterLimitMs`.
- 5-hour tails: weighting the time left cancels out there (the tail is spread over it, then multiplied
  back), so the tail's % is first multiplied by `limitMs(asOf, resetsAt) / (resetsAt - asOf)`.
- Scheduled method: its active hours are weighted on each side of an offer's edge (left, elapsed and
  handover alike), and `timeAfterActiveHours` weights each slot it walks.
- Active time left walks `afterLimitMs` from now, as if the use went on without a pause, which is how
  it is already cut at the reset.

**Plan comparison** (`planFit.ts`): `FitWeek` and `FitSession` gain `rate`, the factor from the % read
to the % at the normal rate: dollars over limit dollars of the span, or its time over `limitMs`
without any cost; per part for a restarted week, then weighted by each part's %. `demand` and `floor`
stay on the rate the week had, since the Weeks and Sessions tabs compare them with the reading.

- `weekPercents`, `weekFloors` and `evaluatePlans` multiply by `rate`. In `weekCosts` only the hidden
  part, `(demand - floor)`, gets it, never `week.cost`.
- The typical weekly and session paces are pooled at the normal rate, and divided by the span's `rate`
  when they fill its hidden time. A session filled at its own pace needs no division.
- A span with `rate` above 1 counts like one that ran on another plan: its reading and its measured
  blocked hours do not stand for the plan's normal limit.
- `plansData.ts`: `usageChange` weighs weeks by `demand × rate`, `heldBackText` judges the % read, and
  the chart's tooltip does not call a normal-rate % "read".

**On screen** (text in existing places, only while it applies):

- Calibration card: a row "Offer", "2× usage until 4 Jan, 01:00" (the viewer's time zone), while one runs.
- Limit drift tooltip, for a week touching an offer: "2× usage, counted at the normal rate".
- Plans table card, when a compared week touches one: subtitle "2× usage weeks count at the normal rate".

**Accepted limits:**

- The multiplier is the published one, not learned: the 5.6 models came out as the offer began, so the
  readings cannot tell the two apart (B96).
- Accounts created after 2026-12-21 10:00 PT are left out of the offer, and nothing read tells them
  apart. For them the fit doubles during the offer: forecasts past its end and offer weeks on Plans read
  about twice too high, and the drift alert can show. No setting is added.
- An early end or a new offer is an edit of `OFFERS`, which reaches npm and Docker users with a release.
- Without a calibration, forecasts keep their current methods (`trend`, `typical`), unweighted.

## Checklist

- [x] **B95.1 Price the 5.6 models**
  - Add both models to `PRICES`, make them the Opus and Sonnet of `NEWEST_MODEL`, update the "checked"
    date. Failing test first (AC1).
  - Report a price borrowed from an older model (AC10): the model keeps that price, since a rough cost beats
    $0; the summary lists it with the model whose price it takes, beside `unknownModels`, and `FitCard`
    shows it as it shows those, with the display names of `dashboard/models.ts`. Screenshots of the
    Calibration card, light and dark, 1280 and 390 px.
  - `CHANGELOG.md`: the prices under Fixed, the warning under Added.
  - Visible after: costs that include Opus 5.6 or Sonnet 5.6 drop, past days included. The warning shows
    only once a model newer than the price list is used.
  - Needs you: nothing.
- [ ] **B95.2 Count past usage at the offer's rate**
  - `offers.ts` with its tests (edges, a span across both ends, no offer, the inverse), then every place
    under "Past usage" and the Calibration card and drift tooltip texts (AC2, AC5, AC7, AC8, AC9).
  - Check: tests; `npm run bench -- --now 2026-12-21T18:00:00Z --out <file>` gives the same file before
    and after, and at one later `--now` only values resting on the fits or on usage in the offer differ;
    screenshots of Calibration, light and dark, 1280 and 390 px.
  - Visible after: Calibration shows the offer and a steady rate, and a % marked as an estimate
    (Overview, Weeks, Sessions, the taskbar widget) counts the offer. Forecasts read too high until B95.3.
  - Needs you: nothing.
- [ ] **B95.3 Forecasts and time left across the offer's end**
  - Everything under "Future usage" (AC3, AC4). Depends on: B95.2.
  - Visible after: the projections and the time left on Overview and Summary count the offer, and its
    end in the week of 30 December.
  - Needs you: compare the 5-hour % on Overview with Claude Code's `/usage` once while working (at the end).
- [ ] **B95.4 Plans at the normal rate, docs, end of the plan**
  - Everything under "Plan comparison" and the Plans subtitle (AC6, AC9); screenshots of Plans (the
    subtitle, an offer week's tooltip), Weeks and Sessions, sizes as in B95.2. Depends on: B95.2.
  - `CHANGELOG.md`: one line for the offer. `docs/decisions.md`: "A usage offer weighs the usage, not the
    rate" (rejected: learning the multiplier from readings; dropping offer weeks from the fits and the
    plan comparison). Delete B95 from the backlog and the roadmap, and this plan.
  - Visible after: Plans no longer suggests a smaller plan because of offer weeks.
  - Needs you: nothing.
