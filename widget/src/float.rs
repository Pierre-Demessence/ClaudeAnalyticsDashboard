//! The floating card: where it goes on the monitors, and whether a full screen window
//! hides it. Places are in screen pixels.

use std::mem;

use windows::core::BOOL;
use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
use windows::Win32::Graphics::Gdi::{
    EnumDisplayMonitors, GetMonitorInfoW, MonitorFromWindow, HDC, HMONITOR, MONITORINFO,
    MONITOR_DEFAULTTONULL,
};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetClassNameW, GetWindow, GetWindowLongW, IsIconic, IsWindowVisible, IsZoomed,
    SetWindowPos, GWL_EXSTYLE, GWL_STYLE, GW_OWNER, HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE,
    SWP_NOZORDER, WS_CAPTION, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    WS_EX_TRANSPARENT,
};

use crate::dock;
use crate::render::card;

/// Between the card and the taskbar it just left, in logical pixels.
const ABOVE_TASKBAR: f32 = 8.0;

/// What is never in front of the card: the card itself, the taskbars and the desktop.
const PASSED_OVER: [&str; 5] = [
    "ClaudeCodeAnalyticsWidget",
    "Shell_TrayWnd",
    "Shell_SecondaryTrayWnd",
    "Progman",
    "WorkerW",
];

#[derive(Clone, Copy, Debug)]
pub struct Monitor {
    pub handle: isize,
    pub rect: RECT,
    pub scale: f32,
}

fn pixels(logical: f32, scale: f32) -> i32 {
    (logical * scale).round() as i32
}

/// The window of a card whose body is centered on `center`.
pub fn window_at(center: POINT, scale: f32) -> RECT {
    let left = center.x - pixels(card::LEFT + card::BODY_WIDTH / 2.0, scale);
    let top = center.y - pixels(card::TOP + card::BODY_HEIGHT / 2.0, scale);
    RECT {
        left,
        top,
        right: left + pixels(card::WIDTH, scale),
        bottom: top + pixels(card::HEIGHT, scale),
    }
}

/// The card itself, without the room its window keeps for the shadow.
pub fn body(window: &RECT) -> RECT {
    let scale = (window.right - window.left) as f32 / card::WIDTH;
    let left = window.left + pixels(card::LEFT, scale);
    let top = window.top + pixels(card::TOP, scale);
    RECT {
        left,
        top,
        right: left + pixels(card::BODY_WIDTH, scale),
        bottom: top + pixels(card::BODY_HEIGHT, scale),
    }
}

pub fn contains(rect: &RECT, point: POINT) -> bool {
    (rect.left..rect.right).contains(&point.x) && (rect.top..rect.bottom).contains(&point.y)
}

/// Whether `rect` hides all of `under`.
fn covers(rect: &RECT, under: &RECT) -> bool {
    rect.left <= under.left && rect.top <= under.top && rect.right >= under.right && rect.bottom >= under.bottom
}

fn overlap(a: &RECT, b: &RECT) -> i64 {
    let width = (a.right.min(b.right) - a.left.max(b.left)).max(0);
    let height = (a.bottom.min(b.bottom) - a.top.max(b.top)).max(0);
    i64::from(width) * i64::from(height)
}

/// Squared, from `point` to the nearest point of `rect`.
fn distance(rect: &RECT, point: POINT) -> i64 {
    let x = i64::from((rect.left - point.x).max(point.x - rect.right).max(0));
    let y = i64::from((rect.top - point.y).max(point.y - rect.bottom).max(0));
    x * x + y * y
}

fn nearest(monitors: &[Monitor], point: POINT) -> Option<&Monitor> {
    monitors.iter().min_by_key(|monitor| distance(&monitor.rect, point))
}

/// The monitor that gives the card its scale: the one holding its middle, else the one
/// it covers most, else the nearest.
fn home(center: POINT, monitors: &[Monitor]) -> Option<&Monitor> {
    monitors
        .iter()
        .find(|monitor| contains(&monitor.rect, center))
        .or_else(|| {
            monitors
                .iter()
                .map(|monitor| (overlap(&body(&window_at(center, monitor.scale)), &monitor.rect), monitor))
                .filter(|(area, _)| *area > 0)
                .max_by_key(|(area, _)| *area)
                .map(|(_, monitor)| monitor)
        })
        .or_else(|| nearest(monitors, center))
}

