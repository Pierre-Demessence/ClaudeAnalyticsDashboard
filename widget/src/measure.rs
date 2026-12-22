//! The room the taskbar leaves the widget, and the size that fits it. Windows has no
//! call for the places of the taskbar's buttons, so UI Automation reads them, on a
//! thread of its own: it wants one that owns no window, in the multithreaded apartment.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use windows::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED,
};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::{
    CUIAutomation8, IUIAutomation, TreeScope_Descendants, UIA_AutomationIdPropertyId,
    UIA_BoundingRectanglePropertyId, UIA_ButtonControlTypeId, UIA_ControlTypePropertyId,
};
use windows::Win32::UI::WindowsAndMessaging::PostThreadMessageW;

use crate::dock;
use crate::render::Size;

const EVERY: Duration = Duration::from_secs(3);
/// The automation id of Windows' Widgets (weather) button.
const WIDGETS_ID: &str = "WidgetsButton";

static ROOM: Mutex<Option<Room>> = Mutex::new(None);
static PAUSED: AtomicBool = AtomicBool::new(false);

/// What the taskbar leaves beside the tray, in screen pixels.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Room {
    /// From the last button to where the widget's right edge goes.
    pub free: i32,
    /// From that edge to the tray's: the width of the Widgets button, when it sits there.
    pub inset: i32,
}

/// How the docked widget is drawn.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look {
    pub size: Size,
    /// On the theme's color, to hide what is under it.
    pub solid: bool,
}

/// A button of the taskbar, by its horizontal place on the screen.
struct Button {
    left: i32,
    right: i32,
    widgets: bool,
}

/// The largest size that fits `free`, else the smallest over what is there; Full while
/// nothing was measured. A hovered widget shows Full over whatever is there.
pub fn choose(free: Option<i32>, scale: f32, hovered: bool) -> Look {
    let fitted = match free {
        None => Look { size: Size::Full, solid: false },
        Some(free) => Size::ALL.into_iter().find(|size| size.pixels(scale) <= free).map_or(
            Look { size: Size::Percent, solid: true },
            |size| Look { size, solid: false },
        ),
    };
    if hovered && fitted.size != Size::Full {
        Look { size: Size::Full, solid: true }
    } else {
        fitted
    }
}

/// The room left of the tray, which starts at `tray`; none without a button to measure from.
fn room(buttons: &[Button], tray: i32) -> Option<Room> {
    let mut found: Vec<&Button> = buttons
        .iter()
        // By its middle: the tray's first icon can start a pixel left of the tray.
        .filter(|button| button.right > button.left && button.left + button.right < 2 * tray)
        .collect();
    found.sort_by_key(|button| button.right);
    // The Widgets button beside the tray counts as part of it. With centered buttons it
    // sits at the far left instead, and is then never the last one.
    let mut edge = tray;
    if found.last()?.widgets {
        edge = found.pop()?.left.min(tray);
    }
    Some(Room {
        free: edge - found.last()?.right,
        inset: tray - edge,
    })
}

/// Whether a taskbar of the primary monitor, whose top is 0, is at its bottom; one
/// that hides itself included.
fn at_bottom(taskbar: &RECT) -> bool {
    taskbar.right - taskbar.left > taskbar.bottom - taskbar.top && taskbar.top > 0
}

/// Keeps the last room measured when a read fails, and returns the line to log: a new
/// failure once, then its end.
fn keep(
    room: &mut Option<Room>,
    failure: &mut Option<String>,
    read: Result<Room, String>,
) -> Option<String> {
    match read {
        Ok(read) => {
            *room = Some(read);
            failure.take().map(|_| "measure: the taskbar is readable again".to_string())
        }
        Err(error) => {
            if failure.as_ref() == Some(&error) {
                return None;
            }
            let line = format!("measure: {error}");
            *failure = Some(error);
            Some(line)
        }
    }
}

