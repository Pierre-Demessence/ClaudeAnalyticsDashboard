# Updates

The server knows its own version and, on two kinds of install, asks npm once a day
whether a newer release is out. It only reports; it never changes anything on disk.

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
- Each due check reads `updateCheck` from `settings.json` first (on when the field is
  absent). Saving the setting on checks at once unless a check ran in the last day.

## The route

`GET /api/version` answers `{ version, install, latest? }`. `version` is the running server's,
on every install. `latest` is present only when the setting is on and npm's latest is newer than
`version`, so turning the setting off removes it at once. A server started without version
information (a bare `createApiMiddleware()`) answers 404.

The summary carries `updateCheck`, so the dashboard hides the notice the moment a save turns
the setting off, before the next `GET /api/version`.

## The dashboard

`useUpdate` (`src/dashboard/useUpdate.ts`) reads `GET /api/version` on load and after each
summary reload. It shows the notice when the summary's `updateCheck` is on and the answer holds
`latest`.

- A bar above the page on desktop, a card above the page content on a phone. Both open the
  same `UpdateDialog`, as does the "Update to {latest}" item of the user menu and the phone sheet.
- Closing the bar or card hides it for that version: the browser keeps the version in
  `localStorage` (`cca-update-hidden`). A newer version shows it again; the menu item stays.
- The dialog lists the two commands of the install (`npm` or `docker`): the same steps as the README.
- Saving the check on starts the server's check without waiting for it, so the bar appears at the
  next summary reload.
- Every install shows "Version x.y.z" at the foot of the menu and sheet. Settings shows the
  "Check for new versions" switch only on an install that checks (`checksForUpdates`).

## Release order

The image goes live as soon as it is pushed; the npm version goes live when a maintainer
approves it (`docs/technical/release.md`). The check reads npm, so a bar can only appear
after that approval: approving once the image job is green lets a Docker user who sees the
bar pull the new image.
