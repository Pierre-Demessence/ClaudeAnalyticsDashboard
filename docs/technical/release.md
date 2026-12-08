# Release

A release is a run of the Release workflow (`.github/workflows/release.yml`), started
by hand from GitHub's Actions tab (Release, then Run workflow) with a version
`X.Y.Z`. It writes the version in, pushes the release commit and the tag `vX.Y.Z` to
`main`, and publishes the same version three ways: the npm package, the Docker image
and the GitHub Release with the taskbar widget. The rules a release must keep (who
starts it, one version for the project) are in `AGENTS.md`.

## What the workflow does

1. The `verify` job runs only for the workflow on `main` (Run workflow offers each
   branch's copy). It checks out `main`'s tip and stops unless the CI workflow passed
   on that commit (a run still going counts as not passed). It runs
   `scripts/release-prepare.ts` with the version. The script writes it into `package.json`, `package-lock.json`,
   `widget/Cargo.toml` and `widget/Cargo.lock`, and turns CHANGELOG.md's Unreleased
   section into it, with its compare link. It refuses anything but the next patch,
   minor or major of the current version, and an empty Unreleased section; the job
   refuses a tag that exists. Then `scripts/release-check.ts` checks the files against the tag and writes
   the release notes, and lint, tests, build, `pack:check` and `image:check` run.
2. The `widget` job prepares the same commit, tests the widget and builds
   `cca-widget.exe`.
3. The `push` job prepares the same commit again, commits it as `chore(release):
   release X.Y.Z` and pushes it to `main` with the tag in one atomic push. A failed
   check before this step leaves `main` and the tags untouched.
4. The npm version is *staged* through trusted publishing: no token, and the
   publisher on npmjs.com (this repository and `release.yml`, no environment) allows
   `npm stage publish` only. A maintainer approves the staged version with 2FA on
   npmjs.com before it goes live.
5. Only after that staging succeeds, the image
   `ghcr.io/pierre-demessence/claude-analytics-dashboard` is pushed, tagged `X.Y.Z`,
   `X.Y` and `latest`, for `linux/amd64` and `linux/arm64`. The image goes live at
   once, without the 2FA wait. Approve the staged npm version once this job is green:
   running dashboards learn of a release from npm, and a Docker user who sees the notice
   pulls the image (`docs/technical/updates.md`).
6. The GitHub Release is created on the tag with `cca-widget.exe` and the version's
   CHANGELOG section, plus a line naming its image.

The workflow pushes with its own token, so `main`'s ruleset blocks deletion and force
pushes but requires no status check: a required check would refuse the bot's commit.
That token starts no other workflow, so CI does not run on the release commit: CI
passed on the commit it was made from, and the `verify` and `widget` jobs ran lint,
tests and builds on the release commit's files. Until another commit lands on `main`
and passes CI, a new release is refused.

`node scripts/release-prepare.ts X.Y.Z` run locally shows the release commit's
changes before a release; discard them afterwards.

## When a run fails

- Before the push (CI not passed yet, a check, the widget, or `main` moving during the
  run): nothing was pushed. Fix the cause on `main`, or wait for CI, and run the
  workflow again with the same version.
- After the push (staging, the image or the GitHub Release): the commit and tag are
  on `main`. Use Re-run failed jobs on the same run; a new run would refuse the
  version, since it is now the current one.

## What the package holds

The npm package keeps an empty `dependencies`: the dashboard and its libraries are
bundled into `dist/`, and `core`, `collector` and `server` are compiled to `lib/` by
`npm run build:lib`. `npm run pack:check` packs the package, installs the tarball in
a temp prefix and runs `setup`, a page fetch and `stop` against it, the way a user
would. The Docker image runs the same `lib/server/cli.js` (see
[docker.md](docker.md)).
