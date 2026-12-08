# Docker

One image, built by the root `Dockerfile`, serves two setups: the maintainer's
always-on dashboard behind Traefik, and the users' file that runs the published
image. The rules that keep the API unreachable from outside the machine are in
`AGENTS.md` ("Invariants"); this doc explains how each setup meets them.

## The image

The container runs the same `lib/server/cli.js` as the npm package. The image holds
only `package.json`, `dist/` and `lib/`, with no `node_modules`: `core`, `collector`
and `server` import nothing at runtime outside Node (`api.ts` imports Vite's types
only), so a runtime dependency there breaks the image.

The container serves the code of the image it was built from. It mounts `~/.claude`
read-only and the data dir read-write, and listens on `0.0.0.0` inside the
container; the `Host` check of `serve.ts` still answers 403 to any host that is not
loopback.

## Traefik setup (`docker-compose.yml`)

`npm run docker:up` builds the image from the working copy and (re)starts it at
`http://analytics.claudecode.localhost`. It needs a running Traefik joined to an
external `claudecodeanalytics` network.

- The container publishes no port. From the host, only Traefik (bound to
  `127.0.0.1:80`) reaches it, with a `*.localhost` Host.
- The `claudecodeanalytics` network is shared with Traefik alone: another container
  on it could still reach the API with `Host: localhost`.
- The repository's Claude Code hook POSTs to this container's `/api/hook`, so the
  hook runs the image's code, never the working copy.
- `docker-compose.yml` sets `CCA_INSTALL=clone`: this container is built from a working
  copy, so it never asks npm for a newer release.

## Users' file (`docker/compose.yaml`)

It runs the image published on GHCR, with no Traefik. It sits in `docker/` rather
than at the root because a root `compose.yaml` would win over `docker-compose.yml`
for `docker:up`.

- It publishes only `127.0.0.1:4747` → 4173, on the project's own network.
- Hardening: `read_only`, `cap_drop: ALL`, `no-new-privileges`, and `~/.claude`
  mounted read-only.
- The image sets `CCA_INSTALL=docker`, so the server asks npm once a day for a newer
  release (`docs/technical/updates.md`); the answer stays in memory.

`npm run image:check` builds the image and runs it from this file with an override
(temp Claude and data dirs, a free loopback port), and asserts the hardening and
`install: docker` on `/api/version`. It
needs Docker running; CI and the release's `verify` job run it.
