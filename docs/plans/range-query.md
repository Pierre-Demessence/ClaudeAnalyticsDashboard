# B90 One range query

Step of `docs/plans/usage-views.md` (its Design, "One query"); answers its AC6 and AC7.

Status: finished, waiting for the user's review.

## Goal

The usage cards stop each adding up the records their own way: one query, measures × a
dimension × a grain under a filter, answers them on the server, and the Tokens chart reads it
first, with the same bars as today.

## Acceptance criteria

- AC1 A query over a range sums the range's calls that match its filter, per measure as the
  Design defines it; rows come per dimension value, per bucket of the grain, or both. Check:
  `usageQuery` tests per measure, dimension and grain (a conversation straddling the range
  start, a DST day, a call without a branch or version); model × day and model × week rows
  equal `aggregate()` on the same records (`calls` for `messages`), over a sub-range, a week
  run ending mid-range and an empty range (the cases `aggregate.test.ts` checks today).
- AC2 Filters: values of one kind match any (project A or B), kinds combine (project A and
  model X); a call's project is where its conversation started (as the Projects view counts
  it); a branch names a branch of one project. A value matching nothing gives empty answers,
  not an error. A named query marked unfiltered ignores the filter. Check: `usageQuery` and
  `ranged` tests.
- AC3 Keys hold no name: each project and branch key matches `^[0-9a-z]{1,11}$` and differs
  from its name and path; the same input gives the same key in two builds. Check: unit test.
- AC4 `GET /api/range` takes `project`, `model` and `branch`, each repeatable; it answers 400
  for an empty value, a value over 200 characters or more than 100 values of one kind. A filter
  changes only `usage`: every other section equals the unfiltered answer. It reads the stored
  data only (parent AC6). Check: `routes` tests.
- AC5 The Tokens chart draws the same bars: on one copy of the maintainer's data dir
  (`CCA_DATA_DIR` in the scratchpad, so no collector run lands between), `npm run bench --
  --now <iso> --tz <zone> --out <file>` before B90b and after it gives byte-identical
  `summary`, `widget` and `ranged` without `usage`; a throwaway script finds `usage.day` and
  `usage.week` (bucket, model, input, output, cacheRead, cacheWrite, cost, messages) equal to
  `usage.chartByDay` and `usage.chartByWeek` (bucket, key, the same, calls), sorted alike.
  The `ranged`, `summary` and `routes` assertions on these rows keep their values. Check: the
  files and script; the tests.
- AC6 With Hide names on, the names a row carries (project name and path, branch, conversation
  title) are masked by the masker that masks `breakdown`, so a project reads the same in both;
  a row without a name stays without one. Check: `anonymize` tests on a hand-built `usage`
  with project, branch and conversation rows; its leak test covers `usage`.
- AC7 `npm run bench` gains `range 28d filtered`: the 28-day range filtered to its costliest
  project and that project's costliest model. In each mode it takes at most 10 % longer than
  `range 28d` (a miss is run again, the better median counts). Check: the bench output.
- AC8 `npm run lint`, `npm test` and `npm run build` pass with no new warning. Check: commands.

## Design

- **The query** (`src/core/usageQuery.ts`): `runQuery(index, range, query, filter, ctx)`,
  `query = { by?: Dimension; grain?: 'day' | 'week'; measures: Measure[] }`,
  `ctx = { resets, timeZone, titles }`. Passes go from `index.lowerBound(from)` to
  `lowerBound(to)`, reading `times` and `costs` by position (parent AC7), as `aggregateIndexed`
  does, including its run cache of the week bucket.
- **Measures:** `input`, `output`, `cacheRead`, `cacheWrite` (5m + 1h), `cost`, `calls`;
  `conversations`, distinct session ids with a matching call in the row (a call without one
  counts in no conversation; a session in two buckets counts in each); `activeMs`, gaps up to
  `IDLE_GAP_MS` between consecutive matching calls of one dimension value, counted in the
  later call's bucket, as `buildBreakdown` counts a project's. A row holds only those asked.
- **Dimensions**, one value per call: `model`, `project`, `branch`, `conversation`,
  `entrypoint`, `version`. The chart uses `model`; B84 the project, branch, entrypoint and
  version rows and the filter options; B85 `conversation`, `conversations` and `activeMs`.
  A dimension with several values per call (tool) and `prompts` come with their steps.
