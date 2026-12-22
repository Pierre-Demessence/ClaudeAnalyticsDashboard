//! Draws the widget's SVGs into the pixels of a layered window.
//!
//! `resvg` renders on the CPU, with real transparency and antialiased text, which
//! is what a layered window takes; no GPU, no webview.

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use resvg::{tiny_skia, usvg};

/// Which of the templates is drawn, the widest first.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Size {
    Full,
    Compact,
    Percent,
}

impl Size {
    pub const ALL: [Size; 3] = [Size::Full, Size::Compact, Size::Percent];

    /// Width of its template in logical pixels; the window is scaled by the display's DPI.
    pub const fn width(self) -> f32 {
        match self {
            Size::Full => 200.0,
            Size::Compact => 126.0,
            Size::Percent => 44.0,
        }
    }

    /// Width of the window at a DPI scale.
    pub fn pixels(self, scale: f32) -> i32 {
        (self.width() * scale).round() as i32
    }
}

/// Height of every template, in logical pixels.
pub const LOGICAL_HEIGHT: f32 = 48.0;

/// The floating card, in logical pixels: a body holding the Full template, in a window
/// with room for the body's shadow. `widget-card.svg` draws them at these places.
pub mod card {
    /// The Full template, 8 pixels of padding at the sides and a border of 1.
    pub const BODY_WIDTH: f32 = 218.0;
    /// The Full template, 2 pixels of padding above and below and a border of 1.
    pub const BODY_HEIGHT: f32 = 54.0;
    /// From the window's edges to the body; the right one is `LEFT` too.
    pub const LEFT: f32 = 14.0;
    pub const TOP: f32 = 10.0;
    /// The window; the shadow falls downwards, so there is more room below.
    pub const WIDTH: f32 = LEFT + BODY_WIDTH + LEFT;
    pub const HEIGHT: f32 = TOP + BODY_HEIGHT + 18.0;
    /// Where the template starts: inside the border and the padding.
    pub const ROWS: (f32, f32) = (LEFT + 9.0, TOP + 3.0);
}

/// Segoe UI Variable is the font of Windows 11; Segoe UI is older and always there.
const FONT_FILES: [&str; 3] = ["SegUIVar.ttf", "segoeui.ttf", "segoeuib.ttf"];

/// Premultiplied BGRA rows, top to bottom: what `UpdateLayeredWindow` takes.
pub struct Frame {
    pub bgra: Vec<u8>,
    pub height: u32,
    pub width: u32,
}

/// Only the fonts the templates name, instead of every font of the system: scanning
/// them all costs memory for a readout that uses two.
fn fonts() -> Arc<usvg::fontdb::Database> {
    static FONTS: OnceLock<Arc<usvg::fontdb::Database>> = OnceLock::new();
    FONTS
        .get_or_init(|| {
            let mut database = usvg::fontdb::Database::new();
            let windows = std::env::var_os("WINDIR").map_or_else(|| PathBuf::from(r"C:\Windows"), PathBuf::from);
            for file in FONT_FILES {
                if let Err(error) = database.load_font_file(windows.join("Fonts").join(file)) {
                    crate::log::line(&format!("cannot load the font {file}: {error}"));
                }
            }
            Arc::new(database)
        })
        .clone()
}

fn tree(svg: &str) -> Result<usvg::Tree, String> {
    let options = usvg::Options {
        fontdb: fonts(),
        ..usvg::Options::default()
    };
    usvg::Tree::from_str(svg, &options).map_err(|error| error.to_string())
}

