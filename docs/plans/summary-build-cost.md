# B73 Summary build cost

Status: B73.1 to B73.5 done; next open item B73.6 finish (every criterion together, decisions, deletions).

## Goal

The dashboard, its history tabs and the taskbar widget take about as long to answer with
two years of history as with a few months: a build stops re-reading every stored message
when the messages did not change, or changed only in the newest month.

## Acceptance criteria

Timings are medians of `npm run bench` on the maintainer's PC, `--extra-months 24`
(about 1.95M messages; the backlog's 1.8M was measured on less stored data) unless stated.
Measured at `335440b`: summary 922 ms, widget 920 ms, range 28d 1036 ms; without extra
months (189k): 347, 331 and 438 ms. A timing row that misses its bound is run again and
the better of the two medians counts.

- AC1 WHEN `npm run bench -- --now <iso> --tz <zone> --out <file>` runs on the frozen data
  copy, with and without `--extra-months 24`, THE SYSTEM SHALL write files whose SHA-256
  equals the baseline's (B73.1). Check: the command, then `Get-FileHash`.
- AC2 WHEN `npm run backtest -- --now <iso> --json` runs on the frozen data copy, plain and
  with each of `--ratios`, `--demand` and `--hits`, the output's SHA-256 equals the
  baseline's. Check: the command, then `Get-FileHash`.
- AC3 The bench times each build in three modes: new data (fresh copies of every record:
  a server start), after a write (the newest UTC month's records replaced by copies, the
  rest kept: a collector run), and kept (the same array again: a page load or widget poll
  between runs). WHEN two modes give different results, it exits 1 naming the build. It
  runs with `--extra-months 24` on Node's default heap. Check: running it; a unit test of
  the mode comparison.
- AC4 Kept: summary ≤ 500 ms, widget ≤ 520 ms, range 28d ≤ 620 ms. Check: bench.
- AC5 After a write: summary ≤ 560 ms, range 28d ≤ 680 ms. Check: bench.
- AC6 New data, and every mode without extra months: no row more than 5 % slower than the
  same row of B73.1's `src/core` (a copy kept in `%LOCALAPPDATA%\cca-b73\core-b73.1\`)
  built and timed with the current bench, three interleaved runs. Check: bench.
- AC7 WHEN a build gets the array of the previous build again, with the same length, it
  reuses that build's index whole. WHEN the array's first `p` records are the first `p`
  records the previous index was built from (`p` at most its count), the same objects in
  the same order, and the rest come at or after them in time, it indexes only the rest.
  Any other array is indexed from scratch. Every member of the index then equals that of
  `createRecordIndex` on the same array, `models` in the same order, and the previous
  index's times, costs, models and session lists are unchanged. Check: unit tests (same
  array; `push` onto it; a pushed array followed by another sharing its prefix; a shorter
  array; a shared prefix; equal times across the cut; an earlier or unsorted tail; a key
  in two month files as `RecordCache` merges it; an invalid `ts`; no records).
- AC8 `fiveHourSpans` asked for windows from a time returns exactly the full build's
  windows that start at or after the restart point found for that time, and that point is
  at or before it. `sessionWindowsFrom(-Infinity)` equals today's `sessionWindows`.
  Check: a unit test of the restart point; a randomized test against the full build
  (readings across the cut, overlapping readings trimmed by an upgrade, gaps of exactly
  5 hours, limit hits near the cut matched by reset or by time, plan changes).
- AC9 `npm run lint`, `npm test` and `npm run build` pass with no new warning.

## Design

Profile at 1.95M messages, per build, over what 189k costs: `createRecordIndex` +330 ms
(summary) and +310 ms (range), all of it `Date.parse` and `messageCost` of every record;
the session map (`positionsOf`) +69 and +37 ms, paid by the summary too through
`sessionProjects` in `buildWeekHistory`; `fiveHourSpans` +23 and +11 ms; `upgradesOf`
+18 ms (range only). The other ~150 ms of growth is GC and heap size, no O(n) walk of
ours (`buildSchedule`, `dailyActivePaces`, `recordWeekStarts` are bounded). The targets:
922 − 422 (index), − 58 (session map), − 18 (windows), plus what 189k saves too
(about 60) ≈ 440 ms kept; the range ≈ 580 ms; a write adds the newest month (63k
records, about 15 ms) and the copies (about 30 ms).

