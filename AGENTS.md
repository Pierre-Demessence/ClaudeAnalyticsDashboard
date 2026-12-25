# AGENTS.md

Agent operating notes for **Claude Analytics Dashboard**: a local dashboard (Vite +
React + TypeScript strict) estimating Claude Code plan usage from local
transcripts and the plan-limit endpoint.

Before opening a pull request, read `CONTRIBUTING.md`: the docs a change must update and
what the description holds. A few notes depend on a setup a contributor may not have (the
Docker dashboard behind Traefik, the Claude Design canvas); each says so, skip it if it isn't yours.

## Commands

Script options are in `CONTRIBUTING.md` ("Setup"). Run lint, test and build before
considering work done.

- Dashboard: `npm run dashboard` (build + preview) or `npm run dev`; `npm run build`
  type-checks both tsconfigs, then runs `vite build`
- Docker (`docs/technical/docker.md`): `npm run docker:up`, the always-on dashboard
  (needs Traefik); `npm run image:check`, the users' setup on temp dirs
- Taskbar widget (`docs/technical/widget.md`): `npm run widget:dev` / `widget:install` /
  `widget:test`; needs Rust, from `mise.toml`
- Collector: `npm run collect` (`-- --force` ignores the endpoint throttle)
- Backtest and bench: `npm run backtest` and `npm run bench`, read-only on the data dir
- Hook: `npm run hook:install` prints it; `-- --apply` edits `~/.claude/settings.json`
  (the Docker dashboard's hook; the npm package's is `claude-analytics-dashboard setup`)
- npm package: `npm run build:lib` emits `core`, `collector` and `server` to `lib/`
  (git-ignored); `npm run pack:check` installs the packed package and runs it. Its CLI
  (`src/server/cli.ts`, bin `claude-analytics-dashboard`: `start`, `stop`, `setup`,
  `install-hook`) runs from the clone after both builds as `node lib/server/cli.js
  start` (port 4747, or `CCA_PORT`)
- Release: the Release workflow, run by hand with a version (`docs/technical/release.md`)
- Lint and test: `npm run lint` (`lint:fix`), `npm test` (`test:watch`, `test:coverage`)

## Layout

- `src/core/` — pure logic, no Node or DOM APIs, one file per concern. `buildSummary`
  builds the dashboard's view and `range.ts`/`ranged.ts` a history range's, both through
  `prepareSummary`; `recordIndex.ts` sorts and prices the records once, keeps that index
  while the records are the same or only extended, and the what-if's savings per record object; `usageQuery.ts` sums a range's calls (measures × a dimension × a grain, under a filter), `usageQueries.ts` names each card's query and the views reading it, `daysCube.ts` sums every stored day, `conversations.ts` every stored conversation, `conversation.ts` one conversation call by call, `insights.ts` what Insights works out beyond the queries, `cacheWrites.ts` why each call wrote to the cache, `modelUse.ts` what each model was used for, `year.ts` the year in review, `achievements.ts` the achievement tracks, `streaks.ts` days in a row.
- `src/collector/` — Node: transcript scan, endpoint client, data-dir store, lock, hook
  installer, `recordCache.ts` (parsed months kept between requests); entry `cli.ts`.
- `src/server/` — `api.ts`, the Vite plugin serving `/api/*` in dev and preview and
  running the throttled collector every minute; `serve.ts`, the production server;
  `control.ts`, the CLI's helpers; `update.ts`, the npm update check; `cli.ts`, the entry.
- `src/dashboard/` — React app (`main.tsx` entry).
- `widget/` — the taskbar widget, one native Rust process; `core/widget.ts` builds the
  API's answer (`docs/technical/widget.md`).
- `docs/` — `backlog.md`, `decisions.md`, `roadmap.md`, `plans/` (see "Docs"); `design/`:
  `references/other-dashboards.md` (what other dashboards show); `technical/`:
  `usage-endpoint.md` (every field of the endpoint's answer), `stored-data.md`, `docker.md`,
  `widget.md`, `release.md`, `updates.md`. `screenshots/`: the README's images, each view it shows (named
  as in `TABS`) as `<tab>-light.png` and `<tab>-dark.png`, Hide names on, 1280 px wide at 2×
  scale, cut below the last whole card; `share-<theme>.png` is a shared image as Download saves it.