fn buttons(automation: &IUIAutomation, taskbar: HWND) -> windows::core::Result<Vec<Button>> {
    unsafe {
        let condition = automation.CreatePropertyCondition(
            UIA_ControlTypePropertyId,
            &VARIANT::from(UIA_ButtonControlTypeId.0),
        )?;
        // Read with the search, so that a button closing in between is not an error.
        let cache = automation.CreateCacheRequest()?;
        cache.AddProperty(UIA_BoundingRectanglePropertyId)?;
        cache.AddProperty(UIA_AutomationIdPropertyId)?;
        let found = automation.ElementFromHandle(taskbar)?.FindAllBuildCache(
            TreeScope_Descendants,
            &condition,
            &cache,
        )?;
        (0..found.Length()?)
            .map(|index| {
                let element = found.GetElement(index)?;
                let rect = element.CachedBoundingRectangle()?;
                Ok(Button {
                    left: rect.left,
                    right: rect.right,
                    widgets: element.CachedAutomationId()? == WIDGETS_ID,
                })
            })
            .collect()
    }
}

fn read(automation: &IUIAutomation) -> Result<Room, String> {
    let taskbar = dock::taskbar()?;
    if !at_bottom(&taskbar.rect) {
        return Err("the taskbar is not at the bottom".to_string());
    }
    let buttons = buttons(automation, taskbar.hwnd).map_err(|error| error.to_string())?;
    room(&buttons, taskbar.tray.left).ok_or_else(|| "no button found on the taskbar".to_string())
}

/// The last room measured.
pub fn last() -> Option<Room> {
    *ROOM.lock().unwrap()
}

/// Stops the reads while nothing is docked: the floating card takes no room.
pub fn pause(paused: bool) {
    PAUSED.store(paused, Ordering::Relaxed);
}

