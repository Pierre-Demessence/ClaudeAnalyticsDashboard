# Taskbar widget

The widget is a small native Windows process (Rust, no webview) docked on the
taskbar, or floating as a card. It shows the plan's current usage, polled from a
running dashboard, and opens that dashboard on a click. Its security rules (no token,
one route, one file of the data dir) are in `AGENTS.md`.

## Source

Its look is one SVG per size and one for the card's frame in `widget/` (see "Look");
`widget/src/` is the logic:

| File | Role |
| --- | --- |
| `main.rs` | Entry; the named mutex that makes a second launch raise the card and exit; places, hides and redraws the window on the messages of the other parts |
| `fetch.rs` | Asks a dashboard for `GET /api/widget`; holds the dashboards' addresses and URLs, and reads the npm server's port |
| `view.rs` | Turns the answer into the texts and flags the SVG shows |
| `source.rs` | The SVGs: embedded in the exe, or read again at each redraw in a debug build |
| `template.rs` | Fills the SVGs' `{{placeholders}}`; holds the theme's colors |
| `render.rs` | Draws an SVG with resvg, at its size's width, or the card |
| `measure.rs` | Reads the room the taskbar leaves and picks the size that fits it |
| `dock.rs` | Places the window on the taskbar |
| `float.rs` | Places the card on the monitors, and tells whether a full screen window hides it |
| `settings.rs` | Keeps whether the widget floats, where the card is and whether it stays on top |
| `window.rs` | The window and its kinds, its pointer, its click, drag and menu |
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
- While docked, `measure.rs` reads the buttons every 3 seconds with UI Automation,
  Start, Search and the overflow button included, on a thread of its own that owns no
  window.
- Windows' Widgets button, when it sits beside the tray, counts as part of it (its
  automation id is `WidgetsButton`), and the widget docks left of it.
- When the buttons cannot be read, or the taskbar is not at the bottom, the widget
  keeps the last room measured, else shows Full, and `widget.log` gets each new error
  once.

## Floating card

Dragging the widget off the taskbar makes it a card, which stays under the pointer;
dropping the card with the pointer on the taskbar docks it again. The right-click menu
does the same: "Move out of the taskbar" opens the card just above the widget's place,
and "Back to the taskbar", or closing the card (Alt+F4), docks it. The docked widget is a
child of the taskbar and the card a top-level window, so switching destroys one window
and creates the other.

- Inside the taskbar, a dragged widget stays in its place and the release does nothing.
- Only the primary monitor's taskbar docks the card, the one the widget can be in.
- While the widget is dragged out, its docked window lives on, invisible, until the
  button is released: Windows sends the pointer to the window that was pressed, and once
  that is gone, to whatever is under the pointer.
- A card held by the pointer is above every window, whatever "Always on top" says. The
  drop applies the setting, and hides the card under a full screen window.

- A press that moves less than Windows' drag distance is a click; a longer one drags the
  card to any monitor, at that monitor's scale. The monitor holding the card's middle
  gives the scale.
- "Always on top", in the card's menu, is on by default. The card then stays above the
  other windows: the taskbar is topmost too, so the card is raised again every
  3 seconds. It is a tool window, which Windows keeps out of the taskbar and Alt+Tab.
- With it off, the card is covered like any window and a click raises it. It is in
  Alt+Tab with the app's name and icon, without a taskbar button: an ordinary window
  that a hidden window owns. `ITaskbarList::DeleteTab` would remove the button too, but
  takes the window out of Alt+Tab with it.
- Starting the widget while it runs brings the card to the front, and the second process
  exits.
- While on top, every 3 seconds the first application window in front on the card's
  monitor is read
  (not the taskbar, the desktop, a tool window, a click-through overlay or a small
  popup). When it covers the whole monitor, and is not a maximized window with a title
  bar, the card hides until it is gone.
- Whether the widget floats, where the card's middle is, in screen pixels, and whether it
  stays on top are values (`Floating`, `CardX`, `CardY`, `OnTop`) under
  `HKCU\Software\Claude Analytics Dashboard Widget`. Without them it is docked, and on
  top. A card saved on a monitor that is gone shows inside the nearest one, and returns with its monitor, since only a drag or "Move out" saves a
  place.
- The room around the card is its shadow's: a click there does nothing.

## Look

There are three sizes, each 48 logical pixels high. The card is the Full size in a frame
(`widget-card.svg`): a border, 8 logical pixels of padding at the sides and 2 above and
below, rounded corners and a shadow, on the taskbar theme's color.

| Size | Width | File | Shows |
| --- | --- | --- | --- |
| Full | 200 | `widget.svg` | Label, bar, percentage, reset; an icon when offline |
| Compact | 126 | `widget-compact.svg` | Label, percentage, reset |
| Percent | 44 | `widget-percent.svg` | The two percentages |

- Without bars, a window at its limit has a bold percentage in the limit color.
  Offline dims the rows; there is no room for the icon.
- `render.rs` can fill the whole window with the taskbar theme's color behind a
  size, to hide what is under it.
- The background rect of each size's SVG is almost transparent on purpose: a fully
  transparent pixel lets the click through to the taskbar. The card leaves it out, its
  frame being opaque.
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
exits (see "Floating card"), and the exe is locked while it runs, so quit the installed
widget before `widget:dev` or a new `widget:install`.