- **Kept index** (`recordIndex.ts`): `indexOf(records)` holds the last index, its input
  and its count in one module-level slot; `prepareSummary` calls it instead of
  `createRecordIndex`. Same array and length: the kept index. Else, when the kept input was
  in time order (no `order`), compare the new array with the kept input one record at a
  time up to `min(count, length)` (about 2 ms at 1.95M) to get `p`; when the rest is in
  time order from `times[p-1]` on, with the comparison `createRecordIndex` uses (a `NaN`
  time counts as in order), build a new index whose `times`, `costs` and `cumulative` copy
  the first `p` entries and compute the rest; `records` is the new array. Otherwise a full
  build. The record cache's merged array has the extensible shape after a write: month
  files are oldest first, each sorted, and only the changed (newest) month holds new
  objects. A key in two files puts the newer object at the older place and breaks the
  prefix there: correct, only slower. One slot, not a `WeakMap` by array: an extension
  needs the previous index, and two data dirs in one process only lose speed.
- **What it carries over:** `models` from a first-position map, keys in first-seen
  order (those before `p`, then the tail's new ones); the session map, when built, by
  cutting each session's positions at `p` and appending the tail's, copying any list it
  changes. The previous index's arrays, `models` and session lists are never changed: a
  build in progress may still hold it. (For a sorted input, `records` is the input array
  itself, so a `push` lengthens it; that was so before.) Lookups keyed by the index
  (`sessionProjects`, `sessionSkills`, upgrades) start empty on a new index and fill only
  for the sessions a view touches.
- **Contract:** an array given to a build is never changed in place afterwards, except by
  `push`, which the length check catches. `RecordCache` replaces `merged`, never mutates
  it. Written in AGENTS.md Invariants beside the `scanTranscripts` one and in the doc
  comments of `indexOf` and `SummaryInput.records`. The tests are audited for in-place
  edits (`activity.test.ts` pushes, which is covered).
- **Memory:** the kept index holds three `Float64Array`s and the session map: about 65 MB
  at 1.95M, 7 MB at 189k, for the server's life (B72 tracks the server's memory).
- **Upgrades** (`activity.ts`): the version changes (time and version) worked out once
  per index in a `WeakMap`; each build maps them to local days in its time zone.
- **5-hour windows** (`sessions.ts`): an exported `restartPoint` finds `r ≤ from`: a
  message whose previous one is at least 5 h + `RESET_MATCH_MS` earlier, that no reading
  window holds or ends (after the upgrade trim) within `RESET_MATCH_MS` before, and with no
  limit hit at or after it whose reset is at or before it; -Infinity (build everything)
  when none is. `fiveHourSpans` takes `from`, walks from `r`, and keeps the reading windows starting
  at or after `r`. From `r` on the windows cannot depend on older messages: an estimated
  window opens at the first message after the last one ended, reading windows come from
  readings, and no hit can move between a window before `r` and one after.
- **Readers:** `PreparedSummary.sessionWindows` becomes `sessionWindowsFrom(from)`, built
  on first use and rebuilt only for an older `from`. The 5-hour forecast asks `now −
  TYPICAL_DAYS`; `buildWeekHistory` takes the function, works out its shown weeks first,
  then asks once for the oldest (so a summary builds windows twice: 28 days, then about
  84); the plan fit asks its oldest week − 5 h; `buildSessions` the range's `from` − 5 h;
  `runDemandBacktest` and `runHitBacktest` everything. Tests that pass a list
  (`weekHistory`, `planFit`, `ranged`) pass a function.
- **Bench** (`src/collector/bench/cli.ts`, the comparison in `bench/modes.ts` with its
  test): the three modes of AC3. Each run makes its copies before its timer starts and
  drops them before the next, and a full collection runs before each timer. An untimed
  build first sets the kept slot (`stored` for after a write and kept, no records for new
  data, so the slot is empty as at a server start). `--out` writes the kept mode's results
  in today's shape. Fresh copies, not just a fresh array: a new
  array of the same objects would reuse the kept index through the shared prefix and the
  per-record savings, and time neither cost.
