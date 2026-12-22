//! Where the widget's SVGs come from, one per size: embedded in the exe, or, in a
//! debug build, read from the file again at every redraw, so saving it redraws the
//! widget.

use std::time::SystemTime;

use crate::render::Size;

pub const fn embedded(size: Size) -> &'static str {
    match size {
        Size::Full => include_str!("../widget.svg"),
        Size::Compact => include_str!("../widget-compact.svg"),
        Size::Percent => include_str!("../widget-percent.svg"),
    }
}

#[cfg(debug_assertions)]
fn file(size: Size) -> std::path::PathBuf {
    let name = match size {
        Size::Full => "widget.svg",
        Size::Compact => "widget-compact.svg",
        Size::Percent => "widget-percent.svg",
    };
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(name)
}

#[cfg(debug_assertions)]
pub fn current(size: Size) -> String {
    std::fs::read_to_string(file(size)).unwrap_or_else(|_| embedded(size).to_string())
}

/// When the last of the files was saved.
#[cfg(debug_assertions)]
pub fn modified() -> Option<SystemTime> {
    Size::ALL
        .into_iter()
        .filter_map(|size| std::fs::metadata(file(size)).and_then(|meta| meta.modified()).ok())
        .max()
}

#[cfg(not(debug_assertions))]
pub fn current(size: Size) -> String {
    embedded(size).to_string()
}

#[cfg(not(debug_assertions))]
pub fn modified() -> Option<SystemTime> {
    None
}