/// Measures every few seconds, and posts `message` to the thread after each read.
pub fn watch(thread_id: u32, message: u32) {
    thread::spawn(move || {
        let automation: windows::core::Result<IUIAutomation> = unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED)
                .ok()
                .and_then(|()| CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER))
        };
        let automation = match automation {
            Ok(automation) => automation,
            Err(error) => {
                crate::log::line(&format!("measure: no UI Automation: {error}"));
                return;
            }
        };
        let mut failure = None;
        loop {
            if !PAUSED.load(Ordering::Relaxed) {
                // Outside the lock: a read can take as long as UI Automation's time-outs.
                let measured = read(&automation);
                if let Some(line) = keep(&mut ROOM.lock().unwrap(), &mut failure, measured) {
                    crate::log::line(&line);
                }
                let _ = unsafe { PostThreadMessageW(thread_id, message, WPARAM(0), LPARAM(0)) };
            }
            thread::sleep(EVERY);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn button(left: i32, width: i32) -> Button {
        Button { left, right: left + width, widgets: false }
    }

    fn widgets(left: i32, width: i32) -> Button {
        Button { widgets: true, ..button(left, width) }
    }

    fn assert_fits(scale: f32, widths: [(Size, i32); 3]) {
        let [(full, full_width), (compact, compact_width), (percent, percent_width)] = widths;
        let at = |free| choose(Some(free), scale, false);
        let plain = |size| Look { size, solid: false };
        assert_eq!(at(full_width), plain(full));
        assert_eq!(at(full_width - 1), plain(compact));
        assert_eq!(at(compact_width), plain(compact));
        assert_eq!(at(compact_width - 1), plain(percent));
        assert_eq!(at(percent_width), plain(percent));
        assert_eq!(at(percent_width - 1), Look { size: Size::Percent, solid: true });
    }

    #[test]
    fn takes_the_largest_size_that_fits_at_100_percent() {
        assert_fits(1.0, [(Size::Full, 200), (Size::Compact, 126), (Size::Percent, 44)]);
    }

    #[test]
    fn takes_the_largest_size_that_fits_at_125_percent() {
        assert_fits(1.25, [(Size::Full, 250), (Size::Compact, 158), (Size::Percent, 55)]);
    }

    #[test]
    fn takes_the_largest_size_that_fits_at_200_percent() {
        assert_fits(2.0, [(Size::Full, 400), (Size::Compact, 252), (Size::Percent, 88)]);
    }

    #[test]
    fn hides_what_is_under_the_smallest_size_when_the_buttons_reach_the_tray() {
        let solid = Look { size: Size::Percent, solid: true };
        assert_eq!(choose(Some(0), 1.0, false), solid);
        assert_eq!(choose(Some(-12), 1.0, false), solid);
    }

    #[test]
    fn shows_full_while_nothing_was_measured() {
        assert_eq!(choose(None, 1.25, false), Look { size: Size::Full, solid: false });
        assert_eq!(choose(None, 1.25, true), Look { size: Size::Full, solid: false });
    }

    #[test]
    fn a_hovered_widget_shows_full_over_what_is_there() {
        let full_over = Look { size: Size::Full, solid: true };
        for free in [0, 44, 126, 199] {
            assert_eq!(choose(Some(free), 1.0, true), full_over, "{free}");
        }
        assert_eq!(choose(Some(200), 1.0, true), Look { size: Size::Full, solid: false });
    }

    #[test]
    fn measures_from_the_last_button_to_the_tray_whatever_the_order() {
        // The tray's own icons are buttons too, the first one a pixel left of the tray.
        let buttons = [button(2203, 40), button(1994, 195), button(0, 69), button(2448, 97)];
        assert_eq!(room(&buttons, 2204), Some(Room { free: 15, inset: 0 }));
    }

    #[test]
    fn counts_a_button_over_the_tray_as_leaving_no_room() {
        assert_eq!(room(&[button(1800, 420)], 2204), Some(Room { free: -16, inset: 0 }));
    }

    #[test]
    fn leaves_the_widgets_button_beside_the_tray_to_it() {
        let buttons = [button(0, 69), widgets(2044, 160), button(500, 200)];
        assert_eq!(room(&buttons, 2204), Some(Room { free: 1344, inset: 160 }));
    }

    #[test]
    fn a_widgets_button_at_the_far_left_is_a_button_like_the_others() {
        let buttons = [widgets(0, 160), button(900, 69), button(969, 200)];
        assert_eq!(room(&buttons, 2204), Some(Room { free: 1035, inset: 0 }));
    }

    #[test]
    fn has_no_room_without_a_button_to_measure_from() {
        assert_eq!(room(&[], 2204), None);
        // Only the tray's, a hidden one, and the Widgets button alone.
        assert_eq!(room(&[button(2243, 40), button(0, 0)], 2204), None);
        assert_eq!(room(&[widgets(2044, 160)], 2204), None);
    }

    #[test]
    fn measures_only_a_taskbar_at_the_bottom() {
        let rect = |left, top, right, bottom| RECT { left, top, right, bottom };
        assert!(at_bottom(&rect(0, 1380, 2560, 1440)));
        assert!(at_bottom(&rect(0, 1438, 2560, 1498)), "hidden");
        assert!(!at_bottom(&rect(0, 0, 2560, 60)), "top");
        assert!(!at_bottom(&rect(0, -58, 2560, 2)), "hidden at the top");
        assert!(!at_bottom(&rect(0, 0, 90, 1440)), "left");
        assert!(!at_bottom(&rect(2470, 0, 2560, 1440)), "right");
    }

    #[test]
    fn a_failed_read_keeps_the_last_room_and_logs_a_new_error_once() {
        let measured = Room { free: 300, inset: 0 };
        let mut last = None;
        let mut failure = None;
        let fail = |error: &str| Err(error.to_string());

        assert_eq!(
            keep(&mut last, &mut failure, fail("no answer")),
            Some("measure: no answer".to_string())
        );
        assert_eq!(last, None);
        assert_eq!(keep(&mut last, &mut failure, fail("no answer")), None);

        assert!(keep(&mut last, &mut failure, Ok(measured)).is_some(), "readable again");
        assert_eq!(keep(&mut last, &mut failure, Ok(measured)), None);

        assert!(keep(&mut last, &mut failure, fail("no button")).is_some());
        assert!(keep(&mut last, &mut failure, fail("no answer")).is_some());
        assert_eq!(last, Some(measured));
    }
}