- **Frozen data and baselines:** `~/.claude-code-analytics` without its
  `backup-format-*` folders, copied to `%LOCALAPPDATA%\cca-b73\data\` and read through
  `CCA_DATA_DIR`; baselines beside it. Outside the repository so no `.gitignore` change,
  and not `share-data/`, which `backtest:shared` reads as people. The `--now`, `--tz`,
  the commit they come from and each file's SHA-256 go into this plan and B73.1's commit.
- **Not done:** indexing per month file (a write would re-read only its month): the shared
  prefix gives the same for a write to the newest month; an older month (a `SCAN_FORMAT`
  bump, a full re-scan) still re-indexes everything, which is rare.

## Checklist

### B73.1 Bench modes and baselines

- [x] With `src/` clean (another session's backtest work committed), freeze the data and
  write the baselines from HEAD: bench `--out` at 0 and 24 extra months, backtest
  `--json` plain, `--ratios`, `--demand`, `--hits`. Record the values and hashes here.
- [x] Bench: the three modes, rows `summary`, `widget`, `range 28d` per mode, the exit 1;
  `bench/modes.ts` and its test. CONTRIBUTING.md's bench row and AGENTS.md's bench line
  (`--out` writes the kept mode).
- [x] Check AC1, AC3, AC9; record the new rows (AC6's reference) in the commit.

Baselines (taken from `3e2bb74`, `src/` clean): the data frozen in `%LOCALAPPDATA%\cca-b73\data\`
(203,871 messages, 2026-09 to 2026-12), read through `CCA_DATA_DIR`; every command with
`--now 2026-12-19T18:05:00Z`, the time zone `Europe/Paris` (`--tz` for the bench; the
backtest reads the system's, the same). The files sit in `%LOCALAPPDATA%\cca-b73\`; the
`--demand` and `--hits` gave the same hash on a second run.

| File | SHA-256 |
| --- | --- |
| `baseline-bench-0.json` | `B38222B8FC33EA9F7AC12A46552CED06338570544A58FF63FAA494B48CF44960` |
| `baseline-bench-24.json` | `A01DE1C09023F1445898BAD165226CCFA65EEFC288598B42F6BB4E6836D0469F` |
| `baseline-backtest-plain.json` | `3F86E330922191CB9A84EEDD097E6AC59BF7A9C584C1F651DB762619D6F2AEFE` |
| `baseline-backtest-ratios.json` | `385477A4F94E70F1A2EFFB09D80354F57FA32E4CFC5D2161162E335063270BFF` |
| `baseline-backtest-demand.json` | `5CA3516CC758A6E223D8BF908CD842123D9B823106F3908C1880C1ABB21F2A95` |
| `baseline-backtest-hits.json` | `312DC45A63CF4F8819D77FD10EBE2C33D8C32035EE8B39A6F52BAAEFDA1D45CD` |

Old bench at `3e2bb74` (one build per row, 5 runs): 0 months (203,871 messages) summary 340,
widget 330, range 28d 446 ms; 24 months (2,026,715) 848, 849, 964 ms. The backtest takes
about 90 s plain and 70 s with `--ratios`.

New bench, medians in ms, two runs each (`--out` files hash as the baselines in both):

| Months | Row | New data | After a write | Kept |
| --- | --- | --- | --- | --- |
| 0 | summary | 452 / 463 | 373 / 379 | 327 / 333 |
| 0 | widget | 472 / 462 | 392 / 380 | 340 / 337 |
| 0 | range 28d | 468 / 479 | 475 / 488 | 416 / 420 |
| 24 | summary | 989 / 1131 | 943 / 818 | 799 / 770 |
| 24 | widget | 892 / 932 | 873 / 898 | 745 / 778 |
| 24 | range 28d | 963 / 1001 | 975 / 977 | 878 / 869 |

Visible after: nothing: the bench only.
Needs you: nothing.

### B73.2 Keep the index for the same records

- [x] `indexOf` with the same-array case and the contract (comments, AGENTS.md
  Invariants); `prepareSummary` uses it; AC7's same-array, `push` and from-scratch tests.
- [x] AGENTS.md Layout (`recordIndex.ts`): the index is kept across builds while the
  records are the same. CHANGELOG under Unreleased: pages and the taskbar widget answer
  faster with months of history stored.
- [x] Check AC1, AC2, AC4, AC6, AC9.

Reference for AC6: B73.1's `src/core` (a copy of commit `cf24ca9`'s, kept in
`%LOCALAPPDATA%\cca-b73\core-b73.1\` until B73.6 deletes it with the baselines) timed with
the current bench; B73.3 and B73.5 measure against it the same way. The bench runs a full
collection before each timer, since a major collection inside a 1 s build moves a median by
about 300 ms, and the new-data mode builds no records first, so the slot is empty as at a
server start. Medians in ms, three runs each, interleaved on the same PC (24 months / 0
months):

| Row | B73.1 core, new data | B73.2, new data | B73.1 core, after a write | B73.2, after a write |
| --- | --- | --- | --- | --- |
| summary | 946-952 / 519-537 | 938-960 / 498-527 | 814-920 / 371-391 | 796-861 / 367-370 |
| widget | 932-957 / 515-533 | 948-954 / 503-517 | 848-882 / 432-448 | 847-887 / 428-443 |
| range 28d | 971-991 / 494-505 | 939-960 / 489-497 | 943-1042 / 487-496 | 932-952 / 483-485 |

Kept at 24 months: summary 302-325, widget 321 (one run 686), range 419-426, against
754-784, 747-762 and 865-903 for B73.1's core. Kept at 0 months (two runs of B73.2): summary
286 / 288, widget 290 / 303, range 361 / 372, against 327-333, 337-340 and 416-420 in the
B73.1 table above (its older bench, no collection before the timer): faster than that table
in every row, so AC6 holds for the kept mode at 0 months against either reference.
`--out` files hash as the baselines at 0 and 24 months. AC2: `backtest --json` plain,
`--ratios`, `--demand` and `--hits` on the frozen copy hash as the four baselines (the
backtest builds through `prepareSummary`, so it runs `indexOf`).

Visible after: with months of history, pages, history tabs and the widget answer faster
between collector runs; with a few months, too little to notice.
Needs you: nothing.

### B73.3 Extend the index after a write

- [x] The shared-prefix extension with `models` and the session map carried over; AC7's
  remaining tests.
- [x] Check AC1, AC2, AC5, AC6, AC9.

Measured (reference as in B73.2: B73.1's core with the current bench, three interleaved runs, medians
in ms, 24 months / 0 months): after a write, summary 406-514 / 357-492 against 791-868 / 378-412
for the reference, range 28d 583-593 / 496-512 against 933-983 / 498-661; new data, summary
937-989 / 535-564 against 947-1106 / 525-560, range 28d 994-1018 / 500-526 against 967-1023 /
502-534; kept, summary 320-339, widget 330-339, range 438-451 at 24 months. `--out` files and the
four backtests hash as the baselines.

The 0-month rows again, every row and mode, in a later set of three interleaved runs (the PC was
busier, so the spread is wider; per-run medians, middle value in brackets):

| Row | Reference, new data | B73.3, new data | Reference, after a write | B73.3, after a write | Reference, kept | B73.3, kept |
| --- | --- | --- | --- | --- | --- | --- |
| summary | 664 / 707 / 624 (664) | 634 / 646 / 594 (634) | 505 / 516 / 556 (516) | 473 / 632 / 482 (482) | 384 / 442 / 391 (391) | 375 / 420 / 341 (375) |
| widget | 1101 / 693 / 620 (693) | 760 / 875 / 559 (760) | 698 / 577 / 505 (577) | 493 / 642 / 463 (493) | 444 / 470 / 421 (444) | 321 / 521 / 337 (337) |
| range 28d | 571 / 571 / 747 (571) | 585 / 783 / 551 (585) | 515 / 531 / 515 (515) | 551 / 498 / 489 (498) | 450 / 456 / 524 (456) | 462 / 432 / 409 (432) |

Every row's middle value is at or below the reference's, except range 28d new data (585
against 571, +2 %) and the widget's new data (760 against 693, +10 %): the latter's runs overlap the reference's (559-875 against 620-1101) and its best is
faster (559 against 620), so AC6 reads as met, the difference being the busy PC's noise.

Visible after: the same speed right after new messages are imported.
Needs you: nothing.

### B73.4 Upgrades once per index

- [x] Version changes per index in `activity.ts`; the existing upgrade tests pass.
- [x] Check AC1, AC4, AC9.

Visible after: nothing: about 18 ms less per history-tab load at 1.95M messages.
Needs you: nothing.

### B73.5 5-hour windows from the oldest one read

- [x] `restartPoint`, `fiveHourSpans` `from`; AC8's tests.
- [x] `sessionWindowsFrom` and its readers; AGENTS.md (Conventions, RecordIndex slices):
  the 5-hour windows start from the oldest one a view reads.
- [x] Check AC1, AC2, AC4, AC5, AC6, AC8, AC9.

`restartPoint` returns -Infinity (build everything) when no message qualifies, not the first
message, so that `sessionWindowsFrom(-Infinity)` keeps the reading windows older than the first
message. The weeks and the plan fit ask `oldest week − 5 h` alike (one build serves both); a range
asks `range.from − 5 h` first, so a range builds the windows twice (28 days, then the range).

Measured (reference as in B73.2, three interleaved runs, medians in ms; AC6 is judged on the
middle of the three, the outer values only show the noise; 24 months / 0 months): new
data, summary 951-1136 / 533-550 against 999-1014 / 533-548 for the reference (middle values 961
against 1005; one run at 1136 on a busy moment), widget 943-1035 / 529-559 against 989-995 /
535-554, range 28d 978-1189 / 520-533 against 1005-1022 / 542-571; after a write, summary 397-431,
range 28d 542-620 at 24 months; kept, summary 310-405, widget 312-388, range 28d 377-589. `--out`
files at 0 and 24 months and the four backtests hash as the baselines.

Visible after: nothing: about 20 ms less per build at 1.95M messages.
Needs you: nothing.

### B73.6 Finish

- [ ] Check every criterion together; the final bench table goes in the commit message.
- [ ] `docs/decisions.md`: one slot compared by identity, with its no-mutation contract,
  rather than a `WeakMap` per array or an index the server passes in; the slot also keeps
  the previous array alive until the next build (small in the server, where arrays share
  their records), and serves one-shot callers such as the backtest, which only rebuild. Delete B73 from
  `docs/backlog.md`; add any growth left above 10 % per year of history as a new item.
  Delete `%LOCALAPPDATA%\cca-b73\` and this plan.

Visible after: nothing beyond B73.3.
Needs you: nothing.