- `Dockerfile` — the one image. `docker-compose.yml` — the always-on dashboard behind
  Traefik; `docker/compose.yaml` — the users' file (`docs/technical/docker.md`).
- `scripts/` — `pack-check.ts`, `image-check.ts`, `release-*.ts`, `share-*` (friends' data, kept in the git-ignored `share-data/`); `.github/workflows/`.

## Conventions

- Two tsconfigs: `tsconfig.json` (DOM: `core` + `dashboard`) and `tsconfig.node.json`
  (Node: `core`, `collector`, `server`, configs), so browser code cannot import Node
  modules. Shared types live in `core/types.ts`.
- `core`, `collector` and `server` use relative imports with `.ts` extensions (Node runs
  the collector unbuilt and does not resolve `@/`); the dashboard imports with `@/…`.
- Co-locate tests as `<name>.test.ts(x)`. Node-side tests start with
  `// @vitest-environment node`. Vitest globals are off, so Testing Library needs an
  explicit `afterEach(cleanup)`.
- ESLint (`@antfu/eslint-config`): 2-space indent, single quotes, semicolons; object and
  interface keys sorted with `id` and `name` first; imports as one flat list. A comment
  line starts a new sorting partition, so check doc comments on keys after `lint:fix`.
  Tests must not depend on object key order.
- `import-x/no-unresolved` checks every import, including the `@/` alias. Console output and top-level `await` are only allowed in `cli.ts` files.
- Usage offers (`core/offers.ts`): a `k` is at the normal rate, so past usage takes limit dollars (`limitCostBetween`) and a forecast weighs the hours (`limitMs`), never both.
- A step of the summary bounded to a time span reads `RecordIndex` slices (`between`),
  never every record; the costly per-record parts are computed for
  the windows shown only, the 5-hour windows from the oldest a view reads (`sessionWindowsFrom`).
  Check a refactor with `npm run bench -- --out` (the kept mode's), two files compared byte for byte. A usage card reads a named query (`usageQueries.ts`, `ranged.usage`; `summary.usage` for Summary and Browse), never its own pass over records. Beside the named queries, `ranged.insights` (`core/insights.ts`) holds what Insights works out from single calls, whole conversations and events, and `ranged.tools` (`core/toolUse.ts`) what Tools counts per tool, command kind and prompt.
- Tabs are `#/<id>` hash links (`dashboard/tabs.ts`); a new tab is one entry in `TABS` (its `group`: `limits` or
  `usage`) plus its branch in `App.tsx`; Summary and Browse are phone pages outside `TABS` (`ViewId`, `viewFromHash`). The
  history tabs (`HISTORY_TABS`) keep a range per group (Weeks its own, the rest shared), in the hash's query (`?range=<preset>[&back=<n>]`
  or `?from=YYYY-MM-DD&to=YYYY-MM-DD`; none = the group's preset, `DEFAULT_PRESETS`); they read `HistoryView` (`dashboard/history.ts`),
  wrap their content in `RangeFrame` (it renders once the range's data is there), and page long lists with `Pager`/`usePage`.
  `FILTER_TABS` also keep filters (keys, never names) and unit in that query: build links to them with `tabHref(id, picked, filters)`; Models has no Model filter or unit and leaves both as picked. A tab's pages (`PAGE_TABS`) add a key to the path, before that query: `#/projects/<project key>` follows the range and filters; `#/conversations/<session id>` takes the unit alone and asks for no range.
- Two shells, by width (`usePhone`, 768 px): the side menu (landing Overview), or `PhoneShell` (landing
  Summary) with its bar of Summary, Conversations and Browse, and `Sheet` bottom sheets. A table wider than a phone goes in `TableScroll`.
- Theme: `data-theme` on `<html>`. Dark variables exist twice in `styles.css`
  (OS media query and `[data-theme='dark']`): change both. The storage key
  `cca-theme` is also read by the inline script in `index.html`.
- Look: colors, type and sizes are the CSS variables of `dashboard/styles.css`; the font,
  Figtree, is bundled, never from a CDN. Base rules and tokens stay there; a component's
  own rules go in a CSS file beside it. `--accent` is the ink (buttons, the open tab, a
  pressed toggle); data is drawn in `--series-*`, never `--accent`. Menus, dialogs,
  drawers, toasts and switches use Base UI (`@base-ui/react`), styled with our own CSS.
- Cards side by side go in `CardGrid`/`Cell` (`dashboard/CardGrid.tsx`, 12 columns,
  spans 4/5/6/7/8/12), never a bespoke grid; pair cards of similar height, since a row is
  as tall as its tallest cell. Lists share `SortHead.tsx`, `listSort.ts`, `list.css` and `csv.ts`.
- Icons: Lucide (`lucide-react`), `aria-hidden` next to their text; never text symbols
  (✓ ! ▲ ⓘ) or emoji.
- Charts: each model family has a fixed color slot (`dashboard/models.ts`), drawn solid.
  Stripes mean only over the limit (`--hatch-limit`; grey on Activity's blocked days) or an estimate (`--hatch-estimate`),
  never a gradient of their own.
- Tooltips: never the `title` attribute (slow, absent on touch). `useTip()`
  (`dashboard/useTip.ts`) works on hover, focus and tap, for chart readouts and the full
  text of shortened names (`whenClipped`). Explain a metric only when its meaning isn't
  obvious, with helper text or an `InfoTip`: one or two short sentences (about 20
  words) on what the number means, never how it is computed, one line per subject.
  Labels, headers and subtitles get none. A readout is a bold title (the date or name)
  and the values the mark does not show, never a value already on screen.
- Hide names (the user menu's switch) masks project names, paths, branches and conversation titles in one
  place: `anonymizeSummary` (`dashboard/anonymize.ts`, applied in `App.tsx`), `anonymizeRanged` (`useHistoryView`),
  `anonymizeConversation` (`useConversation`) and `anonymizeSearch` (`useSearch`). A new field showing one is added
  there, and views read it from those four only. Of `summary.usage`, only `recent` and `lever` are masked: its queries name no project, branch or conversation. The share images (`sharedImages.ts`) have their own switch (`ShareDialog.tsx`), which masks the dialog's own answer.
- Claude Design (maintainer only): one canvas, "Claude Code Analytics redesign"
  (<https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV>); a new design is a page in it,
  never a new artifact. Contributors show UI changes with screenshots in the PR.
- One version for the whole project: `package.json` (and `package-lock.json`) and
  `widget/Cargo.toml` (and `Cargo.lock`) match the latest release tag `vX.Y.Z`; the
  Release workflow bumps them together, never a hand edit.

## Docs

- `README.md`: what users see and do, short enough to skim; contributor setup and
  scripts live in `CONTRIBUTING.md`. Its "Privacy" table lists everything the
  collector reads; a change reading a new file or field updates it.
- `CHANGELOG.md`: every change a user can notice (a feature, a fix, a different
  number or behavior), under Unreleased, in the commit that makes it. One line saying
  what the user sees, never how it works, plus any action the user must take. Not
  refactors, tests, CI, dev dependencies or docs. Its sections become the GitHub
  Release notes; the release commit moves Unreleased under the new version.
- `docs/backlog.md`: everything not done (bugs, debt, ideas), one line each, with a
  `B<n>` ID (the rules are at its top). Something found out of scope goes there at once
  instead of being fixed silently; an item is deleted in the commit that completes it.
- `docs/decisions.md`: only decisions where a reader of the code would ask "why this
  way and not X?" and the answer is not in the code, a comment or this file: the
  decision, why, and the alternatives someone would re-propose.
- `docs/roadmap.md`: the order of the scheduled work; an item is deleted when done.
- `docs/plans/<feature>.md`: the plan of a large change (goal, acceptance criteria,
  design, checklist). Anything deferred goes to the backlog when it is deferred;
  the plan is deleted in the feature's final commit.
- `docs/technical/<topic>.md`: how a part is built or run. Updated in the commit that
  changes what it describes (for `usage-endpoint.md`, a field read or a changed answer).
- Docs other than `CHANGELOG.md` describe the current state in the present tense: no
  "previously" or "now", no dates, version stamps, changelog lines or frontmatter. Done
  items are deleted, not ticked or struck through (only an in-progress plan ticks its
  checklist). Items are referred to by ID (`B12`), name or tag, never by position.

## Invariants

- **The OAuth token** (`~/.claude/.credentials.json`) is read in memory only, sent only
  to `api.anthropic.com`, never logged, stored or refreshed, and read only while
  `endpointEnabled` is on, which defaults to off: keep it opt-in.
- The usage endpoint needs a `claude-code/<version>` User-Agent; keep the
  throttle (default 15 min) and never add a retry loop: it shares a tight rate
  limit with Claude Code's own `/usage`.
- The Claude Code hook (`collector/hook.ts`, two variants that `withCollectorHook` swaps)
  never runs a working copy: checking out a contributor's branch would run their code
  as the user, with the OAuth token in reach. The repository's (`npm run hook:install`)
  POSTs to the container's `/api/hook`; never give it a `node …/cli.ts` command or a
  fallback when the container is down, and run `docker:up` only on reviewed code. The
  npm package's (`setup`) POSTs to `localhost:4747/api/hook`, else runs the globally
  installed, released `claude-analytics-dashboard start --background`. A failed run is
  recorded as `lastError` in the status.
- A release is a run of the Release workflow, never started without the user asking
  (`docs/technical/release.md`). The npm package keeps an empty `dependencies`: the
  dashboard and its libraries are bundled into `dist/`.
- The data dir (`~/.claude-code-analytics/`, or `CCA_DATA_DIR`) holds the user's
  history: never wipe it, and keep `deleted-readings.jsonl` and `backup-format-<n>/`.
  Tests and manual runs use a temp `CCA_DATA_DIR`. It stores counts, sizes and
  metadata, never message content (but a title cut from the first prompt), tool inputs
  or results, error texts, commands or diffs, a subagent's description, or the email
  and ids of `~/.claude.json` (`subscriptionCreatedAt` is its one field read).
  `docs/technical/stored-data.md` lists each file; a change storing a new field updates it.
- Bump `SCAN_FORMAT` (`collector/store.ts`) only when records gain fields that old
  messages need: the next run re-reads every transcript once. Make the bump the last
  edit, after the tests pass, since `npm run dev` and `npm run collect` run it on the
  real data; the Docker setup's hook picks it up after `docker:up`.
- The API is loopback-only: POST endpoints require `application/json` and a
  same-origin `Origin`, and `serve.ts` answers 403 to any `Host` that is not loopback
  (`localhost`, `*.localhost`, `127.0.0.1`, `[::1]`) before any route. Never bind
  beyond `127.0.0.1` outside Docker, and never loosen that check. In Docker
  (`docs/technical/docker.md`), never publish a port in the Traefik setup or put it on
  a network shared beyond Traefik; the users' file never publishes beyond `127.0.0.1`
  and keeps its hardening (`read_only`, `cap_drop: ALL`, `no-new-privileges`,
  `~/.claude` read-only), which `image:check` asserts.
- Never edit a record or a build's records array in place (`scanTranscripts` copies, arrays
  only `push`): the record cache holds them; `recordIndex.ts` keeps its index and caches by them.
- The update check (`server/update.ts`): one anonymous GET to `registry.npmjs.org` at start, daily and
  on request, never twice in 10 s (global npm, Docker image only). Update now (`POST /api/update`) runs
  `npm install -g` of the version the check found, never one from the request; one at a time.
- `GET /api/range`, `/api/conversation`, `/api/search` and `/api/achievements` read the stored data only: they never run the collector or call the endpoint, so any
  number of tabs can ask without touching the rate limit; `/search` and `/achievements` take no parameter but `tz` (so what is typed in the search is never sent); on `/range`, `view` picks whose queries `usage` answers, and `project`, `model`, `branch` (keys, repeatable) filter `usage` and the `insights`, `models` and `tools` sections alone, as `page` (a project key, with `view=project`) narrows `usage` to one project.
- `core`, `collector` and `server` have no runtime import outside Node (`api.ts`
  imports Vite's types only): the image holds no `node_modules`.
- Keep the `@/*` alias in sync across `tsconfig.json`, `vite.config.ts` and
  `vitest.config.ts`.
- The app name comes from `brand.json`; never hard-code it in `index.html`.
- The taskbar widget never reads the OAuth token, calls nothing but `GET /api/widget`
  (stored data only, never the endpoint) and reads nothing of the data dir but the port
  in `server.json`. The dashboards' addresses live in `widget/src/fetch.rs` alone.
  Snapshot images change only after a review by eye (`docs/technical/widget.md`).
