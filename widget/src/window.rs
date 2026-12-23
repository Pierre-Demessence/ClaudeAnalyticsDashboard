//! The widget's window: a layered window whose pixels come from `render`, docked in
//! the taskbar or floating as a card. The pointer drags the card, and drags the widget
//! from one to the other.
//!
//! As a child of the taskbar it gets real mouse messages, and being on top of
//! the taskbar, its right click never reaches the taskbar's own menu.
//!
//! The docked widget and the card on top are tool windows, which Windows keeps out of
//! the taskbar and Alt+Tab. With "Always on top" off, the card is an ordinary window
//! that a hidden one owns: listed in Alt+Tab, without a taskbar button.

use std::mem;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject,
    AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION,
    DIB_RGB_COLORS, HGDIOBJ,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::SystemServices::MK_LBUTTON;
use windows::Win32::UI::Controls::{WM_MOUSEHOVER, WM_MOUSELEAVE};
use windows::Win32::UI::HiDpi::{GetDpiForWindow, GetSystemMetricsForDpi};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    ReleaseCapture, SetCapture, TrackMouseEvent, TME_HOVER, TME_LEAVE, TRACKMOUSEEVENT,
};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow,
    FindWindowW, GetCursorPos, GetWindow, GetWindowRect, IsWindowVisible, LoadCursorW, LoadIconW,
    PostMessageW, PostQuitMessage, RegisterClassW, SetCursor, SetForegroundWindow, SetWindowTextW,
    ShowWindow, TrackPopupMenu, UpdateLayeredWindow, GW_OWNER, IDC_ARROW, IDC_HAND,
    MA_NOACTIVATE, MF_CHECKED, MF_SEPARATOR, MF_STRING, SM_CXDRAG,
    SM_CYDRAG, SW_HIDE, SW_SHOWNOACTIVATE, SW_SHOWNORMAL, TPM_BOTTOMALIGN, TPM_RETURNCMD,
    TPM_RIGHTBUTTON, ULW_ALPHA, WM_CAPTURECHANGED, WM_CLOSE, WM_DPICHANGED, WM_LBUTTONDOWN,
    WM_LBUTTONUP, WM_MOUSEACTIVATE, WM_MOUSEMOVE, WM_NULL, WM_RBUTTONUP, WM_SETCURSOR,
    WINDOW_EX_STYLE, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    WS_POPUP,
};

use crate::measure::Look;
use crate::render::{self, card, Frame, Size};
use crate::view::{self, State};
use crate::{autostart, dock, fetch, float, source, template, theme};
use crate::{WM_FLOAT, WM_LIFT, WM_MOVED, WM_ON_TOP, WM_PLACE, WM_REFRESH};

/// `float` passes over this class when it looks for a full screen window, and a second
/// launch finds the card by it.
const CLASS: PCWSTR = w!("ClaudeCodeAnalyticsWidget");
/// The hidden window that owns the card when it is an ordinary one.
const OWNER_CLASS: PCWSTR = w!("ClaudeCodeAnalyticsWidgetOwner");
/// The exe's icon in `app.rc`.
const ICON: u16 = 1;
/// The window's title until a redraw sets the usage sentence. The ordinary card keeps
/// it, since Alt+Tab shows it.
const TITLE: PCWSTR = w!("Claude Analytics Dashboard Widget");

const MENU_OPEN: usize = 1;
const MENU_AUTOSTART: usize = 2;
const MENU_QUIT: usize = 3;
const MENU_FLOAT: usize = 4;
const MENU_ON_TOP: usize = 5;

/// How long the pointer rests on the widget before it shows everything.
const HOVER_AFTER_MS: u32 = 300;

