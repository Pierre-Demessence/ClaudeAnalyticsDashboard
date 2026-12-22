# Contributing

Thanks for helping. Bug reports, ideas and pull requests are all welcome; this
page says how to make a pull request easy to merge.

## Before you start

- **Small fixes** (a bug, a typo, a wrong number): open the pull request directly.
- **Anything bigger** (a new card, tab, setting or data field): open an issue
  first, or comment on an existing one, so we agree on the approach before you
  spend time on it.
- [`docs/backlog.md`](docs/backlog.md) lists known bugs and ideas, and
  [`docs/decisions.md`](docs/decisions.md) explains choices that may look odd
  (why the endpoint is opt-in, why the token is never refreshed, …). Read the
  relevant entry before proposing to change one of those.

## Setup

Requires Node ≥ 22.18 and npm ≥ 11.15 (Node 22 comes with npm 10, which reads
the lockfile differently: `npm install --global npm@^11.15.0`). The taskbar widget
also needs Windows, Rust (`mise install`) and a running dashboard to poll (the
Docker one behind Traefik, or the npm package's on port 4747); its tests run
without them.

```sh
npm install
npm run dev # dashboard with hot reload
```

**Keep your own history safe.** The collector writes to
`~/.claude-code-analytics/` by default. For manual tests, point it at a scratch
folder with `CCA_DATA_DIR`: `npm run dev` and `npm run collect` run your working
copy's collector on that folder. The Claude Code hook never runs your working
copy; it asks the Docker dashboard, which runs the version it was built from.

| Script | Description |
| --- | --- |
| `npm run dev` | Dashboard with hot reload. |
| `npm run dashboard` | Build and open the dashboard (`vite preview`). |
| `npm run collect` | Run the collector once (`-- --force` skips the endpoint throttle). |
| `npm run backtest` | Replay the forecasts on your data and score them against how each window ended, then the flat weekly pace at the same instants (`-- --weeks 8 --step-hours 6`; `--weeks all` from the first message or reading, `--now <iso>` or `--now end`, the last message or reading, instead of today; `--steps` also scores each day of the week and each hour of the 5-hour window apart). A week is scored on its % a day before the reset, against the forecast projected to that instant (but a week's first hours without a calibration, which show the typical week's % at the reset), so the report has no row for a week's last day. `-- --ratios` scores the weekly % per dollar instead: the pooled fit, the week's own and blends, on the rise to the last reading within the next 6 and 24 hours (step 1 hour). `-- --demand` checks the Plans tab's estimate of a capped week: each Max week cut where Pro's limit would have stopped it, its estimate against the real % a day before the reset, over the Plans tab's last 12 weeks; then the weeks on each plan side by side, the Plans tab's estimate beside the real % a day before the reset. `-- --hits` estimates each plan's 5-hour limit in dollars from the windows that hit it (the median cost up to the hit, floored by the costliest window read below 100 %), each with its model mix, beside the plan's 5-hour calibration, and each plan's dollars against Pro's beside the advertised multiplier. |
| `npm run bench` | Time building the summary, the widget view, a 4-week range and that range as Tokens, Activity, Conversations, Projects and a project page ask it (the views' builds unfiltered and filtered to the range's costliest project and that project's costliest model; the page is that project's, filtered to the model alone), on your data, each on new data (every message read again), after a write (the newest month's messages replaced) and kept (the same messages again); it exits 1 if the modes give different results (`-- --extra-months 12` adds copied older history; `-- --now <iso> --out <file>` saves the kept mode's results as JSON, in UTC or `--tz`, to compare two versions byte for byte). |
| `npm run share:import` | Add a friend's anonymized export to `share-data/<name>/` (`-- <file> <name>`), replacing their earlier one; see "Friends' data" below. |
| `npm run backtest:shared` | Run the backtest on everyone in `share-data/`, side by side, each in their own time zone and over their whole history (from their first message or reading to their last; `--demand` keeps its last 12 weeks, counted back from their last), then pool the scores with each person counting the same (`-- --ratios`, `--demand`, `--weeks`, `--now`, `--step-hours`, `--steps` as for `backtest`; the demand check is not pooled). |
| `npm run hook:install` | Print the hook for the Docker dashboard (`-- --apply` adds it). |
| `npm run docker:up` | Build and (re)start the always-on Docker dashboard. |
| `npm run image:check` | Build the Docker image and run it from `docker/compose.yaml` on temp dirs. |
| `npm run widget:dev` | Run the taskbar widget from the source; redraws when `widget/widget.svg` is saved. |
| `npm run widget:install` | Build the taskbar widget and install it for the user. |
| `npm run widget:test` | Test and lint the widget (`cargo test`, `clippy`). |
| `npm run build` | Type-check, then build. |
| `npm run lint` | Lint with ESLint (`lint:fix` to auto-fix). |
| `npm test` | Run Vitest once (`test:watch`, `test:coverage`). |

**Always-on dashboard from a clone.** `npm run docker:up` builds the image from your
working copy and serves it at <http://analytics.claudecode.localhost>. It needs a
running Traefik joined to an external `claudecodeanalytics` network that no other
container joins. Run it again after updating, and only on code you trust: the
collector can read your login token. `npm run hook:install -- --apply` points
Claude Code's hook at it; without a hook, any running dashboard imports every minute.

**Widget from a clone.** `npm run widget:install` builds it (Rust from `mise install`,
plus the Visual Studio C++ build tools), copies it to
`%LOCALAPPDATA%\Claude Analytics Dashboard Widget` and starts it. Only one widget
runs at a time: quit the installed one before `widget:dev` or a new `widget:install`.

**Friends' data.** The forecasts are tuned on the maintainer's usage. A friend who runs the
dashboard can send theirs, without names, to test them on other habits and plans:

1. Send them the line for their OS. It downloads
   [`scripts/share-export.mts`](scripts/share-export.mts) to the current folder and runs it, with
   Node 22.18 or later (`node --version`; a warning about type stripping is harmless). It reads
   their data dir and writes one `cca-share-<id>.json.gz` beside the script. The address names a
   commit, so everyone runs the reviewed script: when the script changes, put the new commit in
   both lines.

   ```sh
   curl -fsSLO https://raw.githubusercontent.com/Pierre-Demessence/ClaudeAnalyticsDashboard/e0819cb2c432ae371982c904647921e6c52db611/scripts/share-export.mts && node share-export.mts
   ```

   ```powershell
   curl.exe -fsSLO https://raw.githubusercontent.com/Pierre-Demessence/ClaudeAnalyticsDashboard/e0819cb2c432ae371982c904647921e6c52db611/scripts/share-export.mts; node share-export.mts
   ```

2. It keeps each message's time, model, token counts, Claude Code version and client; their
   limit readings, plans and events (rate-limit hits, overloads, compactions); and their time
   zone. Projects and conversations become labels (`p1`, `s1`); paths, branches, titles, tool,
   skill and subagent names are left out. Tell them it shows when they work.
3. A file with no limit readings teaches the forecasts nothing: the script warns about it.
4. Add it to the collection under a name of your choice, then score everyone. The collection,
   `share-data/`, has one folder per person and is git-ignored: the data is the friends', shared
   with you, never committed. A newer file for the same name replaces that person's folder.
   Add your own data the same way, as one more person: `node scripts/share-export.mts` exports
   it. Never run `npm run dev` or `collect` on a person's folder: the collector would add your
   own history to theirs. A pooled row's errors and rates are the mean of each person's, and
   its counts are sums, so its precision is not the one its counts give.

   ```sh
   npm run share:import -- cca-share-<id>.json.gz alice
   npm run backtest:shared
   ```

## Making a change

[`AGENTS.md`](AGENTS.md) holds the project's conventions: layout, imports,
tests, theming, tooltips, charts. It is written for AI agents but applies to
everyone. The rules that matter most in review:

- **Privacy.** Never store message content (beyond the first-prompt title that
  `docs/decisions.md` explains), tool inputs or anything from
  `~/.claude.json` beyond `subscriptionCreatedAt`. The OAuth token stays in
  memory and goes only to `api.anthropic.com`. If your change reads a new file
  or field, update the "Privacy" table in the README in the same pull request.
- **No new network calls** beyond the usage endpoint, the daily npm update check and the
  npm install that Update now starts (`docs/technical/updates.md`), and no retry loop on any: the usage endpoint shares a
  rate limit with Claude Code's own `/usage`.
- **Charts.** Check both light and dark themes, and use `useTip()` instead of
  the `title` attribute.
- **Hide names.** A new field showing a project, path, branch or
  conversation title goes through `anonymizeSummary` (`anonymizeRanged` for the
  history tabs).
- **Tests.** Logic in `src/core/` gets unit tests next to it; a bug fix starts
  with a test that fails without the fix.

### Docs to update

| If your change… | Update |
| --- | --- |
| Changes what users see or do | `README.md`, if it describes it |
| Is noteworthy for users | `CHANGELOG.md`, under Unreleased: one line saying what users see, plus any action they must take |
| Reads a new file or field | The README's "Privacy" table; for the usage endpoint, also `docs/technical/usage-endpoint.md` |
| Completes a backlog item | Delete it from `docs/backlog.md` |
| Finds a bug or idea you won't fix now | Add one line to `docs/backlog.md`, with the next `B<n>` ID |
| Makes a choice someone would question | `docs/decisions.md` |
| Changes how the stored data, Docker setups, widget or release work | The matching doc in `docs/technical/` |
| Changes commands, layout or conventions | `AGENTS.md` (at most 200 lines: details go in `docs/technical/`) |

Docs describe how things are now: no "previously", dates or changelog lines;
git keeps the history. The full rules are in the "Docs" section of `AGENTS.md`.

## Pull requests

1. Run the checks CI runs, and make sure they pass:

   ```sh
   npm run lint
   npm test
   npm run build
   ```

   If you touched `widget/`, also run `npm run widget:test` on Windows; CI runs
   it too. If you touched `src/server/`, `src/collector/hook.ts`, `package.json` or
   the build, also run `npm run pack:check`, which installs the packed package in a
   temp folder and runs it; CI runs it too.
2. Keep one topic per pull request. Commit messages follow
   [Conventional Commits](https://www.conventionalcommits.org/)
   (`fix(dashboard): …`, `feat(collector): …`).
3. Fill in the pull request template: a short summary of what changed and why,
   and a test plan (what you ran, what you checked by hand). For UI changes, add
   screenshots in light and dark, with Hide names on if they show your
   projects.

### Using an AI agent

Welcome, with the same bar as hand-written code: you have read and understood
the diff, and the checks pass. Most agents (Claude Code, Codex, Copilot,
Cursor, …) load `AGENTS.md` on their own; point yours at this file too before
it opens a pull request.

## Security

Found a way the tool could leak data or the token? Don't open a public issue:
see [`SECURITY.md`](SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
