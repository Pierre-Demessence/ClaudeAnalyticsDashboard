# B67 + B14 Exact percentages and the Fable cap

Status: finished, waiting for the user's review.

## Goal

Read the usage endpoint's one-decimal percentages instead of its rounded-up ones, so
the % per dollar is no longer biased high, and read the Fable cap (a weekly cap on
one model inside the weekly limit), store it with each reading and show it on the
Overview's Weekly limit card and in the Calibration tab's readings.

## Acceptance criteria

- AC1 WHEN the endpoint's answer has a numeric `five_hour.utilization_precise` or
  `seven_day.utilization_precise`, the snapshot's `fiveHour` / `weekly` take it; WHEN it
  is missing, null or not a number, they take `utilization` as before; each window
  falls back on its own. A window with `_precise` but no `utilization` uses `_precise`.
  Check: `endpoint.test.ts` (`FULL_RESPONSE` gives `weekly` 22.6 and `fiveHour` 40.3).
- AC2 WHEN `limits[]` holds entries of kind `weekly_scoped` with a
  `scope.model.display_name`, the snapshot gets one `modelCaps` item per entry: `model`
  (the display name), `percent` (`percent_precise`, falling back to `percent`) and
  `allowance` (`allowance_percent_of_weekly` of the `weekly_scoped_shares` entry whose
  `limit_index` is that entry's index in `limits`). Entries are matched by `kind` and
  `scope.model`, never by position or name. Check: `endpoint.test.ts`, including two
  scoped entries.
- AC3 WHEN there is no such entry, or an entry lacks a model name or a numeric percent,
  that entry is skipped and an empty list is not stored; no shares entry with the right
  `limit_index` leaves `allowance` out; `limits` never makes the answer `bad-shape`.
  Check: `endpoint.test.ts`.
- AC4 `current.modelCaps` holds the caps of the newest endpoint reading of the current
  week, with that reading's time, only when that reading has caps, is in the same part
  of the week as the latest reading (after any restart, `restarts.ts`) and is under
  `STALE_WARNING_MS` (6 h) old; otherwise it is absent. A manual reading newer than the
  endpoint one does not hide fresh caps. Check: `summary.test.ts`, with cases for a
  newer manual reading, a newest endpoint reading without caps after one with caps, a
  restart, a stale reading and a new week.
- AC5 WHEN `current.modelCaps` is set, the Weekly limit card shows one row per cap
  (Fable today) as drawn on the board chosen at B14.1, desktop and phone; without
  `allowance` the row has no cap-size text; WHEN absent, the card is unchanged. The
  Overview's limit row may grow taller and the pacing chart move down; the cards keep
  their order and widths. Check: `Overview.test.tsx`, plus screenshots at 1280 × 720 and
  phone width, light and dark, side by side with the board.
- AC6 WHEN at least two readings differ on a model's cap %, the Calibration tab's
  readings table has a cap column named after the model ("Fable cap") (as the Claude Code share column, hidden when
  uniform), a reading without it showing `—`. Check: `Calibration.test.tsx`.
- AC7 The readings table shows the weekly, 5-hour and cap cells with at most one decimal:
  22.6%, 40.3%, 11.4%; old whole readings show 23%. Check: `Calibration.test.tsx`.
- AC8 A weekly or 5-hour % from 99 to under 100 shows one decimal, rounded down (99.6%,
  99.96 → 99.9%), never 100%, on the Overview, the status bar and the widget: the limit is
  not reached yet and the last point is worth reading closely. Under 99 and at 100 or more
  it shows whole. Check: `format.test.ts`, `widget/src/view.rs` test, and the widget's
  golden image with "~99.9%" fitting its slot.
- AC9 Existing `snapshots.jsonl` lines (whole numbers, no `modelCaps`) load and count as
  before. Check: the existing summary and calibration tests pass unchanged.

## Design

- **Same fields for precise values.** `weekly` and `fiveHour` hold the precise value when
  the endpoint gives one, so calibration, forecast, restarts, week history, backtest and
  the widget get it without a change. A separate `weeklyPrecise` field would make every
  consumer choose. Old and manual readings keep their whole numbers. The review found no
  consumer that assumes whole numbers: restarts need a 2-point drop, the fit and drift
  floors compare numerically, nothing dedupes on percentages.
- **Displays round to the nearest whole number** (`formatPercent`, the widget's
  `p.round()`), except AC8: a reading of 4.2 shows 4% where claude.ai shows 5%. The
  thresholds (95% for a 5-hour window, 98% for a week, user-set) compare against the
  precise value; a window at 94.3 no longer counts as hitting the limit.
- **Data change** (`core/types.ts`): `Snapshot.modelCaps?: ModelCap[]`, with
  `ModelCap = { model: string; percent: number; allowance?: number }`, and doc comments
  on `weekly` and `fiveHour` saying endpoint readings have one decimal, older and manual
  ones are whole. `percent` is of the cap, as claude.ai shows it; its share of the week
  is `percent × allowance / 100`, so `used_percent_of_weekly` (rounded up) is not stored,
  nor `resets_at` (the week's). Additive: older versions of the app ignore the field.
  No `SCAN_FORMAT` bump (transcripts are untouched).
- **Summary** (`core/summary.ts`): `CurrentWeek.modelCaps?: { caps: ModelCap[]; readAt: string }`
  per AC4, compared on the snapped reset times `latest` already uses (`snapResets`) and
  the part starts of `partStartOf` (`restarts.ts`). No estimate between readings.
- **Overview** (recommended placement, drawn at B14.1): a slim row under the Weekly
  limit card's meter, in that card because the cap lives inside the week and resets with
  it, as Settings > Usage puts the Fable bar under the week. The row: the model's swatch
  and name, its % of the cap, a thin bar filled in the model's series color
  (`dashboard/models.ts`, `--series-4` for Fable), and the cap's size ("up to 50% of your
  week"). Reuse candidates, checked when drawing: the status bar's `MiniMeter`
  (`StatusBar.tsx`) and `Swatch` (`Legend.tsx`).
- **Calibration** (`ReadingsCard.tsx`): one cap column per model seen, built like the
  share column (`columns.share`, `isUniform`); one formatter with at most one decimal for
  the three percent cells. The manual-reading form does not take a cap %: the endpoint is
  its only source.
- **Backlog, when the item that defers it is done:** the backtest check of precise
  readings, after 3 weeks of them (B67.2); the "If you only use Fable" time left ignores
  the cap, and a per-model cap may explain weeks of one plan disagreeing on the % per
  dollar (B14.4).
- **Docs:** `docs/technical/usage-endpoint.md` "Read" column; README "Privacy" gets one
  row for the endpoint's answer listing every field read (both windows, the Claude Code
  share, the model caps); CHANGELOG under Unreleased.

## Checklist

### B14.1 Draw the Fable row

- [x] Load the `claude-design` skill. One page "Fable cap" in the project canvas
  (<https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV#page-fable-cap>): screenshots of
  the real app on real data with the row and column added, at 1280 × 720 and on a phone,
  light and dark, and the readings table. Its note lists the binding parts and the
  sample numbers.

Visible after: the board in the canvas.
Needs you: choose or correct the board (stops the run).

### B67.2 Precise percentages

- [x] `parseUsageResponse` (`src/collector/endpoint.ts`): AC1, tests.
- [x] `types.ts` doc comments; `ReadingsCard.tsx` cell format (AC7); the 99–100 display
  (AC8) in `format.ts` and `widget/src/view.rs`; tests (`npm run widget:test` for Rust).
- [x] Docs: usage-endpoint.md, README Privacy row, CHANGELOG ("Weekly and 5-hour
  percentages are exact to one decimal, so they can read one point below claude.ai's"),
  backlog: delete B67, add the backtest check.
- [x] `npm run lint`, `npm test`, `npm run build`.

Visible after: new readings show one decimal on the Calibration tab; the Overview,
status bar and widget can read one point below claude.ai.
Needs you: nothing.
Decided during the run: the widget's percent, dot and reset texts moved 10 px right in `widget/widget.svg` (136, 142, 150 instead of 126, 132, 140), because "~99.9%" overlapped the bar's end in its slot; the reset text still ends before the 200 px edge. Alternative: a narrower bar, which changes the fill math in `template.rs`. Change it by editing those x values, running `UPDATE_SNAPSHOTS=1 cargo test` and re-rendering `docs/screenshots/widget-light.png` and `widget-dark.png` (retaken with the new spacing: 5-hour 26%, weekly 29%, 600 × 144).
Decided during the run: on the Budget pacing chart, the "actual 99.6%" label sits under the dot (right of it, when the dot is near the limit line and there is no room left of it) instead of above it, and every `.pacing-value` text (the forecast "291%" included) gets a halo in the card's color (`stroke` with `paint-order` in `styles.css`). Why: a one-decimal label near 100% ran into the limit line and the "limit" text; the halo keeps text readable where a line crosses it (the dotted restart line still crosses the label on desktop, as it does the "usage reset" label). Alternatives: the label above the dot with a shifted limit text, or no halo and a shorter label. Change it in the `labelY` values in `PacingChart.tsx` and the `.pacing-value` rule.
Decided during the run: the golden images `limit-light.png` and `limit-dark.png` now show the weekly row at an estimated 99.96% ("~99.9%") in place of 61.5% ("~62%"), to cover AC8's slot check.

### B14.2 Store the Fable cap

- [x] `ModelCap` and `Snapshot.modelCaps`; parse in `parseUsageResponse`; tests for AC2,
  AC3 beside `FULL_RESPONSE`.
- [x] usage-endpoint.md "Read" column for `limits[]` and `weekly_scoped_shares[]`;
  README Privacy row adds the caps.
- [x] lint, test, build.

Visible after: nothing: readings store the cap, no screen reads it yet.
Needs you: nothing.

### B14.3 The cap in the summary

- [x] `CurrentWeek.modelCaps` in `summary.ts`; tests for AC4 and AC9.
- [x] lint, test, build.

Visible after: nothing: the summary carries it, no screen shows it yet.
Needs you: nothing.

### B14.4 Build the Fable row and column

- [x] Weekly limit card row (AC5) and readings column (AC6) per the chosen board; tests.
- [x] Screenshots per AC5, side by side with the board.
- [x] CHANGELOG ("The Weekly limit card shows the Fable cap"); backlog: delete B14, add
  the two items above; the Fable cap's "(B14)" in B52, and in `docs/plans/unused-value.md`
  if that plan still exists, becomes plain text.
- [x] lint, test, build.

Visible after: the Overview's Weekly limit card shows the Fable cap after the next
endpoint reading; the Calibration readings get a Fable cap column.
Needs you: look at the Overview with your data after a reading (at the end).

Decided during the run: the cap's series is found by matching the cap's display name to a series label in `dashboard/models.ts` (case-insensitive), and an unknown model takes the "Other" color. Why: the endpoint gives a display name, not a family key, and Fable's color is then `--series-4`, as the plan says. Alternative: map through `modelFamily`. Change it in `seriesOf` in `ModelCapRows.tsx`.
Decided during the run: the size text spans the bar and % columns (`grid-column: 2 / -1`) so "Fable can use up to 50% of your week" stays on one line on a 390 px phone, as on the board. Change it in `.model-cap-note` in `overview.css`.
Decided during the run: the row sits between the meter and the advice line (the board shows no advice in the Weekly card, so the order was not drawn). Change it by moving `ModelCapRows` in `LimitCard.tsx`.