static HOVERED: AtomicBool = AtomicBool::new(false);
/// What `create` last made: the floating card, else the docked widget.
static FLOATING: AtomicBool = AtomicBool::new(false);
/// Whether that card has "Always on top" off.
static ORDINARY: AtomicBool = AtomicBool::new(false);
/// The press on the widget that has not been released yet.
static PRESS: Mutex<Option<Press>> = Mutex::new(None);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Press {
    /// The window it moves, as a number since a handle cannot be shared: the one pressed,
    /// or the card that replaced it.
    window: isize,
    /// Where the pointer was.
    at: POINT,
    /// From the widget's middle to the pointer, in logical pixels.
    grab: (f32, f32),
    /// The card's middle, where it is dragged to.
    center: POINT,
    dragging: bool,
}

/// How the window is drawn.
#[derive(Clone, Copy)]
pub enum Shape {
    Docked(Look),
    Card,
}

fn is_card() -> bool {
    FLOATING.load(Ordering::Relaxed)
}

/// Whether the card is on top of the other windows; so is the docked widget, which its
/// taskbar keeps there.
fn is_on_top() -> bool {
    !ORDINARY.load(Ordering::Relaxed)
}

/// Whether the button is held on the widget: the card goes where the pointer drags it.
pub fn is_pressed() -> bool {
    PRESS.lock().unwrap().is_some()
}

/// Whether the pointer rested on the widget and has not left it since.
pub fn is_hovered() -> bool {
    HOVERED.load(Ordering::Relaxed)
}

pub fn register() -> Result<(), String> {
    unsafe {
        let instance = GetModuleHandleW(None).map_err(|e| e.to_string())?;
        // Alt+Tab shows it; a build without it gets Windows' blank one.
        let id = PCWSTR(std::ptr::without_provenance(ICON.into()));
        let icon = LoadIconW(Some(instance.into()), id).unwrap_or_default();
        for name in [CLASS, OWNER_CLASS] {
            let class = WNDCLASSW {
                lpfnWndProc: Some(procedure),
                hInstance: instance.into(),
                hIcon: icon,
                lpszClassName: name,
                ..Default::default()
            };
            if RegisterClassW(&class) == 0 {
                return Err("cannot register the window class".to_string());
            }
        }
    }
    Ok(())
}

fn new_window(class: PCWSTR, ex_style: WINDOW_EX_STYLE, owner: Option<HWND>) -> Result<HWND, String> {
    unsafe {
        let instance = GetModuleHandleW(None).map_err(|e| e.to_string())?;
        CreateWindowExW(
            ex_style,
            class,
            TITLE,
            WS_POPUP,
            0,
            0,
            10,
            10,
            owner,
            None,
            Some(instance.into()),
            None,
        )
        .map_err(|e| e.to_string())
    }
}

/// Created hidden and unparented: `dock` places it in the taskbar, or `float` on the
/// screen, and `redraw` shows it once it has pixels, so it never flashes on the
/// desktop, and an Explorer that is not running just delays the docked one. `on_top`
/// is the card's setting: the docked widget ignores it.
pub fn create(floating: bool, on_top: bool) -> Result<HWND, String> {
    // A window that went with its taskbar never reports that the pointer left it.
    HOVERED.store(false, Ordering::Relaxed);
    FLOATING.store(floating, Ordering::Relaxed);
    ORDINARY.store(floating && !on_top, Ordering::Relaxed);
    *PRESS.lock().unwrap() = None;
    if is_on_top() {
        let topmost = if floating { WS_EX_TOPMOST } else { Default::default() };
        let ex_style = WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | topmost;
        return new_window(CLASS, ex_style, None);
    }
    // The owner keeps the card out of the taskbar and in Alt+Tab. Removing its button
    // with `ITaskbarList::DeleteTab` would take it out of Alt+Tab too.
    let owner = new_window(OWNER_CLASS, Default::default(), None)?;
    new_window(CLASS, WS_EX_LAYERED, Some(owner)).inspect_err(|_| destroy(owner))
}

/// Destroys the window, with its owner for a card that has one.
pub fn destroy(hwnd: HWND) {
    unsafe {
        let window = GetWindow(hwnd, GW_OWNER).unwrap_or(hwnd);
        let _ = DestroyWindow(window);
    }
}

