// Hides the console window in release builds on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod autostart;
mod dock;
mod fetch;
mod float;
mod log;
mod measure;
mod render;
mod settings;
mod source;
mod template;
mod theme;
mod view;
mod window;

use std::sync::Mutex;
use std::thread;
use std::time::{Duration, SystemTime};

use windows::core::w;
use windows::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS, HWND, LPARAM, POINT, WPARAM};
use windows::Win32::System::Threading::{CreateMutexW, GetCurrentThreadId};
use windows::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, GetMessageW, PostThreadMessageW, SetTimer, TranslateMessage, MSG, WM_APP,
    WM_TIMER,
};

use measure::Look;
use render::Size;
use settings::Settings;
use view::State;
use window::Shape;

/// Posted to the main thread when the state or the theme changed: redraw.
pub const WM_REFRESH: u32 = WM_APP + 1;
/// Posted to the main thread when the free space was read or the pointer changed: place again.
pub const WM_PLACE: u32 = WM_APP + 2;
/// Posted to the main thread to float the widget (`wparam` 1) or to dock it (0).
pub const WM_FLOAT: u32 = WM_APP + 3;
/// Posted to the main thread when the card was dragged: its middle, `wparam` x and `lparam` y.
pub const WM_MOVED: u32 = WM_APP + 4;
/// Posted to the main thread to keep the card on top (`wparam` 1) or not (0).
pub const WM_ON_TOP: u32 = WM_APP + 5;
/// Posted to the main thread when the pointer drags the docked widget off the taskbar:
/// the middle of the card it becomes, `wparam` x and `lparam` y.
pub const WM_LIFT: u32 = WM_APP + 6;

const FETCH_EVERY: Duration = Duration::from_secs(60);
/// Follows the tray area, brings the window back after Explorer restarts, and keeps the
/// floating card on top, or hidden under a full screen window.
const WATCH_EVERY_MS: u32 = 3_000;
/// Redraws for the countdown of the resets.
const TICK_EVERY_MS: u32 = 30_000;
/// Debug builds only: looks for a saved SVG.
const RELOAD_EVERY_MS: u32 = 500;

static STATE: Mutex<State> = Mutex::new(State {
    offline: false,
    view: None,
});

struct App {
    /// Set once the window is placed: before that it has no place to draw in.
    placed: bool,
    /// The card is under a full screen window, and stays unshown.
    hidden: bool,
    hwnd: Option<HWND>,
    /// The docked window the card was dragged out of, kept until the button is released.
    pressed: Option<HWND>,
    /// What the window was last docked as: `redraw` draws that.
    look: Look,
    settings: Settings,
}

impl App {
    fn redraw(&self) {
        if let (Some(hwnd), true, false) = (self.hwnd, self.placed, self.hidden) {
            let state = STATE.lock().unwrap().clone();
            let shape = if self.settings.floating { Shape::Card } else { Shape::Docked(self.look) };
            window::redraw(hwnd, &state, shape);
        }
    }

    /// Creates the window if it is missing, then places it.
    fn watch(&mut self) {
        let alive = self.hwnd.is_some_and(dock::is_alive);
        if !alive {
            if let Some(hwnd) = self.hwnd.take() {
                log::line("watch: the window is gone, recreating it");
                window::destroy(hwnd);
            }
            self.placed = false;
            self.hidden = false;
            match window::create(self.settings.floating, self.settings.on_top) {
                Ok(hwnd) => self.hwnd = Some(hwnd),
                Err(error) => {
                    log::line(&format!("watch: cannot create the window: {error}"));
                    return;
                }
            }
        }
        self.place();
    }

    fn place(&mut self) {
        if !window::is_pressed() {
            if let Some(pressed) = self.pressed.take() {
                window::destroy(pressed);
            }
        }
        let Some(hwnd) = self.hwnd else { return };
        if self.settings.floating {
            self.float(hwnd);
        } else {
            self.dock(hwnd);
        }
    }

