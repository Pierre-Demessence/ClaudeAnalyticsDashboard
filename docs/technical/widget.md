# Taskbar widget

The widget is a small native Windows process (Rust, no webview) docked on the
taskbar. It shows the plan's current usage, polled from a running dashboard, and
opens that dashboard on a click. Its security rules (no token, one route) are in
`AGENTS.md`.

## Source

`widget/widget.svg` is its look; `widget/src/` the logic:

| File | Role |
| --- | --- |
| `main.rs` | Entry; the named mutex that makes a second launch exit |
| `fetch.rs` | Asks a dashboard for `GET /api/widget`; holds the dashboards' addresses and URLs |
| `view.rs` | Turns the answer into the texts and flags the SVG shows |
| `source.rs` | The SVG: embedded in the exe, or read again at each redraw in a debug build |
| `template.rs` | Fills the SVG's `{{placeholders}}` |
| `render.rs` | Draws the SVG with resvg |
| `dock.rs` | Places the window on the taskbar |
| `window.rs` | The window, its click and its menu |
| `theme.rs` | Follows the taskbar's light or dark theme |
| `autostart.rs` | Start with Windows |
| `log.rs` | Appends errors to `widget.log` in the install folder |

The answer it reads is built by `src/core/widget.ts`. Its `resetsAtMs` is epoch
milliseconds, so the widget needs no date parser.

## Finding a dashboard

`fetch.rs` sends plain HTTP/1.0 to loopback with the dashboard's real `Host` header,
since Windows does not resolve `*.localhost`. It tries Traefik on port 80 first, then
the npm server on port 4747; the one that answered last is tried first next time,
and a click opens its URL.

`/api/widget` reads the stored data only (the server's own timer runs the
collector), so it answers within the widget's timeout and never touches the usage
endpoint's rate limit, however many widgets poll.

## Look

- The background rect of `widget.svg` is almost transparent on purpose: a fully
  transparent pixel lets the click through to the taskbar.
- Colors follow the taskbar's theme (the registry's `SystemUsesLightTheme`), not the
  apps' theme.
- `npm run widget:dev` runs a debug build that redraws when `widget.svg` is saved.

## Tests

`npm run widget:test` runs `cargo test` and `clippy -D warnings`. The golden images
in `widget/tests/snapshots/` are drawn with Windows' Segoe UI. Review a changed one
by eye, then `UPDATE_SNAPSHOTS=1 cargo test` rewrites them.

## Install

`npm run widget:install` builds a release, copies it to
`%LOCALAPPDATA%\Claude Analytics Dashboard Widget` and starts it. A second launch
exits, and the exe is locked while it runs, so quit the installed widget before
`widget:dev` or a new `widget:install`.