/// Brings the window to the front, which Windows allows the process the user last used.
pub fn raise(hwnd: HWND) {
    let _ = unsafe { SetForegroundWindow(hwnd) };
}

/// What a second launch does: the card already running comes to the front. A docked
/// widget is a child of the taskbar, which this search does not see.
pub fn raise_running_card() {
    let Ok(hwnd) = (unsafe { FindWindowW(CLASS, None) }) else { return };
    // Not a card a full screen window hides: the keyboard would go to a window nobody sees.
    if unsafe { IsWindowVisible(hwnd) }.as_bool() {
        raise(hwnd);
    }
}

/// Asks the main loop for what the window cannot do to itself.
fn post(message: u32, wparam: isize, lparam: isize) {
    // No window: the message goes to this thread's queue.
    let _ = unsafe { PostMessageW(None, message, WPARAM(wparam as usize), LPARAM(lparam)) };
}

/// Asks for `WM_MOUSEHOVER` once the pointer rests, and for `WM_MOUSELEAVE`. Asked at
/// each move, so the rest counts from the last one.
fn track_pointer(hwnd: HWND) {
    let mut event = TRACKMOUSEEVENT {
        cbSize: mem::size_of::<TRACKMOUSEEVENT>() as u32,
        dwFlags: TME_HOVER | TME_LEAVE,
        hwndTrack: hwnd,
        dwHoverTime: HOVER_AFTER_MS,
    };
    if let Err(error) = unsafe { TrackMouseEvent(&mut event) } {
        eprintln!("cannot follow the pointer: {error}");
    }
}

fn cursor() -> POINT {
    let mut point = POINT::default();
    let _ = unsafe { GetCursorPos(&mut point) };
    point
}

/// Whether the pointer is on the card itself, not on the room of its shadow.
fn on_body(hwnd: HWND) -> bool {
    dock::rect_of(hwnd).is_ok_and(|window| float::contains(&float::body(&window), cursor()))
}

/// Whether the pointer is on the taskbar the widget docks in.
fn on_taskbar() -> bool {
    dock::taskbar().is_ok_and(|taskbar| float::contains(&taskbar.rect, cursor()))
}

/// Starts a press on the widget; one on the card's shadow is nobody's.
fn press(hwnd: HWND) {
    let Ok(window) = dock::rect_of(hwnd) else { return };
    let (body, scale) = if is_card() {
        (float::body(&window), (window.right - window.left) as f32 / card::WIDTH)
    } else {
        (window, dock::scale().unwrap_or(1.0))
    };
    let at = cursor();
    if !float::contains(&body, at) {
        return;
    }
    let center = POINT {
        x: (body.left + body.right) / 2,
        y: (body.top + body.bottom) / 2,
    };
    let grab = ((at.x - center.x) as f32 / scale, (at.y - center.y) as f32 / scale);
    *PRESS.lock().unwrap() = Some(Press { window: hwnd.0 as isize, at, grab, center, dragging: false });
    unsafe { SetCapture(hwnd) };
}

/// Moves the card with the pointer, once that has gone Windows' drag distance. The
/// docked widget stays in its place until the pointer leaves the taskbar.
fn drag() {
    // A copy, not the lock: moving the window sends messages back to this procedure.
    let Some(mut press) = *PRESS.lock().unwrap() else { return };
    let hwnd = HWND(press.window as *mut _);
    let to = cursor();
    if !press.dragging {
        let distance = unsafe {
            let dpi = GetDpiForWindow(hwnd);
            (GetSystemMetricsForDpi(SM_CXDRAG, dpi), GetSystemMetricsForDpi(SM_CYDRAG, dpi))
        };
        if !float::is_drag(press.at, to, distance) {
            return;
        }
        press.dragging = true;
        *PRESS.lock().unwrap() = Some(press);
    }
    if !is_card() && on_taskbar() {
        return;
    }
    let Some((center, scale)) = float::dragged(to, press.grab, &float::monitors()) else { return };
    press.center = center;
    *PRESS.lock().unwrap() = Some(press);
    if !is_card() {
        post(WM_LIFT, center.x as isize, center.y as isize);
        return;
    }

    let target = float::window_at(center, scale);
    let resized = dock::rect_of(hwnd).is_ok_and(|now| now.right - now.left != target.right - target.left);
    // On top while it is held, whatever the setting: the drop puts it back.
    match float::put(hwnd, target, true) {
        // Another monitor's scale: drawn again at its size.
        Ok(_) if resized => post(WM_REFRESH, 0, 0),
        Ok(_) => {}
        Err(error) => crate::log::line(&format!("cannot move the card: {error}")),
    }
}

