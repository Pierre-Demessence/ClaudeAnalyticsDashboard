# B54 Faster Refresh in Docker

Status: B54.1 done and committed (a run adds about 1.2 s in the container, from 4.7 s). Next: B54.2.

## Goal

A collector run inside the dashboard server (Refresh, the hook, the one-minute timer,
opening the dashboard) takes well under a second in the Docker container when a few
transcripts changed, instead of about 4.7 s.

Measured in the container (6,527 transcripts, 152 project folders, 906 session
folders, 138,000 messages): `GET /api/summary` takes 5.0 s with a collector run and
0.27 s without. Of the difference: listing every transcript 1.6 s (listing only
`projects/` and each project folder: 80 ms), stating every transcript 2.3 s,
`loadRecords` 0.7 s. Only 6 transcripts changed in the last hour, 472 in the last
24 hours. A larger libuv thread pool (`UV_THREADPOOL_SIZE` 16 to 128) only halves
the listing and stats: the bind mount serializes them.

On the host's real transcripts, 8 of 6,527 had a pause longer than 24 hours between two
messages (28 h to 35 days; 3 of them over 3 days). A partial listing and stat that
skips transcripts idle longer than a window took, in the container: 1 day 0.34 s,
2 days 0.35 s, 3 days 0.40 s, 7 days 0.87 s, 14 days 1.48 s. The window is 3 days: it
covers a weekend away for 60 ms more than one day; past that the cost grows with
every conversation of the week.

## Acceptance criteria

- AC1 WHEN a run is not a full scan, THE SYSTEM SHALL list `projects/` and every
  project folder, list a session folder only when its `<session>.jsonl` is recent, and
  stat only the transcripts that are recent. Recent: no scan-state entry, or a stored
  `mtimeMs` within the last 3 days. Check: unit test (fs spy or a counted fixture).
- AC2 WHEN every transcript that changed since the last run is recent, THE SYSTEM SHALL
  leave the records, sessions, events and scan state exactly as a full scan would.
  Check: unit test running both on the same fixture (a message copied in two files, a
  new session folder with a subagent, a growing main transcript).
- AC3 WHEN a transcript that is not recent changes, THE SYSTEM SHALL import it at the
  next full scan. Check: unit test (mtime set back with `utimes`).
- AC4 WHEN the server runs the collector and it has not run a full scan in this process
  for an hour (or ever), THE SYSTEM SHALL run a full scan; the CLI collector
  (`npm run collect`) always runs one. A run skipped by the lock does not count. Check:
  unit test on the schedule.
- AC5 WHEN a recent transcript in the scan state is gone from the disk, THE SYSTEM SHALL
  skip it without failing the run. Check: unit test.
- AC6 WHEN the server runs the collector, THE SYSTEM SHALL start from the records its
  record cache holds (loaded after the lock is taken), never parse every month file
  again, and leave the cached records unchanged whether the save succeeds or fails.
  Check: unit tests (deep-frozen input records through `scanTranscripts`; a save that
  throws leaves the cache equal to the files).
- AC7 WHEN `GET /api/summary` runs the collector in the container with a few changed
  transcripts, THE SYSTEM SHALL answer at most 1 s slower than `?collect=0` (median of
  5, after the first run since start). Check: timed requests after `npm run docker:up`.

## Design

- **Partial listing** (`collector/scan.ts`): `listTranscripts` takes an optional
  predicate on a folder (relative to `projects/`) and skips folders it refuses, keeping
  the listing order of what it returns (the order `mergeRecord` depends on).
  `scanTranscripts` gets `{ full, now }`: when not full, it descends into
  `projects/<project>/<session>/` only when `<project>/<session>.jsonl` is recent or
  absent from the state, and stats only recent files. A session folder gains files only
  while its main transcript is written, so this misses nothing but transcripts idle for
  over 3 days. Stats tolerate `ENOENT` (AC5). `RECENT_MS = 3 days` lives in `scan.ts`.
- **Schedule** (`server/api.ts`): one "last full scan" time per data dir in the server
  process. `collect` gets `fullScan?: boolean` (default true); the server passes true
  when the last full scan is over an hour old or absent, and records the time when the
  run was not skipped. A format re-read always scans in full.
- **Records from the cache** (`collector/collect.ts`, `scan.ts`, `api.ts`):
  `CollectOptions.loadRecords?: () => Promise<Map<string, UsageRecord>>`, called after
  the lock is taken, default `store.loadRecords()`. The server passes a Map built from
  `recordCacheOf(store).load(true)` (the load begins after the call, so it sees another
  process's writes). `scanTranscripts` never mutates a record it was given: before
  changing a record's `context` (or anything nested) it replaces the record in the Map
  with a copy whose `context` is copied too. `mergeRecord` already replaces rather than
  mutates, but shares `context`. After the save, the cache re-reads only the changed
  month files, as today.
- No stored format change, no `SCAN_FORMAT` bump, no new dependency, no new file read.

## Checklist

### B54.1 Scan only recent transcripts between full scans

- [x] Partial listing, `scanTranscripts` options and the schedule as designed, with tests
  for AC1–AC5; existing scan and collect tests pass unchanged (they run full scans).
- [x] `npm run docker:up` after the review, then AC7's timing; numbers in the commit
  message. `CHANGELOG.md` Unreleased: Refresh is faster with many conversations.
- [x] `docs/decisions.md`: why recent-only scans with an hourly full scan (directory
  modification times do not change when a file grows; a larger thread pool only halves
  the time; the hook's payload would need every user to reinstall the hook).

Visible after: Refresh and opening the dashboard in Docker take about a second instead
of about 5 s. A conversation picked up again after more than 3 days shows its new
messages within the hour.
Needs you: nothing.

### B54.2 Server runs start from the record cache

- [ ] `loadRecords` option, copy-before-change in `scanTranscripts` and the server's use
  of the cache as designed, with tests for AC6.
- [ ] `AGENTS.md` Invariants: `scanTranscripts` never mutates the records it is given
  (the server's record cache holds them).
- [ ] `npm run docker:up` after the review; AC7 holds; numbers in the commit message.
  Delete B54 from `docs/backlog.md` and `docs/roadmap.md`, and this plan.

Visible after: Refresh is another 0.7 s faster in Docker.
Needs you: press Refresh on the Docker dashboard a few times and confirm it feels quick
(at the end).