/// How far to move `from..to` to sit inside `min..max`.
fn into(from: i32, to: i32, min: i32, max: i32) -> i32 {
    if from < min {
        min - from
    } else if to > max {
        max - to
    } else {
        0
    }
}

/// The window of the card left at `center`, and its monitor: there when a part of the
/// card is on a monitor, else inside the nearest one. The saved place is not changed,
/// so the card returns once its monitor is back.
pub fn placed(center: POINT, monitors: &[Monitor]) -> Option<(RECT, &Monitor)> {
    let home = home(center, monitors)?;
    let mut window = window_at(center, home.scale);
    let card = body(&window);
    if monitors.iter().all(|monitor| overlap(&card, &monitor.rect) == 0) {
        let x = into(card.left, card.right, home.rect.left, home.rect.right);
        let y = into(card.top, card.bottom, home.rect.top, home.rect.bottom);
        window = RECT {
            left: window.left + x,
            top: window.top + y,
            right: window.right + x,
            bottom: window.bottom + y,
        };
    }
    Some((window, home))
}

/// The middle of the card, and its scale, while the pointer drags it: the middle keeps
/// its logical distance `grab` from the pointer, at the scale of the monitor it lands
/// on, else of the pointer's.
pub fn dragged(cursor: POINT, grab: (f32, f32), monitors: &[Monitor]) -> Option<(POINT, f32)> {
    let at = |scale: f32| POINT {
        x: cursor.x - pixels(grab.0, scale),
        y: cursor.y - pixels(grab.1, scale),
    };
    monitors
        .iter()
        .find(|monitor| contains(&monitor.rect, at(monitor.scale)))
        .or_else(|| monitors.iter().find(|monitor| contains(&monitor.rect, cursor)))
        .or_else(|| nearest(monitors, cursor))
        .map(|monitor| (at(monitor.scale), monitor.scale))
}

/// Whether a press that started at `from` drags the card: a shorter move than Windows'
/// drag distance leaves it a click.
pub fn is_drag(from: POINT, to: POINT, distance: (i32, i32)) -> bool {
    (to.x - from.x).abs() >= distance.0 || (to.y - from.y).abs() >= distance.1
}

/// The middle of a card just above a taskbar whose top is `top`, its right edge at
/// `right`, where the docked widget ends.
pub fn above_taskbar(right: i32, top: i32, scale: f32) -> POINT {
    POINT {
        x: right - pixels(card::BODY_WIDTH / 2.0, scale),
        y: top - pixels(ABOVE_TASKBAR + card::BODY_HEIGHT / 2.0, scale),
    }
}

/// A visible top-level window, as the full screen test reads it.
#[derive(Clone, Debug, Default)]
pub struct Front {
    pub class: String,
    pub rect: RECT,
    /// The monitor that holds most of it, or 0.
    pub monitor: isize,
    pub style: u32,
    pub ex_style: u32,
    pub owned: bool,
    /// Not on the screen: another virtual desktop, a suspended app.
    pub cloaked: bool,
    pub maximized: bool,
    pub minimized: bool,
}

/// Whether the window counts when looking for what is in front on a monitor: an
/// application's own window, not an overlay, a tooltip or a popup.
fn counts(window: &Front, monitor: &Monitor) -> bool {
    let overlay = WS_EX_TOOLWINDOW.0 | WS_EX_TRANSPARENT.0 | WS_EX_NOACTIVATE.0;
    let covers = covers(&window.rect, &monitor.rect);
    !window.minimized
        && !window.cloaked
        && window.ex_style & overlay == 0
        && !PASSED_OVER.contains(&window.class.as_str())
        && window.rect.right > window.rect.left
        && window.rect.bottom > window.rect.top
        && (window.monitor == monitor.handle || covers)
        // A dialog or popup of a full screen app leaves that app in front.
        && (covers || !window.owned || window.ex_style & WS_EX_APPWINDOW.0 != 0)
}

/// Whether the first window in front on the monitor is a full screen one. `windows` go
/// front to back. A maximized window with a title bar is not full screen, even where it
/// covers the monitor (a taskbar that hides itself).
pub fn is_full_screen(windows: &[Front], monitor: &Monitor) -> bool {
    windows.iter().find(|window| counts(window, monitor)).is_some_and(|window| {
        covers(&window.rect, &monitor.rect)
            && !(window.maximized && window.style & WS_CAPTION.0 == WS_CAPTION.0)
    })
}

