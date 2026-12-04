# B22 A capped session's estimate at its own pace, slowed as busy sessions slow

## Goal

A 5-hour session that hit its limit is estimated from its own pace before the limit,
slowed the way the user's busiest uncapped sessions slow down, instead of the typical
pace of all sessions (which reads a 100%-in-38-minutes session as 125%).

## Acceptance criteria

- AC1 WHEN a finished window was capped after `T` hours at `c`% (on the current plan)
  and enough busy sessions exist, THE fit SHALL set its demand to
  `max(peak, c + (c / T) × (5h-window end − cap) × s)`, with `s` from AC2.
  Check: `planFit.test.ts`.
- AC2 `s` (the slowdown) is pooled over the finished uncapped windows of the compared
  weeks whose cost in their first `T` hours is at or above the 75th percentile of those
  costs and above 0: `s = (Σ cost after T / Σ hours after T) / (Σ cost in first T / Σ T)`,
  computed per capped window since `T` differs. Check: `planFit.test.ts` with a hand
  computed `s`.
- AC3 WHEN fewer than 5 busy sessions exist for a capped window, THE fit SHALL fall back
  to the typical session pace (the current method), and with too little observed time
  to that one, to the peak. Check: `planFit.test.ts`.
- AC4 The Session list's tooltip names the method used: "filled at this session's pace,
  slowed as your busiest sessions slow" or "filled at your typical pace"; the column's
  `InfoTip` describes the own-pace method. Check: `sessionsData.test.ts`, `Sessions.test.tsx`.
- AC5 The Plans tab and the Weeks tab keep their verdicts and texts apart from session
  demands; the weeks' estimates are unchanged. Check: existing tests pass unchanged
  except session demand values.
- AC6 On the real data, the 4 Dec 13:30 session reads about 470% (± 50). Check: dev
  server on a copy of the data dir, screenshot.

## Design

- `PlanFitSource` gains `costBetween` (from `prepareSummary`, already used by the
  summary); `buildPlanFitInput` computes `s` per capped window from the uncapped
  `kept` windows' costs (`costBetween(start, start + T)` and `(start + T, end)`).
  Windows cut short (end − start < T) are left out of the pool.
- `FitSession` gains `pace: 'own' | 'typical'` for the tooltip; `thisWeekSessions` use
  the same pool (the compared weeks' windows).
- Named constants in `planFit.ts`: `BUSY_START_QUANTILE = 0.75`,
  `MIN_BUSY_SESSIONS = 5`.
- `docs/decisions.md`: the Plans-tab paragraph on hidden time says sessions use their
  own slowed pace, weeks the typical pace; rejected: the typical pace for sessions (the
  user's 23 busiest uncapped starts ended at 4.5× their first 40 minutes, not 1.3×),
  the plain own pace (1.6× too high on average), a low–high range (too wide to read).
- No stored data, no `SCAN_FORMAT` bump, no CHANGELOG line (the column is unreleased).

## Checklist

- [ ] Core: `costBetween` in `PlanFitSource` and `summary.ts`, the slowdown and the
      new demand, `pace` on `FitSession`, tests for AC1–AC3 and AC5.
- [ ] Dashboard: tooltip and `InfoTip` wording (AC4), tests.
- [ ] `docs/decisions.md` entry.
- [ ] Check on a copy of the data dir (AC6), screenshot at 1280 × 720.

Visible after: the Session list's estimates for capped sessions rise (4 Dec: about 470%).
Needs you: look at the Sessions tab after restarting `npm run dev` (at the end).
