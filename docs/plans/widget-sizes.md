# B99 Taskbar widget: sizes that fit, and a floating card

Status: finished, waiting for the user's review.

## Goal

The widget never mixes its text with the taskbar's buttons: it takes the largest size that fits
the free space. It can also leave the taskbar and float anywhere as a small card.

The look is chosen: `docs/plans/widget-sizes.png` (a mock-up at 1.5×, deleted with this plan).

## Acceptance criteria

Sizes are logical pixels; the window multiplies them by the taskbar's DPI scale.

- AC1 WHEN the widget is docked, it shows the largest of three sizes whose width is at most the
  free space: Full (200: label, bar, %, reset), Compact (126: no bar), Percent (44: the two
  percentages). The choice reads widths only, never a count of windows. Check: unit tests of the
  choice at 100 %, 125 % and 200 % scale, at each exact width and one pixel under it.
- AC2 WHEN not even Percent fits, the widget shows Percent on a solid background in the taskbar
  theme's color. Check: unit test of the choice, snapshots light and dark.
- AC3 WHEN buttons appear or disappear, the size follows within 4 seconds, up and down. Check: by
  hand on the real taskbar.
- AC4 WHEN the pointer rests 300 ms on a docked widget that is not Full, it shows Full on a solid
  background, its right edge unmoved, until the pointer leaves. Check: by hand.
- AC5 Compact and Percent match the picture: a window at its limit has a bold percentage in the
  limit color; offline dims the rows (no icon, there is no room). The longest texts (`~99.9%`,
  `~100%`, `none`, `6d23h`) are not clipped. Check: snapshots of each size, light and dark,
  reviewed beside the picture; a test that the texts' bounding boxes stay inside the size.
- AC6 WHEN the buttons cannot be measured (an error, no answer, no button found) or the taskbar is
  not at the bottom (B23, out of scope), the widget keeps the last size measured, else Full; it
  logs a new error once, and never blocks its clicks or redraws. Check: unit test of the fallback.
- AC7 WHEN "Move out of the taskbar" is chosen in the right-click menu, the widget becomes the card
  of the picture (always Full) just above its place in the taskbar; "Back to the taskbar" docks it
  again. Check: by hand; card snapshots light and dark.
- AC8 Dragging the card moves it on any monitor, at that monitor's scale; a press that moves less
  than Windows' drag distance is a click and opens the dashboard. Check: unit test of drag or
  click; by hand across two monitors.
- AC9 WHEN the widget restarts, the card is where it was left, with the same "Always on top". WHEN
  its place is on no monitor, it shows inside the nearest one, and returns once the monitor is
  back. Check: unit tests of the placement; by hand for the restart.
- AC10 The card is on top of other windows, the taskbar included. WHEN a full-screen window is the
  front one on the card's monitor, the card hides, stays hidden through redraws and clicks on
  another monitor, and comes back within 4 seconds of its end. A maximized window never hides it.
  Check: unit tests of the choice over window lists; by hand with a full-screen video for a minute.
- AC11 "Always on top" is a ticked item of the card's menu, on by default. WHEN it is off, the card
  can be covered, a click raises it, and it is in Alt+Tab with the app's name and icon, without a
  taskbar button, also after Explorer restarts. Check: by hand.
- AC12 WHEN the widget is started while it runs, the running card comes to the front (a docked one
  stays as it is) and the second process exits. Check: by hand.
- AC13 WHEN the card is closed (Alt+F4, Alt+Tab's close button), it goes back to the taskbar; only
  "Quit" ends the widget. Check: by hand.

## Design

**Free space.** The tray's left edge (`TrayNotifyWnd`, as `dock` reads it) minus the right edge of
the rightmost button left of it, read with UI Automation from `Shell_TrayWnd`: every button-type
element whose rectangle is left of the tray's edge (by rectangle, not by place in the tree), so
Start, Search and the overflow button count too. The widget's own window is left out, and Windows
lays the buttons out without it, so its size cannot change the measure and the sizes cannot
flicker. A full read took 17 ms on a taskbar with 9 buttons. Windows' own Widgets (weather) button
can sit beside the tray: it counts as part of the tray, and the widget docks left of it. Its
automation id is to be read on a taskbar that shows it.

**Threads.** Microsoft asks that UI Automation calls run on a thread that owns no window, in a
multithreaded COM apartment
(<https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-threading>). A `measure` thread
reads every 3 s while docked and posts the result to the main thread, like `poll` does.

```mermaid
flowchart LR
  M[measure thread] -- free space --> W[main thread]
  P[poll thread] -- usage --> W
  H([pointer rests]) --> W
  W -- picks the size --> D[dock and draw]
```

**Look.** One SVG per size beside `widget.svg` (`widget-compact.svg`, `widget-percent.svg`), filled
by the same `template.rs` with the same placeholders plus the percentage's color; `render` takes
the size instead of the constant width. The solid background and the card's frame (rounded, 8
pixels of padding at the sides and 2 above and below, a border and a shadow, as in the picture)
wrap these, never a second copy of the rows.