unsafe extern "system" fn add_window(hwnd: HWND, found: LPARAM) -> BOOL {
    unsafe {
        let found = &mut *(found.0 as *mut Vec<Front>);
        if !IsWindowVisible(hwnd).as_bool() {
            return true.into();
        }
        let Ok(rect) = dock::rect_of(hwnd) else { return true.into() };
        let mut class = [0u16; 256];
        let length = GetClassNameW(hwnd, &mut class).max(0) as usize;
        let mut cloaked = 0u32;
        let _ = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut _,
            mem::size_of::<u32>() as u32,
        );
        found.push(Front {
            class: String::from_utf16_lossy(&class[..length]),
            rect,
            monitor: MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL).0 as isize,
            style: GetWindowLongW(hwnd, GWL_STYLE) as u32,
            ex_style: GetWindowLongW(hwnd, GWL_EXSTYLE) as u32,
            owned: GetWindow(hwnd, GW_OWNER).is_ok(),
            cloaked: cloaked != 0,
            maximized: IsZoomed(hwnd).as_bool(),
            minimized: IsIconic(hwnd).as_bool(),
        });
    }
    true.into()
}

/// The visible top-level windows, front to back.
pub fn front_windows() -> Vec<Front> {
    let mut found: Vec<Front> = Vec::new();
    let into = LPARAM(&mut found as *mut Vec<Front> as isize);
    if let Err(error) = unsafe { EnumWindows(Some(add_window), into) } {
        eprintln!("cannot list the windows: {error}");
    }
    found
}

