//! The widget's own settings: whether it floats and where the card was left, values of
//! a key under `HKCU` that the widget creates.

use std::mem;

use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::POINT;
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegGetValueW, RegSetValueExW, HKEY, HKEY_CURRENT_USER,
    KEY_SET_VALUE, REG_DWORD, REG_OPTION_NON_VOLATILE, RRF_RT_REG_DWORD,
};

const KEY: PCWSTR = w!(r"Software\Claude Analytics Dashboard Widget");
const FLOATING: PCWSTR = w!("Floating");
const CARD_X: PCWSTR = w!("CardX");
const CARD_Y: PCWSTR = w!("CardY");

/// A missing or unreadable value means docked, and a card just above the taskbar.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Settings {
    pub floating: bool,
    /// The middle of the floating card, in screen pixels.
    pub card: Option<POINT>,
}

fn read(key: PCWSTR, name: PCWSTR) -> Option<u32> {
    let mut value = 0u32;
    let mut size = mem::size_of::<u32>() as u32;
    let result = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            key,
            name,
            RRF_RT_REG_DWORD,
            None,
            Some(&mut value as *mut u32 as *mut _),
            Some(&mut size),
        )
    };
    result.ok().is_ok().then_some(value)
}

fn write(key: PCWSTR, name: PCWSTR, value: u32) -> Result<(), String> {
    let mut opened = HKEY::default();
    unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            key,
            None,
            None,
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE,
            None,
            &mut opened,
            None,
        )
        .ok()
        .map_err(|e| e.to_string())?;
        let result = RegSetValueExW(opened, name, None, REG_DWORD, Some(&value.to_le_bytes()));
        let _ = RegCloseKey(opened);
        result.ok().map_err(|e| e.to_string())
    }
}

fn load_from(key: PCWSTR) -> Settings {
    // A coordinate is signed: a monitor left of or above the primary one is negative.
    let coordinate = |name| read(key, name).map(|value| value as i32);
    Settings {
        floating: read(key, FLOATING) == Some(1),
        card: coordinate(CARD_X)
            .zip(coordinate(CARD_Y))
            .map(|(x, y)| POINT { x, y }),
    }
}

fn floating_to(key: PCWSTR, floating: bool) -> Result<(), String> {
    write(key, FLOATING, u32::from(floating))
}

fn card_to(key: PCWSTR, center: POINT) -> Result<(), String> {
    write(key, CARD_X, center.x as u32)?;
    write(key, CARD_Y, center.y as u32)
}

pub fn load() -> Settings {
    load_from(KEY)
}

pub fn set_floating(floating: bool) -> Result<(), String> {
    floating_to(KEY, floating)
}

pub fn set_card(center: POINT) -> Result<(), String> {
    card_to(KEY, center)
}

#[cfg(test)]
mod tests {
    use windows::Win32::System::Registry::RegDeleteKeyW;

    use super::*;

    /// A key of the test's own, never the widget's, deleted when the test ends.
    struct Throwaway(Vec<u16>);

    impl Throwaway {
        fn new(name: &str) -> Self {
            let path = format!("Software\\cca-widget-test-{name}-{}", std::process::id());
            Self(path.encode_utf16().chain(Some(0)).collect())
        }

        fn key(&self) -> PCWSTR {
            PCWSTR(self.0.as_ptr())
        }
    }

    impl Drop for Throwaway {
        fn drop(&mut self) {
            let _ = unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, self.key()) };
        }
    }

    #[test]
    fn keeps_the_floating_card_and_its_place_in_a_key_it_creates() {
        let test = Throwaway::new("settings");
        assert_eq!(load_from(test.key()), Settings::default());
        floating_to(test.key(), true).unwrap();
        assert_eq!(load_from(test.key()), Settings { floating: true, card: None });
        card_to(test.key(), POINT { x: -1920, y: 40 }).unwrap();
        assert_eq!(
            load_from(test.key()),
            Settings { floating: true, card: Some(POINT { x: -1920, y: 40 }) }
        );
        floating_to(test.key(), false).unwrap();
        assert!(!load_from(test.key()).floating);
    }

    #[test]
    fn a_place_with_one_coordinate_is_none() {
        let test = Throwaway::new("half");
        write(test.key(), CARD_X, 12).unwrap();
        assert_eq!(load_from(test.key()).card, None);
    }
}
