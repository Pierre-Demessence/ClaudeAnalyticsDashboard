# B52 Unused value per week

## Goal

The Weeks tab shows, for each week, what the part of the weekly limit left unused at the
reset was worth in plan money, and the total over the weeks shown. The week in progress
shows what its room left is worth, not a loss.

## Acceptance criteria

- AC1 WHEN a finished week has a peak %, THE SYSTEM SHALL value it at the weekly price of
  the plan it ran on (`PLAN_PRICES[plan] × 12 / 52`) × (100 − its peak % on that plan) / 100;
  a peak at or above 100% is worth 0. Check: unit test (`weekHistory.test.ts`).
- AC2 WHEN a week's usage restarted (parts), THE SYSTEM SHALL add up its parts, each at its
  own plan's weekly price prorated to the part's length and its own final %. Check: unit test
  with an upgrade and with a free reset.
- AC3 WHEN a week starts before the subscription start, THE SYSTEM SHALL count only the time
  from that start; a week (or part) that ends before it has no value. Check: unit test.
- AC4 WHEN a week has no peak %, or is estimated from transcripts that start after the
  week's start (`transcriptsFrom`), THE SYSTEM SHALL give it no value: its cell shows "–"
  and the total leaves it out. Check: unit test and `Weeks.test.tsx`.
- AC5 WHEN a counted week's % is estimated, THE SYSTEM SHALL show its value with the "~" the
  peak % already uses, and the total with "~" when any week it counts is estimated. Check:
  `Weeks.test.tsx`.
- AC6 WHEN the week is in progress, THE SYSTEM SHALL show the value of the room left at its
  current % as "<amount> left", in the secondary text color, and leave it out of the total.
  Check: `Weeks.test.tsx`.
- AC7 WHEN the Weeks tab shows a range (or the default 12 weeks), THE SYSTEM SHALL show the
  total of the finished weeks of all pages of the list, not only the page shown. Check:
  `Weeks.test.tsx` with more than 12 weeks in a range.
- AC8 WHEN the Week list is shown, THE SYSTEM SHALL keep its existing columns and rows as
  they are, with the new column between "Without the limit" and "Source" and the total in
  a footer row under it; text columns (Projects, Source) read from the left, numbers from
  the right. Check: screenshots at 1280 × 720 and 390 px wide, light and dark, with a
  restarted week, an estimated week and the week in progress in view.

## Design

- **Only the weekly all-models limit counts.** The 5-hour windows and the Fable cap (B14)
  sit inside it: room left there is not money left. A doc comment on the function says so.
- **List prices**, monthly × 12 / 52 per week, as `valueForMoney.ts` does without a billing
  date: credits for unused time and the billing day do not change what a week of the plan
  is worth.
- **Core** (`weekHistory.ts`): `WeekRow.unusedValue?: number` (USD) and
  `WeekHistory.stats.unusedValue?: { amount: number; estimated?: true }` (finished weeks
  only; absent when none has a value). `WeekHistoryInput.subscriptionStart?: number`.
  A row without parts uses `plan` and `planPercent` over the whole week (a plan change
  without a restart keeps the last reading's plan, as its peak does). The week in progress
  gets its value like the others; only the total and the display treat it apart.
- **Subscription start** is computed once in `prepareSummary` (it is now in `buildSummary`
  only) and passed to `buildWeekHistory` by both `summary.ts` and `ranged.ts`, so the
  default view and a range give the same numbers.
- **UI** (`Weeks.tsx`, List only): column "Unused value" with an `InfoTip` (what is
  valued, list prices, the week in progress apart); cells use `formatUsd`. Footer row
  `<tfoot>`: "Total" in the row header, the amount under the column, nothing in the other
  cells. The CSS rule that left-aligns text columns by position (`.week-table`
  `nth-child`) follows the new column order. The Timeline and the stat cards stay as
  they are.
- **Weeks not listed** (no reading and no message) are not counted. With the endpoint on,
  every week has readings; without it, an idle week is missing from the list as it
  already is.
- **Not in scope**: the widget, the Plans tab, a billing-cycle view.

## Checklist

### B52.1 Unused value in the week history

- [ ] `weekHistory.ts`: the `subscriptionStart` input, `unusedValue` per row (parts
  prorated, clipped to the subscription start, none for AC4's cases), the stats total
  over finished weeks with its `estimated` flag.
- [ ] `summary.ts` / `ranged.ts`: `subscriptionStart` from `prepareSummary`, passed to
  both `buildWeekHistory` calls.
- [ ] Tests for AC1–AC4 and the total's rules (in-progress left out, estimated flag).
- [ ] Check: `npm run lint`, `npm test`, `npm run build`.

Visible after: nothing: the API carries the new numbers; the tab shows them with B52.2.
Needs you: nothing.

### B52.2 Column and total on the Weeks tab

- [ ] `Weeks.tsx` List: the column, the `~` and "left" forms, the footer total.
- [ ] `styles.css`: the text-column alignment selector, the table's `min-width` if the
  new column needs it.
- [ ] `Weeks.test.tsx`: AC4–AC7.
- [ ] Screenshots for AC8, looked at in the main session.
- [ ] `CHANGELOG.md` Unreleased › Added: one line (load the `user-docs` skill).
- [ ] Finish: delete B52 from `docs/backlog.md` and `docs/roadmap.md`, delete this plan.
- [ ] Check: `npm run lint`, `npm test`, `npm run build`.

Visible after: the Week list on the Weeks tab has an "Unused value" column and a total row.
Needs you: look at the Weeks tab on your data and say whether the amounts look right
(at the end).