unsafe extern "system" fn add_monitor(handle: HMONITOR, _: HDC, _: *mut RECT, found: LPARAM) -> BOOL {
    unsafe {
        let found = &mut *(found.0 as *mut Vec<Monitor>);
        let mut info = MONITORINFO {
            cbSize: mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(handle, &mut info).as_bool() {
            let (mut dpi, mut unused) = (0, 0);
            let read = GetDpiForMonitor(handle, MDT_EFFECTIVE_DPI, &mut dpi, &mut unused);
            found.push(Monitor {
                handle: handle.0 as isize,
                rect: info.rcMonitor,
                scale: if read.is_err() || dpi == 0 { 1.0 } else { dpi as f32 / dock::BASE_DPI },
            });
        }
    }
    true.into()
}

pub fn monitors() -> Vec<Monitor> {
    let mut found: Vec<Monitor> = Vec::new();
    let into = LPARAM(&mut found as *mut Vec<Monitor> as isize);
    let _ = unsafe { EnumDisplayMonitors(None, None, Some(add_monitor), into) };
    found
}

/// Puts the card's window there, and when `on_top` above the others, the taskbar
/// included: that one is topmost too, so this is asked again on a timer. Else the card
/// keeps its place among the windows, once off the top a drag gave it. Returns whether it
/// moved or changed size, which means a redraw.
pub fn put(hwnd: HWND, window: RECT, on_top: bool) -> Result<bool, String> {
    let current = dock::rect_of(hwnd)?;
    let was_on_top = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32 & WS_EX_TOPMOST.0 != 0;
    let (after, order) = match (on_top, was_on_top) {
        (true, _) => (Some(HWND_TOPMOST), Default::default()),
        (false, true) => (Some(HWND_NOTOPMOST), Default::default()),
        (false, false) => (None, SWP_NOZORDER),
    };
    unsafe {
        SetWindowPos(
            hwnd,
            after,
            window.left,
            window.top,
            window.right - window.left,
            window.bottom - window.top,
            SWP_NOACTIVATE | order,
        )
    }
    .map_err(|e| e.to_string())?;
    Ok(current != window)
}

#[cfg(test)]
mod tests {
    use windows::Win32::UI::WindowsAndMessaging::WS_POPUP;

    use super::*;

    fn rect(left: i32, top: i32, right: i32, bottom: i32) -> RECT {
        RECT { left, top, right, bottom }
    }

    fn point(x: i32, y: i32) -> POINT {
        POINT { x, y }
    }

    /// A 2560 x 1440 monitor at 100 % and, left of it, a 3840 x 2160 one at 200 %.
    fn two_monitors() -> [Monitor; 2] {
        [
            Monitor { handle: 1, rect: rect(0, 0, 2560, 1440), scale: 1.0 },
            Monitor { handle: 2, rect: rect(-3840, 0, 0, 2160), scale: 2.0 },
        ]
    }

    fn place_of(center: POINT, monitors: &[Monitor]) -> (RECT, isize) {
        let (window, monitor) = placed(center, monitors).unwrap();
        (window, monitor.handle)
    }

    #[test]
    fn the_window_is_the_body_and_the_room_of_its_shadow() {
        let window = window_at(point(1000, 500), 1.0);
        assert_eq!(window, rect(877, 463, 1123, 545));
        assert_eq!(body(&window), rect(891, 473, 1109, 527));
        let window = window_at(point(1000, 500), 2.0);
        assert_eq!(body(&window), rect(782, 446, 1218, 554));
        // At a scale that does not divide evenly, rounding moves the middle by a pixel at most.
        let card = body(&window_at(point(1000, 500), 1.25));
        assert!((card.left + card.right - 2000).abs() <= 2 && (card.top + card.bottom - 1000).abs() <= 2);
    }

    #[test]
    fn shows_the_card_where_it_was_left_at_the_scale_of_its_monitor() {
        let monitors = two_monitors();
        assert_eq!(place_of(point(1000, 500), &monitors), (window_at(point(1000, 500), 1.0), 1));
        assert_eq!(place_of(point(-1000, 500), &monitors), (window_at(point(-1000, 500), 2.0), 2));
    }

    #[test]
    fn leaves_a_card_half_off_the_screen_where_it_is() {
        let monitors = two_monitors();
        for center in [point(2600, 500), point(1000, -20), point(1000, 1460)] {
            assert_eq!(place_of(center, &monitors), (window_at(center, 1.0), 1), "{center:?}");
        }
    }

    #[test]
    fn brings_a_card_on_no_monitor_inside_the_nearest_one() {
        let monitors = two_monitors();
        // Right of the first monitor, then below it.
        let (window, monitor) = place_of(point(4000, 500), &monitors);
        assert_eq!((body(&window), monitor), (rect(2342, 473, 2560, 527), 1));
        let (window, monitor) = place_of(point(2000, 3000), &monitors);
        assert_eq!((body(&window), monitor), (rect(1891, 1386, 2109, 1440), 1));
        // Left of the second one, at its scale.
        let (window, monitor) = place_of(point(-6000, 500), &monitors);
        assert_eq!((body(&window), monitor), (rect(-3840, 446, -3404, 554), 2));
    }

    #[test]
    fn a_card_returns_once_its_monitor_is_back() {
        let both = two_monitors();
        let saved = point(-1000, 500);
        let (window, monitor) = place_of(saved, &both[..1]);
        assert_eq!((body(&window).left, monitor), (0, 1));
        assert_eq!(place_of(saved, &both), (window_at(saved, 2.0), 2));
    }

    #[test]
    fn has_no_place_without_a_monitor() {
        assert!(placed(point(0, 0), &[]).is_none());
        assert!(dragged(point(0, 0), (0.0, 0.0), &[]).is_none());
    }

    #[test]
    fn a_dragged_card_takes_the_scale_of_the_monitor_it_lands_on() {
        let monitors = two_monitors();
        // Held 60 logical pixels right of its middle.
        let grab = (60.0, 0.0);
        assert_eq!(dragged(point(500, 500), grab, &monitors), Some((point(440, 500), 1.0)));
        // The pointer crossed over, the middle has not yet: the card stays at 200 %.
        assert_eq!(dragged(point(50, 500), grab, &monitors), Some((point(-70, 500), 2.0)));
        assert_eq!(dragged(point(-500, 500), grab, &monitors), Some((point(-620, 500), 2.0)));
        // What a drop saves is shown at the same scale.
        for x in (-200..200).step_by(7) {
            let (center, scale) = dragged(point(x, 500), grab, &monitors).unwrap();
            assert_eq!(place_of(center, &monitors).0, window_at(center, scale), "{x}");
        }
    }

    #[test]
    fn a_short_move_is_a_click_and_a_longer_one_a_drag() {
        let at = point(100, 100);
        let distance = (4, 4);
        assert!(!is_drag(at, at, distance));
        assert!(!is_drag(at, point(103, 97), distance));
        assert!(is_drag(at, point(104, 100), distance));
        assert!(is_drag(at, point(100, 96), distance));
        assert!(is_drag(at, point(-500, 100), distance));
    }

    #[test]
    fn a_card_moved_out_sits_just_above_the_widgets_place() {
        let center = above_taskbar(2204, 1392, 1.0);
        assert_eq!(body(&window_at(center, 1.0)), rect(1986, 1330, 2204, 1384));
        let center = above_taskbar(4408, 2784, 2.0);
        assert_eq!(body(&window_at(center, 2.0)), rect(3972, 2660, 4408, 2768));
    }

    fn window(rect: RECT) -> Front {
        Front { class: "App".to_string(), rect, monitor: 1, ..Front::default() }
    }

    fn whole() -> Front {
        Front { style: WS_POPUP.0, ..window(rect(0, 0, 2560, 1440)) }
    }

    fn normal() -> Front {
        Front { style: WS_CAPTION.0, ..window(rect(100, 100, 900, 700)) }
    }

    fn full_screen(windows: &[Front]) -> bool {
        is_full_screen(windows, &two_monitors()[0])
    }

    #[test]
    fn a_window_over_the_whole_monitor_is_full_screen() {
        assert!(full_screen(&[whole()]));
        assert!(!full_screen(&[]));
        assert!(!full_screen(&[normal()]));
        // The front one decides.
        assert!(full_screen(&[whole(), normal()]));
        assert!(!full_screen(&[normal(), whole()]));
    }

    #[test]
    fn a_maximized_window_with_a_title_bar_is_not_full_screen() {
        let maximized = Front {
            maximized: true,
            style: WS_CAPTION.0,
            ..window(rect(-8, -8, 2568, 1448))
        };
        assert!(!full_screen(std::slice::from_ref(&maximized)));
        // Full screen from maximized: the title bar is gone.
        assert!(full_screen(&[Front { style: WS_POPUP.0, ..maximized }]));
        // Nor one that leaves the taskbar.
        assert!(!full_screen(&[window(rect(-8, -8, 2568, 1400))]));
    }

    #[test]
    fn passes_over_what_is_not_an_application_in_front() {
        let aside = [
            Front { ex_style: WS_EX_TOOLWINDOW.0, ..normal() },
            Front { ex_style: WS_EX_NOACTIVATE.0, ..normal() },
            Front { cloaked: true, ..normal() },
            Front { minimized: true, ..normal() },
            Front { owned: true, ..normal() },
            window(rect(0, 0, 0, 0)),
        ];
        for front in aside {
            assert!(full_screen(&[front.clone(), whole()]), "{front:?}");
        }
        // A click-through overlay over the whole monitor hides nothing.
        let overlay = Front {
            ex_style: WS_EX_TOPMOST.0 | WS_EX_TRANSPARENT.0,
            ..whole()
        };
        assert!(!full_screen(&[overlay, normal()]));
        for class in PASSED_OVER {
            let shell = Front { class: class.to_string(), ..whole() };
            assert!(!full_screen(std::slice::from_ref(&shell)), "{class}");
            assert!(full_screen(&[Front { rect: normal().rect, ..shell }, whole()]), "{class}");
        }
    }

    #[test]
    fn an_owned_window_counts_over_the_whole_monitor_or_as_an_application() {
        assert!(full_screen(&[Front { owned: true, ..whole() }]));
        let application = Front { owned: true, ex_style: WS_EX_APPWINDOW.0, ..normal() };
        assert!(!full_screen(&[application, whole()]));
    }

    #[test]
    fn looks_only_at_the_cards_monitor() {
        // A window on the other monitor, a maximized one overhanging this one included.
        let other = Front { monitor: 2, ..window(rect(-3848, -8, 8, 2112)) };
        assert!(full_screen(&[other.clone(), whole()]));
        assert!(!full_screen(std::slice::from_ref(&other)));
        // One window across both monitors covers this one too.
        let across = Front { monitor: 2, ..window(rect(-3840, 0, 2560, 2160)) };
        assert!(full_screen(&[across]));
    }
}