**Docked or floating.** The docked window is a child of `Shell_TrayWnd`; the card is a top-level
window. Switching destroys the window and creates the other kind, which `watch` already does when
Explorer restarts. `dock.rs` keeps the taskbar; a new `float.rs` holds the card's placement.

**Settings.** Floating, always on top and the position in screen pixels are values under
`HKCU\Software\Claude Analytics Dashboard Widget`, a key the widget creates. Moving the card inside
the nearest monitor never overwrites the saved position. A missing or unreadable value means
docked, on top, and just above the taskbar.

**On top and full screen.** The watch timer puts the card back on top, since the taskbar is a
topmost window too. The same timer looks at the first visible application window on the card's
monitor, in front-to-back order, without the card, the taskbars and the desktop (`Progman`,
`WorkerW`): full screen means it covers the whole monitor and is not a maximized window with a
title bar. The foreground window alone would not do, since it can be on another monitor. Hidden is a
state `redraw` respects: it calls `ShowWindow` at each tick, poll and theme change.
`SHQueryUserNotificationState` is not used: its docs do not say which monitor.

**Alt+Tab.** On top, the card is a tool window, which Windows keeps out of the taskbar and Alt+Tab.
Off, it is an ordinary window: no tool-window or no-activate style, no `MA_NOACTIVATE` answer, the
app's name as its title (`redraw` sets the usage sentence there, which stays for the docked widget)
and the exe's icon on the class. A hidden window owns it, which keeps it out of the taskbar:
`ITaskbarList::DeleteTab` also takes a window out of Alt+Tab (the shell's `ShowInSwitchers`).

**Second start.** The process that finds the mutex taken finds the card by its window class, brings
it to the front itself (the process the user just started has that right) and exits.

**No new crate:** more features of the `windows` crate only.

## Checklist

Each item runs `npm run widget:test`, and updates `docs/technical/widget.md` and, when users see
it, `CHANGELOG.md`. An installed widget excludes a development one (one mutex), and it is the
user's to quit, so the checks by hand wait for the user.

- [x] **B99a The two smaller sizes and the solid background, drawn.** `render.rs`, `template.rs`,
  `source.rs`, the two SVGs, snapshots (AC5, the snapshots of AC2). Existing snapshots do not
  change.
  - Visible after: nothing: the sizes are drawn but not used.
  - Needs you: nothing.
  - Decided during the run: Percent's percentages end 0.3 px from the widget's right edge, not 2 px as in the picture, because a bold `~99.9%` would be cut on the left otherwise (AC5). The alternative is a smaller or tighter text in this size; change `x` in `widget/widget-percent.svg`.
- [x] **B99b The size follows the free space.** A new `measure.rs` (the thread, and the choice as a
  pure function), `dock` taking a width and leaving a hovered widget alone, the pointer in
  `window.rs` (AC1–AC4, AC6). README's widget section says it shrinks.
  - Visible after: the docked widget shrinks and grows with the taskbar.
  - Needs you: install it, open and close windows until each size shows, and turn Windows' Widgets
    button on for a minute (at the end).
  - Decided during the run: the Widgets button is recognized by the automation id `WidgetsButton`, found in Windows' `Taskbar.View.dll` but not read on a live taskbar, since Widgets is off on this PC. If the widget sits on that button or far from it when it is on, read the real id and change `WIDGETS_ID` in `widget/src/measure.rs`.
- [x] **B99c The floating card, on top.** `float.rs` (placement, full screen), the frame in
  `render.rs` and `template.rs` with its snapshots, the menu and dragging in `window.rs`, the
  settings (AC7–AC10, AC13; AC9 without "Always on top"). README's widget section names the card.
  Updates the decision "The taskbar widget is a native Rust process drawing an SVG" and B23, for
  which the card is a way out.
  - Visible after: "Move out of the taskbar" in the right-click menu.
  - Needs you: drag the card across both monitors, restart it, play a full-screen video (at the end).
  - Decided during the run: a click on the card's shadow (up to 18 px around it) does nothing, neither opening the dashboard nor reaching the window behind, since Windows gives a window every pixel it draws, however faint. The alternative is a card without a shadow; drop the `filter` in `widget/widget-card.svg` and the room around the body in `render::card`.
- [x] **B99d "Always on top" can be turned off.** First the Alt+Tab trial, passed when a window is
  listed with its name and icon, is raised by choosing it and has no taskbar button. Then the menu
  item and its setting, the window's styles in `window.rs` and `float.rs`, the second start in
  `main.rs` (AC11, AC12, the rest of AC9). Adds the decision "The widget shrinks, since nothing can
  reserve taskbar space" (rejected: a Windhawk mod, blank tray icons).
  - Visible after: "Always on top" in the card's menu.
  - Needs you: find the card with Alt+Tab, and by starting the widget again (at the end).
  - Decided during the run: with "Always on top" off, the card does not hide for a full screen window, which covers it like any other, so that Alt+Tab still lists it. The alternative hides it as when on top; drop `self.settings.on_top &&` in `App::float` (`widget/src/main.rs`).

Finishing: delete B99, this plan and its picture.