/// What the end of a press asks the main loop for: a card dropped on the taskbar docks,
/// and one dropped elsewhere has its place saved.
fn dropped(press: &Press, card: bool, on_taskbar: bool) -> Option<(u32, isize, isize)> {
    if !press.dragging || !card {
        None
    } else if on_taskbar {
        Some((WM_FLOAT, 0, 0))
    } else {
        Some((WM_MOVED, press.center.x as isize, press.center.y as isize))
    }
}

/// Ends the press; returns what it was.
fn release() -> Option<Press> {
    let press = take_press()?;
    if let Some((message, wparam, lparam)) = dropped(&press, is_card(), on_taskbar()) {
        post(message, wparam, lparam);
    }
    Some(press)
}

/// Takes the press off the window that is about to be replaced, for `hold`.
pub fn take_press() -> Option<Press> {
    PRESS.lock().unwrap().take()
}

/// Makes `press`, begun on the `docked` widget, drag `card`. The docked window keeps the
/// capture, unseen, and must live until the release: without the window that was pressed,
/// Windows gives the pointer to whatever is under it.
pub fn hold(card: HWND, docked: HWND, press: Press) {
    *PRESS.lock().unwrap() = Some(Press { window: card.0 as isize, ..press });
    if let Err(error) = blank(docked) {
        crate::log::line(&format!("cannot clear the taskbar's widget: {error}"));
    }
}

fn blank(hwnd: HWND) -> Result<(), String> {
    let rect = dock::rect_of(hwnd)?;
    let (width, height) = ((rect.right - rect.left) as u32, (rect.bottom - rect.top) as u32);
    let bgra = vec![0; (width * height * 4) as usize];
    present(hwnd, &Frame { width, height, bgra })
}

fn open_dashboard() {
    let wide: Vec<u16> = fetch::dashboard_url().encode_utf16().chain(Some(0)).collect();
    // A value over 32 means success; there is nothing to do about a failure here.
    unsafe {
        ShellExecuteW(None, w!("open"), PCWSTR(wide.as_ptr()), None, None, SW_SHOWNORMAL);
    }
}

