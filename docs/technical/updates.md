# Updates

The server knows its own version and, on two kinds of install, asks npm once a day
whether a newer release is out. On a global npm install, the dialog's Update now also
installs it. Nothing else changes anything on disk.

## Which install it is

`src/server/update.ts` decides once, at start, from where the server runs:

| Install | How it is recognised | Checks npm |
| --- | --- | --- |
| `docker` | `CCA_INSTALL=docker`, set in the `Dockerfile` | yes |
| `clone` | `CCA_INSTALL=clone`, set in `docker-compose.yml` (the Traefik setup, built from a working copy), and `npm run dev`/`preview` | no |
| `npm` | the package sits at `<npm root -g>/claude-analytics-dashboard` | yes |
| `other` | anything else: a git clone, npx, a project-local install | no |

`npm root -g` runs only when the package's path holds a `node_modules` folder, with
symlinks resolved on both sides. When npm is not on the server's `PATH` or answers another root
(a hook started with another environment), the install is `other`. The README documents the global install only, so another
npm layout gets the version line and no update steps rather than wrong ones.

## The check

`UpdateChecker` sends one `GET https://registry.npmjs.org/claude-analytics-dashboard/latest`
at start and then once a day (it looks at its clock every hour, and a check runs only when
the last one is a day old, so a sleeping laptop catches up when it wakes).

- The request carries an `Accept` header and nothing that identifies the user or the
  install; a redirect is an error.
- The answer is read up to 64 KB and kept only when `version` is a plain `x.y.z`
  (no prerelease tag). It lives in memory: nothing is stored.
- A failure (offline, a timeout of 10 seconds, an error status, a malformed answer)
  shows nothing and is not retried before the next check. The version found before stays.
- The user can ask for a check at any time (below): it ignores the daily wait, but two
  requests are never less than 10 seconds apart, so a repeated click reuses the last
  answer. Unlike a daily check, its failure is reported.
- Each due check reads `updateCheck` from `settings.json` first (on when the field is
  absent). Saving the setting on checks at once unless a check ran in the last day.

## The route

`GET /api/version` answers `{ version, install, latest? }`. `version` is the running server's,
on every install. `latest` is present only when the setting is on and npm's latest is newer than
`version`, so turning the setting off removes it at once. A server started without version
information (a bare `createApiMiddleware()`) answers 404.

The summary carries `updateCheck`, so the dashboard hides the notice the moment a save turns
the setting off, before the next `GET /api/version`.

`POST /api/update-check` answers like `GET /api/version` after `UpdateChecker.checkNow()` asked
npm: 502 when npm did not answer, 409 when the setting is off or the server has no checker. It
takes no input.

## The dashboard

`useUpdate` (`src/dashboard/useUpdate.ts`) reads `GET /api/version` on load and after each
summary reload. It shows the notice when the summary's `updateCheck` is on and the answer holds
`latest`.

- A bar above the page on desktop, a card above the page content on a phone. Both open the
  same `UpdateDialog`, as does the "Update to {latest}" item of the user menu and the phone sheet.
- Closing the bar or card hides it for that version: the browser keeps the version in
  `localStorage` (`cca-update-hidden`). A newer version shows it again; the menu item stays.
- The dialog lists the two commands of a Docker install: the same steps as the README. On a
  global npm install it offers Cancel and Update now instead (below).
- Saving the check on starts the server's check without waiting for it, so the bar appears at the
  next summary reload.
- On an install that checks, with the setting on, a refresh icon sits right of the version line
  of the menu and sheet. It calls the route and takes the answer in, so the "Update to" item
  appears at once, and a toast says what it found ("Version x is out", "You have the latest
  version") or that npm could not be reached.
- Every install shows "Version x.y.z" at the foot of the menu and sheet. Settings shows the
  "Check for new versions" switch only on an install that checks (`checksForUpdates`).

## Update now

`POST /api/update` runs on a global npm install only. It answers 409 when the install is another,
the setting is off, the check found nothing newer or an update already runs (one at a time, and
after a success: the restart ends this server). It takes no input: the version is the one the
check found.

1. `Updater` (`update.ts`) runs `npm install -g claude-analytics-dashboard@<version> --no-audit
   --no-fund`: one command string through a shell on Windows (`npm` is `npm.cmd`), `execFile`
   elsewhere. Input closed, no window, output capped at 1 MB. After 5 minutes the process and what it
   started are ended (`taskkill /T` on Windows).
2. It reads `package.json` in the package folder: only when that says `<version>` does it go on
   (npm can exit 0 without having put the release in place).
3. It starts `cli.js start --no-open --port <port>` of the same folder in the background. The new
   process finds this release on the port and stops it (`prepareStart`), then serves.
4. The request answers 202 with the installed version once the new process is started, or 502 with a one-line reason: "npm
   needs admin rights" (EACCES, EPERM), "npm took more than 5 minutes", else npm's first
   `npm error` line that says what failed. A `min-release-age` setting in the user's npm config can
   refuse a fresh release: the reason then reads "No matching version found…".

The dialog calls the route and then polls `/api/health` every second for 2 minutes. When the
version is the one the route installed, the page reloads. On a failure it shows the reason in a red callout with
the two commands. When npm succeeded but the new version never answers, it says the version is
installed and shows the start command alone. The dialog cannot be closed while it works.

## Release order

The image goes live as soon as it is pushed; the npm version goes live when a maintainer
approves it (`docs/technical/release.md`). The check reads npm, so a bar can only appear
after that approval: approving once the image job is green lets a Docker user who sees the
bar pull the new image.