    /// Docks the window at the size that fits, and redraws when it moved or looks different.
    fn dock(&mut self, hwnd: HWND) {
        let room = measure::last();
        let docked = dock::scale().and_then(|scale| {
            let look = measure::choose(room.map(|room| room.free), scale, window::is_hovered());
            let inset = room.map_or(0, |room| room.inset);
            let moved = dock::dock(hwnd, look.size.pixels(scale), inset)?;
            Ok((moved, look))
        });
        match docked {
            Ok((moved, look)) => {
                let changed = moved || look != self.look || !self.placed;
                self.placed = true;
                self.look = look;
                if changed {
                    self.redraw();
                }
            }
            Err(error) => eprintln!("cannot dock yet: {error}"),
        }
    }

    /// Puts the card where it was left. On top, it hides under a full screen window; else
    /// such a window covers it like any other, and Alt+Tab still lists it.
    fn float(&mut self, hwnd: HWND) {
        if window::is_pressed() {
            return;
        }
        let monitors = float::monitors();
        let Some(center) = self.settings.card.or_else(above_widget) else { return };
        let Some((rect, monitor)) = float::placed(center, &monitors) else { return };
        if self.settings.on_top && float::is_full_screen(&float::front_windows(), monitor) {
            self.hidden = true;
            window::hide(hwnd);
            return;
        }
        match float::put(hwnd, rect, self.settings.on_top) {
            Ok(moved) => {
                let changed = moved || self.hidden || !self.placed;
                self.placed = true;
                self.hidden = false;
                if changed {
                    self.redraw();
                }
            }
            Err(error) => eprintln!("cannot place the card: {error}"),
        }
    }

    fn move_card(&mut self, center: POINT) {
        self.settings.card = Some(center);
        if let Err(error) = settings::set_card(center) {
            log::line(&format!("cannot save the card's place: {error}"));
        }
    }

    /// Switches between the docked widget and the card, each its own kind of window.
    fn set_floating(&mut self, floating: bool) {
        if floating == self.settings.floating {
            return;
        }
        self.save_floating(floating);
        if floating {
            match above_widget() {
                Some(center) => self.move_card(center),
                None => self.settings.card = None,
            }
        }
        self.replace_window();
    }

    fn save_floating(&mut self, floating: bool) {
        self.settings.floating = floating;
        if let Err(error) = settings::set_floating(floating) {
            log::line(&format!("cannot save whether the widget floats: {error}"));
        }
        measure::pause(floating);
    }

    /// Makes the docked widget the card, which the pointer goes on dragging unless the
    /// button is already up.
    fn lift(&mut self, center: POINT) {
        // Each move off the taskbar asks: the first one did it.
        if self.settings.floating {
            return;
        }
        let press = window::take_press();
        self.move_card(center);
        self.save_floating(true);
        let docked = self.hwnd.take();
        self.watch();
        self.pressed = docked;
        match (self.hwnd, docked, press) {
            // Raised at the drop: coming to the front would drop the capture.
            (Some(card), Some(docked), Some(press)) => {
                // Shown while it is held, over a full screen window too: the next move
                // places and draws it.
                self.placed = true;
                self.hidden = false;
                window::hold(card, docked, press);
            }
            _ => {
                self.place();
                self.raise_card();
            }
        }
    }

    /// Off the top, a card just made or dropped could be behind the window in use.
    fn raise_card(&self) {
        if let (Some(hwnd), true) = (self.hwnd, self.settings.floating && !self.settings.on_top) {
            window::raise(hwnd);
        }
    }

    /// The card's "Always on top": on and off are windows of different kinds.
    fn set_on_top(&mut self, on_top: bool) {
        if on_top == self.settings.on_top {
            return;
        }
        self.settings.on_top = on_top;
        if let Err(error) = settings::set_on_top(on_top) {
            log::line(&format!("cannot save whether the card stays on top: {error}"));
        }
        self.replace_window();
    }

    /// Makes the window the settings ask for, as chosen in the menu.
    fn replace_window(&mut self) {
        if let Some(hwnd) = self.hwnd.take() {
            window::destroy(hwnd);
        }
        self.watch();
        self.raise_card();
    }
}

