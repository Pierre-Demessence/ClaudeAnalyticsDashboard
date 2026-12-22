//! Where the widget's SVGs come from, one per size and the floating card's frame:
//! embedded in the exe, or, in a debug build, read from the file again at every redraw,
//! so saving it redraws the widget.

use std::time::SystemTime;

use crate::render::Size;

pub const CARD: &str = include_str!("../widget-card.svg");

pub const fn embedded(size: Size) -> &'static str {
    match size {
        Size::Full => include_str!("../widget.svg"),
        Size::Compact => include_str!("../widget-compact.svg"),
        Size::Percent => include_str!("../widget-percent.svg"),
    }
}

#[cfg(debug_assertions)]
const CARD_FILE: &str = "widget-card.svg";

#[cfg(debug_assertions)]
fn name(size: Size) -> &'static str {
    match size {
        Size::Full => "widget.svg",
        Size::Compact => "widget-compact.svg",
        Size::Percent => "widget-percent.svg",
    }
}

#[cfg(debug_assertions)]
fn file(name: &str) -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(name)
}

#[cfg(debug_assertions)]
pub fn current(size: Size) -> String {
    std::fs::read_to_string(file(name(size))).unwrap_or_else(|_| embedded(size).to_string())
}

#[cfg(debug_assertions)]
pub fn current_card() -> String {
    std::fs::read_to_string(file(CARD_FILE)).unwrap_or_else(|_| CARD.to_string())
}

/// When the last of the files was saved.
#[cfg(debug_assertions)]
pub fn modified() -> Option<SystemTime> {
    Size::ALL
        .into_iter()
        .map(name)
        .chain([CARD_FILE])
        .filter_map(|name| std::fs::metadata(file(name)).and_then(|meta| meta.modified()).ok())
        .max()
}

#[cfg(not(debug_assertions))]
pub fn current(size: Size) -> String {
    embedded(size).to_string()
}

#[cfg(not(debug_assertions))]
pub fn current_card() -> String {
    CARD.to_string()
}

#[cfg(not(debug_assertions))]
pub fn modified() -> Option<SystemTime> {
    None
}
