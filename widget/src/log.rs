//! The widget's log. A release build has no console, so each problem is also
//! appended to `widget.log` in the install folder, local time first. When the file
//! passes `MAX_SIZE` it becomes `widget.log.old`, so the two files hold about twice that.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use windows::Win32::System::SystemInformation::GetLocalTime;

/// The folder `install.ps1` copies the widget to, writable without elevation wherever
/// a downloaded exe was put.
const DIR: &str = "Claude Analytics Dashboard Widget";
const MAX_SIZE: u64 = 256 * 1024;
/// The poll thread and the window thread both write: one line at a time.
static WRITING: Mutex<()> = Mutex::new(());

/// Prints `message` and appends it to the log. A log that cannot be written is skipped.
/// A debug build has its console, and keeps out of the installed widget's log.
pub fn line(message: &str) {
    eprintln!("{message}");
    if cfg!(debug_assertions) {
        return;
    }
    let Some(folder) = std::env::var_os("LOCALAPPDATA") else { return };
    let path = PathBuf::from(folder).join(DIR).join("widget.log");
    let _writing = WRITING.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let _ = append(&path, &format!("{} {message}\n", now()), MAX_SIZE);
}

fn now() -> String {
    let time = unsafe { GetLocalTime() };
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
        time.wYear, time.wMonth, time.wDay, time.wHour, time.wMinute, time.wSecond
    )
}

fn append(path: &Path, line: &str, max_size: u64) -> io::Result<()> {
    if fs::metadata(path).is_ok_and(|meta| meta.len() >= max_size) {
        // A locked `.old` (open in an editor) must not stop the log: it grows past the
        // cap until a later rename succeeds.
        let _ = fs::rename(path, path.with_extension("log.old"));
    }
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    OpenOptions::new().create(true).append(true).open(path)?.write_all(line.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("cca-widget-log-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        folder
    }

    #[test]
    fn creates_the_folder_and_appends_lines() {
        let folder = temp_folder("append");
        let path = folder.join("widget.log");
        append(&path, "one\n", 1024).unwrap();
        append(&path, "two\n", 1024).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "one\ntwo\n");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_full_log_becomes_the_old_one_replacing_the_previous() {
        let folder = temp_folder("rotate");
        let path = folder.join("widget.log");
        append(&path, "first\n", 4).unwrap();
        append(&path, "second\n", 4).unwrap();
        append(&path, "third\n", 4).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "third\n");
        assert_eq!(fs::read_to_string(folder.join("widget.log.old")).unwrap(), "second\n");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn a_failed_rotation_still_appends() {
        let folder = temp_folder("stuck");
        let path = folder.join("widget.log");
        append(&path, "first\n", 4).unwrap();
        fs::create_dir(folder.join("widget.log.old")).unwrap();
        append(&path, "second\n", 4).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "first\nsecond\n");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn the_time_is_local_and_sortable() {
        let time = now();
        assert_eq!(time.len(), "2026-12-01 14:03:22".len());
        assert_eq!((&time[4..5], &time[10..11], &time[13..14]), ("-", " ", ":"));
    }
}
