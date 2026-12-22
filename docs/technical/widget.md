# Taskbar widget

The widget is a small native Windows process (Rust, no webview) docked on the
taskbar. It shows the plan's current usage, polled from a running dashboard, and
opens that dashboard on a click. Its security rules (no token, one route, one file of
the data dir) are in `AGENTS.md`.

## Source

Its look is one SVG per size in `widget/` (see "Look"); `widget/src/` is the logic:

| File | Role |
| --- | --- |
| `main.rs` | Entry; the named mutex that makes a second launch exit |
| `fetch.rs` | Asks a dashboard for `GET /api/widget`; holds the dashboards' addresses and URLs, and reads the npm server's port |
| `view.rs` | Turns the answer into the texts and flags the SVG shows |
| `source.rs` | The SVG of each size: embedded in the exe, or read again at each redraw in a debug build |
| `template.rs` | Fills the SVGs' `{{placeholders}}`; holds the theme's colors |
| `render.rs` | Draws an SVG with resvg, at its size's width |
| `measure.rs` | Reads the room the taskbar leaves and picks the size that fits it |
| `dock.rs` | Places the window on the taskbar |
| `window.rs` | The window, its pointer, its click and its menu |
| `theme.rs` | Follows the taskbar's light or dark theme |
| `autostart.rs` | Start with Windows |
| `log.rs` | Appends errors to `widget.log` in the install folder |

The answer it reads is built by `src/core/widget.ts`. Its `resetsAtMs` is epoch
milliseconds, so the widget needs no date parser.

## Finding a dashboard

`fetch.rs` sends plain HTTP/1.0 to loopback with the dashboard's real `Host` header,
since Windows does not resolve `*.localhost`. It tries Traefik on port 80 first, then
the npm server; the one that answered last is tried first next time, and a click
opens its URL.

The npm server's port can be changed (`--port`, `CCA_PORT`), which the widget cannot
see. So the server writes its port to `server.json` in the data dir when it starts
(`start` in `src/server/cli.ts`), and the widget reads that file before each poll: it
tries the recorded port, then 4747. The file stays after its server stops, which is
why 4747 is still tried: the users' Docker file publishes the dashboard there. A
server started with `--host` never writes the file: that is a container, whose inner
port is not the one the host reaches. The widget looks for the data dir in `CCA_DATA_DIR`,
else `%USERPROFILE%\.claude-code-analytics`; it sees a `CCA_DATA_DIR` set for the
Windows user, not one set in a single terminal.

`/api/widget` reads the stored data only (the server's own timer runs the
collector), so it answers within the widget's timeout and never touches the usage
endpoint's rate limit, however many widgets poll.

## Size

The docked widget takes the largest size (see "Look") that fits the room left of the
tray: from the last taskbar button to the notification area. Windows lays the buttons
out without the widget, so its size never changes the room it measures.

- When not even Percent fits, it shows Percent on the taskbar's color, over the last
  button.
- When the pointer rests 300 ms on a smaller size, it shows Full on the taskbar's
  color, its right edge unmoved, until the pointer leaves.
- `measure.rs` reads the buttons every 3 seconds with UI Automation, Start, Search and
  the overflow button included, on a thread of its own that owns no window.
- Windows' Widgets button, when it sits beside the tray, counts as part of it (its
  automation id is `WidgetsButton`), and the widget docks left of it.
- When the buttons cannot be read, or the taskbar is not at the bottom, the widget
  keeps the last room measured, else shows Full, and `widget.log` gets each new error
  once.

## Look

There are three sizes, each 48 logical pixels high.

| Size | Width | File | Shows |
| --- | --- | --- | --- |
| Full | 200 | `widget.svg` | Label, bar, percentage, reset; an icon when offline |
| Compact | 126 | `widget-compact.svg` | Label, percentage, reset |
| Percent | 44 | `widget-percent.svg` | The two percentages |

- Without bars, a window at its limit has a bold percentage in the limit color.
  Offline dims the rows; there is no room for the icon.
- `render.rs` can fill the whole window with the taskbar theme's color behind a
  size, to hide what is under it.
- The background rect of each SVG is almost transparent on purpose: a fully
  transparent pixel lets the click through to the taskbar.
- Colors follow the taskbar's theme (the registry's `SystemUsesLightTheme`), not the
  apps' theme.
- `npm run widget:dev` runs a debug build that redraws when an SVG is saved.

## Tests

`npm run widget:test` runs `cargo test` and `clippy -D warnings`. The golden images
in `widget/tests/snapshots/` are drawn with Windows' Segoe UI. Review a changed one
by eye, then `UPDATE_SNAPSHOTS=1 cargo test` rewrites them.

## Install

`npm run widget:install` builds a release, copies it to
`%LOCALAPPDATA%\Claude Analytics Dashboard Widget` and starts it. A second launch
exits, and the exe is locked while it runs, so quit the installed widget before
`widget:dev` or a new `widget:install`.