- **Row:** `bucket` (absent without a grain), `key` (absent without a dimension; `''` for a
  call without the value), the measures, and the names its dimension shows: project `name`
  and `path`; branch `name` plus its project's `projectName` and `projectPath`; conversation
  `name` (its title, absent when it has none) plus its project's. Model, entrypoint and
  version keys are their own values. Sorted by bucket, then key. `aggregate()` and its
  `UsageRow` stay as the tests' reference; `aggregateIndexed` goes.
- **Keys:** `textKey(text)`, a 53-bit string hash in base 36, pure (core runs in the browser);
  project `textKey(path)`, branch `textKey(path + '\0' + branch)`, conversation the session id.
  Computed once per path and branch per build, not per call. A collision merges two rows:
  negligible at hundreds of projects.
- **Filter:** `{ branches?, models?, projects? }` of keys; absent or empty = all. One predicate
  per build over `sessionProjects(index)`.
- **Named queries** (`src/core/usageQueries.ts`): each card's query by name, with optional
  `when(range)` and `unfiltered` (B84's filter options must not shrink as values are picked).
  B90 holds `chartByDay` (model × day, ranges of `DAILY_RANGE_MAX_DAYS` or fewer) and
  `chartByWeek` (model × week). `buildRanged(input, range, filter?)` returns `usage`, one answer
  per named query that applies; the other sections ignore the filter.
- **Endpoint:** `ranged()` in `src/server/api.ts` reads the params with `getAll`, validates
  (AC4), passes the filter. A filter change rebuilds the whole range, as a range change does
  (371 ms kept on the maintainer's data). The client sends no filter yet: B84 wires the hash.
- **Decision** (`docs/decisions.md`, B90b): the server answers a fixed list of named queries,
  not queries the client composes: no query language to validate, one fetch per range, the
  server bounds the cost. Every fetch answers every named query; when they grow to a visible
  share of the range build, the endpoint takes the names a view reads.
- **Docs:** `AGENTS.md` (199 of 200 lines: extend lines, add none) gets `usageQuery.ts` and
  `usageQueries.ts` on the `core/` Layout line, "a usage card reads a named query, never its
  own pass over records" in the `RecordIndex` convention, and the filter params on the
  `/api/range` invariant; `CONTRIBUTING.md`'s `npm run bench` row gets the filtered range. No
  CHANGELOG line: nothing a user sees changes.

## Checklist

- [x] **B90a** The query: `src/core/usageQuery.ts` (`runQuery`, `textKey`, types) and its
  tests (AC1–AC3, `ranged` part of AC2 later). `aggregateIndexed`'s three cases in
  `aggregate.test.ts` move here against `aggregate()`. Verify: `npm test -- usageQuery`, lint,
  build. Visible after: nothing: no view reads it yet. Needs you: nothing.
- [x] **B90b** The chart from named queries. First the AC5 baseline (copy the data dir to the
  scratchpad, `before.json`). `src/core/usageQueries.ts`; `ranged.ts` returns `usage` from it;
  `UsageChart.tsx` and `usageData.ts` read `chartByDay`/`chartByWeek` (`key` for `model`,
  `calls` for `messages`); `anonymize.ts` masks `usage` (key between `sessions` and
  `weekHistory`); delete `aggregateIndexed`; `ranged.test.ts` builds `former.daily` with
  `aggregate(index.between(...))`; update `ranged`, `summary`, `routes`, `usageData`,
  `anonymize` tests (AC5, AC6); the decision; the `AGENTS.md` Layout and convention. Verify:
  AC5 (then delete the copy), lint, test, build; the Tokens chart in the dev server at day and
  week, the same bars as at the parent commit. Visible after: nothing: the same chart from the
  query. Needs you: nothing.
- [x] **B90c** Filters: `buildRanged`'s `filter` through `runQuery` (`unfiltered` honoured);
  `api.ts` params (AC4); `ranged` and `routes` tests; the `AGENTS.md` invariant. Verify: lint,
  test, build. Visible after: nothing: no view sends a filter yet. Needs you: nothing.
- [x] **B90d** Bench: `src/collector/bench/cli.ts` adds `range 28d filtered` (AC7) to `builds`,
  the printed table and `--out` (`rangedFiltered`); `CONTRIBUTING.md` bench row. Verify:
  `npm run bench` twice, AC7 bounds; lint, test. Visible after: nothing: a bench row. Needs
  you: nothing. Finishing the step (on "finish"): delete B90 from `docs/backlog.md` and
  `docs/roadmap.md`, tick B90 in the parent, delete this plan.
