# Release

A release is a tag `vX.Y.Z` pushed on `main`. The tag runs
`.github/workflows/release.yml`, which publishes the same version three ways: the
npm package, the Docker image and the GitHub Release with the taskbar widget. The
rules a release must keep (who pushes the tag, one version for the project) are in
`AGENTS.md`.

## What the workflow does

1. The `verify` job starts with `scripts/release-check.ts`, which checks the tag
   against `package.json`, `package-lock.json`, `widget/Cargo.toml` and
   `CHANGELOG.md` (a non-empty section for the version must exist), then runs lint,
   tests, build, `pack:check` and `image:check`.
2. The `widget` job tests the widget and builds `cca-widget.exe`.
3. The npm version is *staged* through trusted publishing: no token, and the
   publisher on npmjs.com allows `npm stage publish` only. A maintainer approves the
   staged version with 2FA on npmjs.com before it goes live.
4. Only after that staging succeeds, the image
   `ghcr.io/pierre-demessence/claude-analytics-dashboard` is pushed, tagged `X.Y.Z`,
   `X.Y` and `latest`, for `linux/amd64` and `linux/arm64`. A failed check therefore
   publishes no image. The image goes live at once, without the 2FA wait.
5. The GitHub Release is created with `cca-widget.exe` and the version's CHANGELOG
   section, plus a line naming its image.

## What the package holds

The npm package keeps an empty `dependencies`: the dashboard and its libraries are
bundled into `dist/`, and `core`, `collector` and `server` are compiled to `lib/` by
`npm run build:lib`. `npm run pack:check` packs the package, installs the tarball in
a temp prefix and runs `setup`, a page fetch and `stop` against it, the way a user
would. The Docker image runs the same `lib/server/cli.js` (see
[docker.md](docker.md)).