/// `backdrop` is an opaque color behind the template; without one the window is see-through.
fn draw(
    svg: &str,
    size: Size,
    backdrop: Option<[u8; 3]>,
    width: u32,
    height: u32,
) -> Result<tiny_skia::Pixmap, String> {
    let tree = tree(svg)?;
    let mut pixmap = tiny_skia::Pixmap::new(width, height).ok_or("empty window")?;
    // The whole window, not the template's rows alone: a taller taskbar would show through
    // above and below them.
    if let Some([red, green, blue]) = backdrop {
        pixmap.fill(tiny_skia::Color::from_rgba8(red, green, blue, 255));
    }
    let scale = width as f32 / size.width();
    // The taskbar is taller or shorter than the template depending on its size: center it.
    let top = (height as f32 - LOGICAL_HEIGHT * scale) / 2.0;
    resvg::render(
        &tree,
        tiny_skia::Transform::from_scale(scale, scale).post_translate(0.0, top),
        &mut pixmap.as_mut(),
    );
    Ok(pixmap)
}

/// The card: `frame` with the Full template's `rows` over it, in a window `width` wide.
fn draw_card(frame: &str, rows: &str, width: u32, height: u32) -> Result<tiny_skia::Pixmap, String> {
    let (frame, rows) = (tree(frame)?, tree(rows)?);
    let mut pixmap = tiny_skia::Pixmap::new(width, height).ok_or("empty window")?;
    let scale = width as f32 / card::WIDTH;
    let at = |(x, y): (f32, f32)| tiny_skia::Transform::from_scale(scale, scale).post_translate(x * scale, y * scale);
    resvg::render(&frame, at((0.0, 0.0)), &mut pixmap.as_mut());
    resvg::render(&rows, at(card::ROWS), &mut pixmap.as_mut());
    Ok(pixmap)
}

fn to_frame(pixmap: tiny_skia::Pixmap) -> Frame {
    let (width, height) = (pixmap.width(), pixmap.height());
    let mut bgra = pixmap.take();
    for pixel in bgra.as_chunks_mut::<4>().0 {
        pixel.swap(0, 2);
    }
    Frame { bgra, height, width }
}

pub fn render(
    svg: &str,
    size: Size,
    backdrop: Option<[u8; 3]>,
    width: u32,
    height: u32,
) -> Result<Frame, String> {
    draw(svg, size, backdrop, width, height).map(to_frame)
}