/// The middle of a card just above the docked widget's place; none without a taskbar.
fn above_widget() -> Option<POINT> {
    let taskbar = dock::taskbar().ok()?;
    let scale = dock::scale().ok()?;
    let inset = measure::last().map_or(0, |room| room.inset);
    Some(float::above_taskbar(taskbar.tray.left - inset, taskbar.rect.top, scale))
}

/// The point a message carries, `wparam` x and `lparam` y.
fn point_of(message: &MSG) -> POINT {
    POINT {
        x: message.wParam.0 as isize as i32,
        y: message.lParam.0 as i32,
    }
}

/// Polls the dashboard; the result is shared through `STATE`.
fn poll(thread_id: u32) {
    // A dashboard down all weekend fails the same way every minute: logging only a new
    // error keeps the first one from being rotated out by its repeats.
    let mut last_error: Option<String> = None;
    thread::spawn(move || loop {
        match fetch::fetch() {
            Ok(view) => {
                {
                    let mut state = STATE.lock().unwrap();
                    state.view = Some(view);
                    state.offline = false;
                }
                if last_error.take().is_some() {
                    log::line(&format!("fetch: online again, {}", fetch::dashboard_url()));
                }
            }
            Err(error) => {
                STATE.lock().unwrap().offline = true;
                if last_error.as_ref() != Some(&error) {
                    log::line(&format!("fetch: {error}"));
                    last_error = Some(error);
                }
            }
        }
        let _ = unsafe { PostThreadMessageW(thread_id, WM_REFRESH, WPARAM(0), LPARAM(0)) };
        thread::sleep(FETCH_EVERY);
    });
}

fn main() {
    // A second launch brings the card to the front and exits, so there is one widget.
    let single_instance = unsafe { CreateMutexW(None, true, w!(r"Local\ClaudeCodeAnalyticsWidget")) };
    if single_instance.is_err() {
        return;
    }
    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        window::raise_running_card();
        return;
    }
    log::line(&format!("started, version {}", env!("CARGO_PKG_VERSION")));
    if let Err(error) = window::register() {
        log::line(&error);
        return;
    }

    let mut app = App {
        placed: false,
        hidden: false,
        hwnd: None,
        pressed: None,
        look: Look { size: Size::Full, solid: false },
        settings: settings::load(),
    };
    measure::pause(app.settings.floating);
    app.watch();

    // Thread timers have no window: the system picks their ids.
    let (watch_timer, tick_timer, reload_timer) = unsafe {
        (
            SetTimer(None, 0, WATCH_EVERY_MS, None),
            SetTimer(None, 0, TICK_EVERY_MS, None),
            if cfg!(debug_assertions) {
                SetTimer(None, 0, RELOAD_EVERY_MS, None)
            } else {
                0
            },
        )
    };
    let thread_id = unsafe { GetCurrentThreadId() };
    poll(thread_id);
    measure::watch(thread_id, WM_PLACE);
    theme::watch(thread_id, WM_REFRESH);

    let mut template_modified: Option<SystemTime> = source::modified();
    let mut message = MSG::default();
    while unsafe { GetMessageW(&mut message, None, 0, 0) }.0 > 0 {
        let on_thread = message.hwnd.0.is_null();
        if on_thread && message.message == WM_REFRESH {
            app.redraw();
        } else if on_thread && message.message == WM_PLACE {
            app.place();
        } else if on_thread && message.message == WM_FLOAT {
            app.set_floating(message.wParam.0 != 0);
        } else if on_thread && message.message == WM_ON_TOP {
            app.set_on_top(message.wParam.0 != 0);
        } else if on_thread && message.message == WM_LIFT {
            app.lift(point_of(&message));
        } else if on_thread && message.message == WM_MOVED {
            app.move_card(point_of(&message));
            app.place();
            app.raise_card();
        } else if on_thread && message.message == WM_TIMER {
            let id = message.wParam.0;
            if id == watch_timer {
                app.watch();
            } else if id == tick_timer {
                app.redraw();
            } else if id == reload_timer && reload_timer != 0 {
                let modified = source::modified();
                if modified != template_modified {
                    template_modified = modified;
                    app.redraw();
                }
            }
        } else {
            let _ = unsafe { TranslateMessage(&message) };
            unsafe { DispatchMessageW(&message) };
        }
    }
}