/// Right-click menu of the readout; there is no tray icon.
fn show_menu(hwnd: HWND) {
    unsafe {
        let Ok(menu) = CreatePopupMenu() else { return };
        let autostart = autostart::is_enabled();
        let floating = is_card();
        let _ = AppendMenuW(menu, MF_STRING, MENU_OPEN, w!("Open the dashboard"));
        let _ = AppendMenuW(
            menu,
            MF_STRING,
            MENU_FLOAT,
            if floating { w!("Back to the taskbar") } else { w!("Move out of the taskbar") },
        );
        let on_top = is_on_top();
        if floating {
            let _ = AppendMenuW(
                menu,
                MF_STRING | if on_top { MF_CHECKED } else { Default::default() },
                MENU_ON_TOP,
                w!("Always on top"),
            );
        }
        let _ = AppendMenuW(
            menu,
            MF_STRING | if autostart { MF_CHECKED } else { Default::default() },
            MENU_AUTOSTART,
            w!("Start with Windows"),
        );
        let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
        let _ = AppendMenuW(menu, MF_STRING, MENU_QUIT, w!("Quit"));

        let point = cursor();
        // A menu closes at once unless its owner is the foreground window, and a
        // click outside dismisses it only after the `WM_NULL` below.
        let _ = SetForegroundWindow(hwnd);
        let chosen = TrackPopupMenu(
            menu,
            TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_BOTTOMALIGN,
            point.x,
            point.y,
            None,
            hwnd,
            None,
        );
        let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
        let _ = DestroyMenu(menu);

        match chosen.0 as usize {
            MENU_OPEN => open_dashboard(),
            MENU_FLOAT => post(WM_FLOAT, isize::from(!floating), 0),
            MENU_ON_TOP => post(WM_ON_TOP, isize::from(!on_top), 0),
            MENU_AUTOSTART => {
                if let Err(error) = autostart::set(!autostart) {
                    crate::log::line(&format!("cannot change the autostart: {error}"));
                }
            }
            MENU_QUIT => PostQuitMessage(0),
            _ => {}
        }
    }
}

unsafe extern "system" fn procedure(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match message {
        WM_LBUTTONDOWN => {
            press(hwnd);
            LRESULT(0)
        }
        WM_LBUTTONUP => {
            // A flick can end before its last move was told.
            drag();
            if let Some(press) = release() {
                // After the press is taken: this sends `WM_CAPTURECHANGED` at once.
                let _ = unsafe { ReleaseCapture() };
                if !press.dragging {
                    open_dashboard();
                }
            }
            LRESULT(0)
        }
        WM_CAPTURECHANGED => {
            release();
            LRESULT(0)
        }
        // Not on the card's shadow, and not while the widget is held: the menu's loop would
        // drop the message saving the card's place.
        WM_RBUTTONUP if !is_pressed() && (!is_card() || on_body(hwnd)) => {
            show_menu(hwnd);
            // The menu's own loop drops the thread's messages, one asking to place included.
            post(WM_PLACE, 0, 0);
            LRESULT(0)
        }
        // Else Windows passes it on to the taskbar, which opens its own menu.
        WM_RBUTTONUP if is_pressed() => LRESULT(0),
        WM_MOUSEMOVE => {
            if is_pressed() {
                if wparam.0 as u32 & MK_LBUTTON.0 == 0 {
                    // Released where no window of ours was told.
                    release();
                    let _ = unsafe { ReleaseCapture() };
                } else {
                    drag();
                }
            } else if !is_card() && !is_hovered() {
                track_pointer(hwnd);
            }
            LRESULT(0)
        }
        WM_MOUSEHOVER => {
            HOVERED.store(true, Ordering::Relaxed);
            post(WM_PLACE, 0, 0);
            LRESULT(0)
        }
        WM_MOUSELEAVE => {
            if HOVERED.swap(false, Ordering::Relaxed) {
                post(WM_PLACE, 0, 0);
            }
            LRESULT(0)
        }
        WM_SETCURSOR => {
            // The arrow over the card's shadow, where a click does nothing.
            let id = if is_card() && !on_body(hwnd) { IDC_ARROW } else { IDC_HAND };
            if let Ok(shape) = unsafe { LoadCursorW(None, id) } {
                unsafe { SetCursor(Some(shape)) };
            }
            LRESULT(1)
        }
        // Closing the card (Alt+F4) docks it again: only "Quit" ends the widget.
        WM_CLOSE if is_card() => {
            post(WM_FLOAT, 0, 0);
            LRESULT(0)
        }
        // The card is sized by `float`, for the monitor its middle is on.
        WM_DPICHANGED => LRESULT(0),
        // A click raises the card only when it is not on top, and not on its shadow.
        WM_MOUSEACTIVATE if is_on_top() || !on_body(hwnd) => LRESULT(MA_NOACTIVATE as isize),
        _ => unsafe { DefWindowProcW(hwnd, message, wparam, lparam) },
    }
}