pub fn render_card(frame: &str, rows: &str, width: u32, height: u32) -> Result<Frame, String> {
    draw_card(frame, rows, width, height).map(to_frame)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use super::*;
    use crate::view::{readout, State, WidgetRow, WidgetView};
    use crate::{source, template};
    const NOW: i64 = 1_791_817_200_000;
    const HOUR: i64 = 3_600_000;

    fn row(percent: f64, limit: f64, estimated: bool, resets_in: i64) -> WidgetRow {
        WidgetRow {
            estimated,
            limit,
            none: false,
            percent: Some(percent),
            resets_at_ms: Some(NOW + resets_in),
        }
    }

    fn normal() -> State {
        State {
            offline: false,
            view: Some(WidgetView {
                five_hour: row(42.0, 95.0, false, 2 * HOUR + 59 * 60_000),
                weekly: row(7.0, 98.0, false, 53 * HOUR),
            }),
        }
    }

    fn at_limit() -> State {
        State {
            offline: false,
            view: Some(WidgetView {
                five_hour: row(96.0, 95.0, true, 45 * 60_000),
                weekly: row(99.96, 98.0, true, 30 * HOUR),
            }),
        }
    }

    fn no_five_hour_limit() -> State {
        let mut state = normal();
        let view = state.view.as_mut().unwrap();
        view.five_hour = WidgetRow {
            estimated: false,
            limit: 95.0,
            none: true,
            percent: None,
            resets_at_ms: None,
        };
        state
    }

    fn offline() -> State {
        State {
            offline: true,
            ..normal()
        }
    }

    /// The values of the chosen mock-up, to compare the smaller sizes with it.
    fn mock_up() -> State {
        State {
            offline: false,
            view: Some(WidgetView {
                five_hour: row(20.0, 95.0, true, 4 * HOUR + 25 * 60_000),
                weekly: row(18.0, 98.0, false, 29 * HOUR),
            }),
        }
    }

    fn mock_up_at_limit() -> State {
        State {
            offline: false,
            view: Some(WidgetView {
                five_hour: row(100.0, 95.0, true, 4 * HOUR + 55 * 60_000),
                weekly: row(100.0, 98.0, false, 6 * 24 * HOUR + 23 * HOUR),
            }),
        }
    }

    fn straight(pixmap: &tiny_skia::Pixmap) -> Vec<u8> {
        pixmap
            .pixels()
            .iter()
            .flat_map(|pixel| {
                let color = pixel.demultiply();
                [color.red(), color.green(), color.blue(), color.alpha()]
            })
            .collect()
    }

    fn svg_of(size: Size, state: &State, dark: bool) -> String {
        template::svg(source::embedded(size), &readout(state, NOW), dark)
    }

    fn check(name: &str, state: &State, dark: bool, width: u32, height: u32) {
        let svg = svg_of(Size::Full, state, dark);
        compare(name, &draw(&svg, Size::Full, None, width, height).unwrap());
    }

    /// A smaller size at 100 % scale.
    fn check_small(name: &str, size: Size, state: &State, dark: bool) {
        let svg = svg_of(size, state, dark);
        compare(name, &draw(&svg, size, None, size.width() as u32, 48).unwrap());
    }

    /// Compares a render with `tests/snapshots/<name>.png`, which is written when
    /// `UPDATE_SNAPSHOTS` is set; a missing one fails. The fonts are Windows' own.
    fn compare(name: &str, pixmap: &tiny_skia::Pixmap) {
        let (width, height) = (pixmap.width(), pixmap.height());
        let actual = straight(pixmap);
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("tests/snapshots/{name}.png"));

        if std::env::var_os("UPDATE_SNAPSHOTS").is_some() {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            let file = fs::File::create(&path).unwrap();
            let mut encoder = png::Encoder::new(std::io::BufWriter::new(file), width, height);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            encoder.write_header().unwrap().write_image_data(&actual).unwrap();
            return;
        }

        let file = fs::File::open(&path).unwrap_or_else(|_| panic!("{name}: no snapshot, run with UPDATE_SNAPSHOTS=1"));
        let mut reader = png::Decoder::new(std::io::BufReader::new(file))
            .read_info()
            .unwrap();
        let mut expected = vec![0; reader.output_buffer_size().unwrap()];
        let info = reader.next_frame(&mut expected).unwrap();
        expected.truncate(info.buffer_size());
        assert_eq!((info.width, info.height), (width, height), "{name}: size");
        let different = actual
            .iter()
            .zip(&expected)
            .filter(|(a, b)| a.abs_diff(**b) > 2)
            .count();
        assert_eq!(different, 0, "{name}: {different} channel values differ from {}", path.display());
    }

    #[test]
    fn normal_light() {
        check("normal-light", &normal(), false, 200, 48);
    }

    #[test]
    fn normal_dark() {
        check("normal-dark", &normal(), true, 200, 48);
    }

    #[test]
    fn at_limit_and_estimated_dark() {
        check("limit-dark", &at_limit(), true, 200, 48);
    }

    #[test]
    fn at_limit_and_estimated_light() {
        check("limit-light", &at_limit(), false, 200, 48);
    }

    #[test]
    fn offline_dark() {
        check("offline-dark", &offline(), true, 200, 48);
    }

    #[test]
    fn no_five_hour_limit_light() {
        check("none-light", &no_five_hour_limit(), false, 200, 48);
    }

    #[test]
    fn no_reading_yet_light() {
        let state = State {
            offline: true,
            view: None,
        };
        check("empty-light", &state, false, 200, 48);
    }

    #[test]
    fn scaled_for_a_125_percent_display_in_a_taller_taskbar() {
        check("normal-dark-125", &normal(), true, 250, 64);
    }

    #[test]
    fn compact_light() {
        check_small("compact-light", Size::Compact, &mock_up(), false);
    }

    #[test]
    fn compact_dark() {
        check_small("compact-dark", Size::Compact, &mock_up(), true);
    }

    #[test]
    fn compact_at_the_limit_light() {
        check_small("compact-limit-light", Size::Compact, &mock_up_at_limit(), false);
    }

    #[test]
    fn compact_at_the_limit_dark() {
        check_small("compact-limit-dark", Size::Compact, &mock_up_at_limit(), true);
    }

    #[test]
    fn compact_offline_dark() {
        check_small("compact-offline-dark", Size::Compact, &offline(), true);
    }

    #[test]
    fn percent_light() {
        check_small("percent-light", Size::Percent, &mock_up(), false);
    }

    #[test]
    fn percent_dark() {
        check_small("percent-dark", Size::Percent, &mock_up(), true);
    }

    #[test]
    fn percent_at_the_limit_light() {
        check_small("percent-limit-light", Size::Percent, &mock_up_at_limit(), false);
    }

    #[test]
    fn percent_at_the_limit_dark() {
        check_small("percent-limit-dark", Size::Percent, &mock_up_at_limit(), true);
    }

    #[test]
    fn percent_offline_dark() {
        check_small("percent-offline-dark", Size::Percent, &offline(), true);
    }

    /// In a taller taskbar, to show that the background covers the whole window.
    fn check_solid(name: &str, size: Size, dark: bool) {
        let svg = svg_of(size, &mock_up(), dark);
        let pixmap = draw(&svg, size, Some(template::background(dark)), size.width() as u32, 60).unwrap();
        assert!(pixmap.pixels().iter().all(|pixel| pixel.alpha() == 255));
        compare(name, &pixmap);
    }

    #[test]
    fn percent_on_a_solid_background_light() {
        check_solid("percent-solid-light", Size::Percent, false);
    }

    #[test]
    fn percent_on_a_solid_background_dark() {
        check_solid("percent-solid-dark", Size::Percent, true);
    }

    /// What a hovered widget shows.
    #[test]
    fn full_on_a_solid_background_light() {
        check_solid("full-solid-light", Size::Full, false);
    }

    #[test]
    fn full_on_a_solid_background_dark() {
        check_solid("full-solid-dark", Size::Full, true);
    }

    fn card_of(state: &State, dark: bool, width: u32, height: u32) -> tiny_skia::Pixmap {
        let frame = template::card(source::CARD, dark);
        let rows = template::card_rows(source::embedded(Size::Full), &readout(state, NOW), dark);
        draw_card(&frame, &rows, width, height).unwrap()
    }

    /// The card at 150 % scale, the scale of the chosen mock-up.
    fn check_card(name: &str, state: &State, dark: bool) {
        compare(name, &card_of(state, dark, 369, 123));
    }

    #[test]
    fn card_light() {
        check_card("card-light", &mock_up(), false);
    }

    #[test]
    fn card_dark() {
        check_card("card-dark", &mock_up(), true);
    }

    #[test]
    fn card_at_the_limit_light() {
        check_card("card-limit-light", &mock_up_at_limit(), false);
    }

    #[test]
    fn card_at_the_limit_dark() {
        check_card("card-limit-dark", &mock_up_at_limit(), true);
    }

    #[test]
    fn card_offline_dark() {
        check_card("card-offline-dark", &offline(), true);
    }

    #[test]
    fn the_card_is_opaque_and_lets_clicks_through_beyond_its_shadow() {
        let (width, height) = (card::WIDTH as u32, card::HEIGHT as u32);
        for dark in [false, true] {
            let pixmap = card_of(&normal(), dark, width, height);
            let alpha = |x: u32, y: u32| pixmap.pixel(x, y).unwrap().alpha();
            // The card's own color where nothing is written, not tinted by the template.
            let empty = pixmap.pixel(card::LEFT as u32 + 4, card::TOP as u32 + 8).unwrap();
            let color = [empty.red(), empty.green(), empty.blue()];
            assert_eq!(color, if dark { [0x20, 0x23, 0x27] } else { [0xf9, 0xf9, 0xf9] });
            let inside = pixmap.pixel(card::ROWS.0 as u32 + 120, card::ROWS.1 as u32 + 2).unwrap();
            assert_eq!([inside.red(), inside.green(), inside.blue()], color);
            // Inside the border, clear of the rounded corners.
            let (left, top) = (card::LEFT as u32, card::TOP as u32);
            for x in left + 8..left + card::BODY_WIDTH as u32 - 8 {
                assert_eq!(alpha(x, top + 1), 255);
                assert_eq!(alpha(x, top + card::BODY_HEIGHT as u32 - 2), 255);
            }
            assert_eq!((alpha(0, 0), alpha(width - 1, 0)), (0, 0));
            assert_eq!((alpha(0, height - 1), alpha(width - 1, height - 1)), (0, 0));
            // The window does not cut the shadow where it can still be seen.
            let edges = (0..width)
                .flat_map(|x| [(x, 0), (x, height - 1)])
                .chain((0..height).flat_map(|y| [(0, y), (width - 1, y)]));
            for (x, y) in edges {
                assert!(alpha(x, y) <= 3, "({x}, {y}): {}", alpha(x, y));
            }
        }
    }

    /// The ink of every text, stroke included.
    fn ink(group: &usvg::Group, found: &mut Vec<usvg::Rect>) {
        for node in group.children() {
            match node {
                usvg::Node::Group(group) => ink(group, found),
                usvg::Node::Text(text) => found.push(text.flattened().abs_stroke_bounding_box()),
                _ => {}
            }
        }
    }

    #[test]
    fn keeps_the_longest_texts_inside_each_size() {
        let longest = |percent: f64, resets_in: i64| {
            let row = row(percent, 95.0, true, resets_in);
            State {
                offline: false,
                view: Some(WidgetView {
                    five_hour: row.clone(),
                    weekly: row,
                }),
            }
        };
        let states = [
            longest(99.9, 6 * 24 * HOUR + 23 * HOUR),
            longest(100.0, 23 * HOUR + 59 * 60_000),
            longest(20.0, 4 * HOUR + 55 * 60_000),
            no_five_hour_limit(),
            State::default(),
        ];
        for size in Size::ALL {
            for state in &states {
                let mut texts = Vec::new();
                ink(tree(&svg_of(size, state, false)).unwrap().root(), &mut texts);
                // A font that did not load would leave nothing to measure.
                assert!(texts.len() >= 2, "{size:?}: no text");
                for text in texts {
                    assert!(
                        text.left() >= 0.0
                            && text.right() <= size.width()
                            && text.top() >= 0.0
                            && text.bottom() <= LOGICAL_HEIGHT,
                        "{size:?}: a text of {state:?} goes outside: {text:?}"
                    );
                }
            }
        }
    }

    #[test]
    fn leaves_the_pixels_around_the_texts_almost_transparent_but_clickable() {
        for size in Size::ALL {
            let width = size.width() as usize;
            let frame = render(&svg_of(size, &normal(), true), size, None, width as u32, 48).unwrap();
            let alpha_at = |x: usize, y: usize| frame.bgra[(y * width + x) * 4 + 3];
            // The corner holds no text or bar: a fully transparent pixel would let the click through.
            assert!(alpha_at(0, 0) > 0);
            assert!(alpha_at(width - 1, 47) > 0);
        }
    }

    #[test]
    fn a_broken_template_is_an_error() {
        assert!(render("<svg", Size::Full, None, 200, 48).is_err());
        assert!(render("<html/>", Size::Full, None, 200, 48).is_err());
    }
}
