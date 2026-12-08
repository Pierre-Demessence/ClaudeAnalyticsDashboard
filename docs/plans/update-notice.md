# B78 Update notice and in-app update

## Goal

The dashboard shows its version and, when a newer release is on npm, says so in a bar
with the steps to update for how it was installed; a later release lets a global npm
install update itself from the same dialog.

Design: canvas page "Update notice", board "A, revised"
(<https://claude.ai/artifact/Fw9e29WbgMikfa9CK5WyfV#artboard-UpdateDialog>), and the
page's note. The other two boards are superseded or rejected.

## Acceptance criteria

- AC1 The user menu and the phone's My dashboard sheet end with "Version x.y.z", the
  running server's version, on every install. Check: component tests.
- AC2 WHEN the update check is on, the install is global npm or Docker and npm's latest
  version is newer than the running one, a bar above the page (desktop, not sticky) or a
  card under the title (phone) shows "Version {latest} is out", a "What's new" link to the
  GitHub release `v{latest}`, an Update button and a close button (the card's reads "Not now"). Check: component tests;
  screenshots beside the board pictures, desktop 1280 and phone 390, light and dark.
- AC3 WHEN the bar or card is closed, it stays hidden for that version in this browser and
  comes back for the next one; "Update to {latest}" stays in the user menu and the sheet.
  Check: component test.
- AC4 The bar's Update, the card's Update and "Update to {latest}" open one dialog "Update
  to {latest}": "You have {version}", a "What's new in {latest}" link, then for npm
  `npm install -g claude-analytics-dashboard@latest` and `claude-analytics-dashboard start
  --background --no-open`, for Docker `docker compose pull` and `docker compose up -d`,
  each pair in one box whose copy button copies both lines; Close in the foot. Check:
  component tests; screenshot beside the board.
- AC5 Any other install (a git clone, `npm run dev`, the Traefik Docker setup, npx, a
  project-local install) shows the version only and never checks. Check: unit tests of
  the detection and of the function that decides whether a checker runs; `image:check`
  asserts `install: docker`; `pack:check` asserts `install: npm`.
- AC6 The server asks `registry.npmjs.org` once at start and then every 24 hours, sends
  nothing but that GET, keeps only a well-formed `x.y.z` answer, and never retries a
  failure before the next check; a failure shows nothing. Check: unit tests with an
  injected fetch and clock.
- AC7 Settings has a "Check for new versions" switch, on by default (a `settings.json`
  without the field counts as on). Saving it off hides the bar and the menu item at once
  and stops the checks; saving it on checks at once when no check ran in the last 24
  hours. The version line stays either way. The switch shows only on an install that checks
  (global npm, Docker). Check: unit and component tests.
- AC8 (B78.3) On a global npm install the dialog shows one line on what happens, then
  Cancel and Update now. Update now installs `{latest}`, restarts the server on it, and the
  page reloads on the new version; meanwhile a spinner and "This page reloads when it's
  done". Check: unit tests with an injected runner; the manual check under B78.3.
- AC9 (B78.3) WHEN npm fails or takes over 5 minutes, the dialog shows the reason in a red
  callout and the two commands; the running version keeps serving. Check: unit and
  component tests.
- AC10 (B78.3) WHEN npm succeeds but the new version does not answer within 2 minutes,
  the dialog says the new version is installed and shows the restart command alone.
  Check: component test.
- AC11 (B78.3) `POST /api/update` keeps the API's POST rules and answers 409 unless the
  install is global npm, the check found a newer version and no update is running; no
  input from the request reaches the command. Check: unit tests.

## Design

- **Install** (`src/server/update.ts`, new): `docker` when `CCA_INSTALL=docker` (set in
  `Dockerfile`); `clone` when `CCA_INSTALL=clone` (set in `docker-compose.yml`); `npm`
  only when the package root equals `<npm root -g>/claude-analytics-dashboard` (one
  `npm root -g` at start, and only when the root path holds a `node_modules` segment);
  else `other`. README documents the global install only, so other npm layouts get no
  steps rather than wrong ones.
- **Versions** (`src/core/versions.ts`, beside `compareVersions`): `x.y.z` only; compare by number.
- **Check:** `UpdateChecker` fetches
  `https://registry.npmjs.org/claude-analytics-dashboard/latest` (10 s timeout, 64 KB
  cap, as `control.ts` reads a health reply) and keeps `{ latest, checkedAt }` in memory
  only: no stored-data change. `cli.ts` creates it for `npm` and `docker` and passes it to
  `startServer`; it is absent by default, so existing tests and the Vite plugin run none.
  Each due check reads the setting first.
- **API:** `GET /api/version` answers `{ version, install, latest? }`, `latest` only when
  the check is on and found a newer one. `createApiMiddleware` takes the version info as
  an optional option (absent: 404, and the dashboard shows no version line); the Vite
  plugin passes the repository's version and `clone`. The dashboard reads it on load and
  with each summary reload.
- **Setting:** `Settings.updateCheck`, default `true`, through `parseSettingsUpdate`,
  `loadInput`, `SummaryInput`, `buildSummary`'s `DashboardSummary` and the dashboard's
  `SettingsUpdate`, as `endpointEnabled` is. The bar and the menu item need
  `summary.updateCheck`, so a save hides them at once. `POST /settings` tells the checker.
  The switch is its own group in the Settings dialog, after the usage endpoint's.
- **Dashboard:** `UpdateBar` (first child of `.app-column`), its phone card (above
  `.phone-main`), one `UpdateDialog` on the Settings dialog's frame (Base UI `Dialog`,
  `dialog-head`/`body`/`foot`). Hidden version in `localStorage` `cca-update-hidden`.
  Token colors only: the icon and menu item in `--link`, the failure as `.callout.critical`.
  Copying confirms with a toast.
- **Update (B78.3):** `POST /api/update` (one at a time) runs `npm install -g
  claude-analytics-dashboard@{latest} --no-audit --no-fund`, the version from the checker:
  on Windows one command string with `shell: true` (`npm.cmd`), elsewhere `execFile`;
  stdin ignored, `windowsHide`, 5 min timeout, output capped. Then it reads the package
  root's `package.json`: only when it says `{latest}` does `spawnBackground` run that
  root's `cli.js start --no-open --port {port}`, the port the CLI started on;
  `prepareStart` then stops this server. It answers 202, or 502 with the reason
  (`EACCES`/`EPERM` → "npm needs admin rights", else npm's first `npm error` or `npm ERR!`
  line that says what failed, not a `code`, `path` or `syscall` line). The dialog polls `/api/health` for 2 minutes, then reloads or shows AC10's view.
  A user's npm `min-release-age` can refuse a fresh version: an AC9 failure.
- **Release order:** the image goes live at once, npm on approval; `release.md` says to
  approve the staged npm version once the image job is green, so a Docker user who sees
  the bar can pull.
- **Out of scope:** the taskbar widget's version and update (B79).

## Checklist

### B78.1 Version, update check and setting (server)

- [x] `core/versions.ts`, `server/update.ts` (install, checker, the run-a-checker
  decision) with tests (`// @vitest-environment node`, injected fetch, clock, `npm root`).
- [x] `GET /api/version`, `updateCheck` end to end (server side), the checker wired from
  `cli.ts`; route and settings tests.
- [x] `Dockerfile` and `docker-compose.yml` markers; `image-check.ts` asserts `install:
  docker` (and its "no network call" comment); `pack-check.ts` asserts `install: npm`.
- [x] Docs: new `docs/technical/updates.md` (the check, detection, route); README
  "Privacy"; CONTRIBUTING "No new network calls" rule; `stored-data.md` (`updateCheck`);
  `docker.md` (markers); `release.md` (approval order); one AGENTS.md invariant and
  `update.ts` in the server layout line, staying at 200 lines at most;
  `docs/decisions.md` (on by default, npm as the one source); CHANGELOG (the daily check).

Visible after: nothing on screen: the server checks npm daily; the dashboard does not read it yet.
Needs you: nothing.

### B78.2 Version, bar and dialog (dashboard)

- [x] Version line in `UserMenu` and the phone sheet; `UpdateBar`, phone card,
  `UpdateDialog` (npm and Docker steps), menu and sheet item; the Settings switch.
- [x] Component tests for AC1–AC4 and AC7 (`afterEach(cleanup)`).
- [x] Screenshots beside the board pictures (`claude-design` skill), with a fake
  `/api/version` answer.
- [x] Docs: README "Update" lines (npm and Docker) mention the notice; CHANGELOG.

Visible after: the version in the menu, the bar and the dialog when a newer version is on
npm, the switch in Settings.
Needs you: compare the screenshots with the board, then release this version: only a
released version tells your friends about the next one (at the end).

### B78.3 Update now (global npm installs)

- [x] `POST /api/update` and the restart (`update.ts`, `serve.ts`), injected runner; tests
  for AC8–AC11.
- [x] Dialog: Update now, updating, failed and installed-not-restarted views; poll and
  reload; tests; screenshots beside the board's state pictures.
- [x] Docs: `updates.md`; the AGENTS.md invariant (what the route may install);
  SECURITY.md scope names the route; CHANGELOG.

Visible after: a global npm install updates from the dialog.
Needs you: install a packed working copy whose version is below npm's latest globally,
press Update now and see the real release load (at the end). The path from this release
to the next can only be tried once both are out.

Status: B78.1 to B78.3 done and checked, including a real update on a throwaway npm prefix
(npm refused 0.6.3 at first because of the user's `min-release-age`; with it off the install, restart
and reload worked). Left: the user's own try on the real install, then the release and "finish".
