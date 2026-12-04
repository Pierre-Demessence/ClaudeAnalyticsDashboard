# B22 Capped sessions' estimate without the limit

## Goal

On the Sessions tab, a 5-hour session that hit its limit shows how high it would
have gone without the limit, the way the Weeks tab does for weeks: the same estimate
the Plans tab already counts.

## Acceptance criteria

- AC1 WHEN a finished session that the Plans tab compares (`planFit.sessions`) has an
  estimate above its peak at the displayed precision, THE Session list SHALL show it as
  `≈ <n>%` in a "Without the limit" column after Peak, on the plan the session ran on
  like its peak. Check: `sessionsData.test.ts`, `Sessions.test.tsx`.
- AC2 WHEN the estimate equals the peak at the displayed precision, or the session is in
  progress, outside the compared weeks, or ran on a plan without a 5-hour limit, THE cell
  SHALL be empty. Check: `sessionsData.test.ts`.
- AC3 The column behaves as the Weeks tab's "Without the limit" column: the same header,
  an `InfoTip` on the header, the same `≈` text and `wk-uncapped` style, and a tooltip on
  the value saying the minimum (the peak), how long the limit hid and since when, filled
  at the typical pace, naming the plan when it is not the current one. Check:
  `Sessions.test.tsx`, screenshot.
- AC4 WHEN a timeline block's session has an estimate, its block tooltip SHALL add a line
  `≈ <n>% without the limit`; the block's label is unchanged. Check: `Sessions.test.tsx`.
- AC5 The numbers match the Plans tab's: a session's value is its `FitSession.demand`
  converted to the session's plan with `convertPercent(…, 'fiveHour')`. Check:
  `sessionsData.test.ts` builds its input with `buildPlanFitInput`.
- AC6 Range views show the estimate for the sessions inside the compared weeks only, as the
  Weeks tab's rows do. Check: `Sessions.test.tsx` with a range view.

## Design

- `FitSession` (`src/core/planFit.ts`) gains `start` (ISO, the window's start: the join
  key, identical between `/api/summary` and `/api/range` since both use
  `prepareSummary`'s `sessionWindows`), `plan` (the plan the window ended on, already
  computed in `buildPlanFitInput` as `from`) and `hiddenHours` (the time after the cap,
  0 when not capped). Nothing else in the fit changes.
- `sessionsData.ts` gets `uncappedSessionOf(planFit, window)` mirroring
  `uncappedOf` (`weeksData.ts`): find by `start`, convert `demand` and `floor` from
  `planFit.plan` to `fit.plan`, return it only when `differs` from `window.peak`.
  And `uncappedSessionTip(window, fit, plan, timeZone)` mirroring `uncappedTip`: "At least
  100% of Pro: 2 h 40 min after the limit at 14:05 were filled at your typical pace."
  (`formatDuration`, `formatTime` of `cappedAt`; the plan named only when it is not the
  current one). Reuse `uncappedText` and `differs` rather than copies.
- `Sessions.tsx`: the column in `List`, the tooltip line in `windowTip`. No stats-card
  median: the Plans tab has no typical session, and the tab's default 7 days are not the
  compared weeks.
- No new stored field, no `SCAN_FORMAT` bump, nothing to anonymize.
- Data on the current setup: 16 of the 179 compared sessions read above their peak
  (Pro sessions at 100% reading about 160–180% of Pro).

## Checklist

### B22.1 `FitSession` carries its window

- [ ] Add `start`, `plan`, `hiddenHours` to `FitSession` and fill them in
      `buildPlanFitInput`; extend the "capped sessions" tests in `planFit.test.ts`
      (start and plan of a window that crossed an upgrade, hidden hours of a capped and
      an uncapped window). `npm test`, lint, build.

Visible after: nothing: the field is read by B22.2.
Needs you: nothing.

### B22.2 Sessions tab shows the estimate

- [ ] `uncappedSessionOf` and `uncappedSessionTip` in `sessionsData.ts`, tested on input
      from `buildPlanFitInput` (AC1, AC2, AC5), including a Pro session read on Max5.
- [ ] Column and block tooltip in `Sessions.tsx`; `Sessions.test.tsx` covers AC3, AC4,
      AC6.
- [ ] CHANGELOG line under Unreleased / Added.
- [ ] Screenshots of the Sessions tab at 1280 × 720 and phone width, light and dark, with
      a capped session in view, looked at before reporting.

Visible after: the Sessions tab's list shows "Without the limit" for capped sessions,
and the timeline's block tooltip adds the line.
Needs you: look at the Sessions tab on the Docker dashboard after `npm run docker:up`
(at the end).