pub fn hide(hwnd: HWND) {
    let _ = unsafe { ShowWindow(hwnd, SW_HIDE) };
}

/// Shows `frame` as the window's content, with its own transparency.
fn present(hwnd: HWND, frame: &Frame) -> Result<(), String> {
    let (width, height) = (frame.width as i32, frame.height as i32);
    unsafe {
        let screen = GetDC(None);
        let memory = CreateCompatibleDC(Some(screen));
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                // Negative: rows run top to bottom, as `resvg` writes them.
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let bitmap = CreateDIBSection(Some(memory), &info, DIB_RGB_COLORS, &mut bits, None, 0);
        let result = match bitmap {
            Ok(bitmap) => {
                std::ptr::copy_nonoverlapping(frame.bgra.as_ptr(), bits as *mut u8, frame.bgra.len());
                let previous = SelectObject(memory, HGDIOBJ(bitmap.0));
                let size = SIZE { cx: width, cy: height };
                let origin = POINT::default();
                let blend = BLENDFUNCTION {
                    BlendOp: AC_SRC_OVER as u8,
                    BlendFlags: 0,
                    SourceConstantAlpha: 255,
                    AlphaFormat: AC_SRC_ALPHA as u8,
                };
                let shown = UpdateLayeredWindow(
                    hwnd,
                    Some(screen),
                    None,
                    Some(&size),
                    Some(memory),
                    Some(&origin),
                    COLORREF(0),
                    Some(&blend),
                    ULW_ALPHA,
                );
                SelectObject(memory, previous);
                let _ = DeleteObject(HGDIOBJ(bitmap.0));
                shown.map_err(|e| e.to_string())
            }
            Err(error) => Err(error.to_string()),
        };
        let _ = DeleteDC(memory);
        ReleaseDC(None, screen);
        result
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}

/// The last template of each size that rendered, kept for a debug build whose file is mid-edit.
static LAST_GOOD: Mutex<[Option<String>; Size::ALL.len()]> = Mutex::new([None, None, None]);

fn draw(readout: &view::Readout, dark: bool, shape: Shape, width: u32, height: u32) -> Result<Frame, String> {
    let size = match shape {
        Shape::Docked(look) => look.size,
        Shape::Card => Size::Full,
    };
    let template = source::current(size);
    let render = |svg: &str| match shape {
        Shape::Docked(look) => {
            let backdrop = look.solid.then(|| template::background(dark));
            render::render(&template::svg(svg, readout, dark), size, backdrop, width, height)
        }
        Shape::Card => {
            let frame = template::card(&source::current_card(), dark);
            render::render_card(&frame, &template::card_rows(svg, readout, dark), width, height)
        }
    };
    match render(&template) {
        Ok(frame) => {
            LAST_GOOD.lock().unwrap()[size as usize] = Some(template);
            Ok(frame)
        }
        Err(error) => {
            let good = LAST_GOOD.lock().unwrap()[size as usize].clone();
            match good {
                Some(good) if good != template => {
                    crate::log::line(&format!("{size:?} SVG: {error}; keeping the last good one"));
                    render(&good)
                }
                _ if template != source::embedded(size) => {
                    crate::log::line(&format!("{size:?} SVG: {error}; using the embedded one"));
                    render(source::embedded(size))
                }
                _ => Err(error),
            }
        }
    }
}

/// Draws the state in `shape`, at the window's current size, and shows the window.
pub fn redraw(hwnd: HWND, state: &State, shape: Shape) {
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut rect) }.is_err() {
        return;
    }
    let (width, height) = ((rect.right - rect.left) as u32, (rect.bottom - rect.top) as u32);
    let readout = view::readout(state, now_ms());
    match draw(&readout, theme::is_dark(), shape, width, height) {
        Ok(frame) => {
            if let Err(error) = present(hwnd, &frame) {
                crate::log::line(&format!("cannot show the widget: {error}"));
                return;
            }
            let text: Vec<u16> = view::describe(&readout).encode_utf16().chain(Some(0)).collect();
            unsafe {
                if is_on_top() {
                    let _ = SetWindowTextW(hwnd, PCWSTR(text.as_ptr()));
                }
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            }
        }
        Err(error) => crate::log::line(&format!("cannot draw the widget: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use windows::Win32::UI::Input::KeyboardAndMouse::GetCapture;
    use windows::Win32::UI::WindowsAndMessaging::{GetWindowLongW, GWL_EXSTYLE};

    use super::*;
    use crate::dock;

    /// The tests that create windows share the statics above.
    static WINDOWS: Mutex<()> = Mutex::new(());

    fn dragged_to(x: i32, y: i32) -> Press {
        Press {
            window: 0,
            at: POINT { x: 0, y: 0 },
            grab: (0.0, 0.0),
            center: POINT { x, y },
            dragging: true,
        }
    }

    #[test]
    fn a_card_dropped_on_the_taskbar_docks_and_elsewhere_keeps_its_place() {
        let press = dragged_to(-300, 40);
        assert_eq!(dropped(&press, true, true), Some((WM_FLOAT, 0, 0)));
        assert_eq!(dropped(&press, true, false), Some((WM_MOVED, -300, 40)));
        // Docked, a drag that never left the taskbar changes nothing.
        assert_eq!(dropped(&press, false, true), None);
        // A click on a card that overlaps the taskbar leaves it there.
        assert_eq!(dropped(&Press { dragging: false, ..press }, true, true), None);
    }

    /// Creates hidden windows only.
    #[test]
    fn a_card_off_the_top_leaves_the_top_a_drag_gave_it() {
        let _windows = WINDOWS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let _ = register();
        let card = create(true, false).unwrap();
        let place = RECT { left: 0, top: 0, right: 20, bottom: 20 };
        let topmost = || unsafe { GetWindowLongW(card, GWL_EXSTYLE) } as u32 & WS_EX_TOPMOST.0 != 0;
        float::put(card, place, true).unwrap();
        assert!(topmost());
        float::put(card, place, false).unwrap();
        assert!(!topmost());
        destroy(card);
    }

    /// Creates hidden windows only.
    #[test]
    fn a_drag_moves_the_card_that_replaces_the_docked_widget() {
        let _windows = WINDOWS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        // Fails when the other test registered the classes first.
        let _ = register();
        let docked = create(false, true).unwrap();
        unsafe { SetCapture(docked) };
        let card = create(true, true).unwrap();
        hold(card, docked, dragged_to(300, 40));
        assert_eq!(unsafe { GetCapture() }, docked);
        assert_eq!(take_press(), Some(Press { window: card.0 as isize, ..dragged_to(300, 40) }));
        destroy(docked);
        destroy(card);
    }

    /// Creates hidden windows only.
    #[test]
    fn only_a_card_off_the_top_is_an_ordinary_window_owned_by_a_hidden_one() {
        let _windows = WINDOWS.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        // Fails when the other test registered the classes first.
        let _ = register();
        let kept_out = (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE).0;
        for (floating, on_top) in [(false, true), (false, false), (true, true), (true, false)] {
            let case = format!("floating {floating}, on top {on_top}");
            let hwnd = create(floating, on_top).unwrap();
            let ex_style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32;
            let owner = unsafe { GetWindow(hwnd, GW_OWNER) }.ok();
            let ordinary = floating && !on_top;
            assert_eq!(ex_style & kept_out, if ordinary { 0 } else { kept_out }, "{case}");
            assert_eq!(ex_style & WS_EX_TOPMOST.0 != 0, floating && on_top, "{case}");
            assert_eq!(owner.is_some(), ordinary, "{case}");
            destroy(hwnd);
            assert!(!dock::is_alive(hwnd), "{case}");
            assert!(owner.is_none_or(|owner| !dock::is_alive(owner)), "{case}");
        }
    }
}
