//! EXIF orientation: the eight fixtures store the same 120x80 picture (red 24x24 marker at
//! oriented (12, 12) on gray) in each of the eight raw layouts.

mod common;

use archilog_core::geometry::{ExifOrientation, NormRect};
use archilog_media::{AnalyzeOptions, analyze, probe, render_crop, render_resized};
use common::{avg, avg_all, fixture, is_red, pixels};

fn orient(o: u16) -> Vec<u8> {
    fixture(&format!("orient-{o}.jpg"))
}

const MARKER: NormRect = NormRect {
    x: 12.0 / 120.0,
    y: 12.0 / 80.0,
    w: 24.0 / 120.0,
    h: 24.0 / 80.0,
};

#[test]
fn probe_reports_oriented_dims_and_orientation() {
    for o in 1..=8u16 {
        let info = probe(&orient(o), "jpg").unwrap();
        assert_eq!(info.orientation, ExifOrientation::new(o));
        assert_eq!((info.width, info.height), (120, 80), "orientation {o}");
        let raw = if o >= 5 { (80, 120) } else { (120, 80) };
        assert_eq!((info.raw_width, info.raw_height), raw, "orientation {o}");
        assert_eq!(info.format, "jpeg");
    }
}

#[test]
fn crop_of_the_marker_is_red_in_every_orientation() {
    for o in 1..=8u16 {
        let crop = render_crop(&orient(o), "jpg", MARKER, 0.0, 512, 90).unwrap();
        // 24x24 source pixels, never upscaled. `NormRect::to_px` rounds float noise outward
        // (12/120 + 24/120 = 0.30000000000000004 → 36.000000000000004 px → 37), so one extra
        // column can appear.
        assert!(
            (24..=25).contains(&crop.width) && crop.height == 24,
            "orientation {o}: {}x{}",
            crop.width,
            crop.height
        );
        assert_eq!(crop.mime, "image/jpeg");
        let px = pixels(&crop);
        let c = avg_all(&px);
        assert!(is_red(c), "orientation {o}: average {c:?}");
        // The inner part is clearly red too (edges may carry JPEG fringes).
        assert!(is_red(avg(&px, 4, 4, 20, 20)), "orientation {o}");
    }
}

#[test]
fn crop_of_a_gray_area_is_not_red() {
    let gray = NormRect {
        x: 0.7,
        y: 0.6,
        w: 0.2,
        h: 0.3,
    };
    for o in 1..=8u16 {
        let crop = render_crop(&orient(o), "jpg", gray, 0.0, 512, 90).unwrap();
        let c = avg_all(&pixels(&crop));
        assert!(!is_red(c), "orientation {o}: {c:?}");
        assert!(
            (c[0] - c[1]).abs() < 20.0 && (c[1] - c[2]).abs() < 20.0,
            "orientation {o}: gray {c:?}"
        );
    }
}

#[test]
fn crop_padding_and_resize() {
    // 10 % padding on the 24 px marker: 2.4 px per side, rounded outward → 30x30 (9..39).
    let crop = render_crop(&orient(6), "jpg", MARKER, 0.1, 512, 90).unwrap();
    assert!((30..=31).contains(&crop.width) && (30..=31).contains(&crop.height));
    // Downscaled to a 12 px long edge.
    let crop = render_crop(&orient(6), "jpg", MARKER, 0.0, 12, 90).unwrap();
    assert_eq!((crop.width, crop.height), (12, 12));
    assert!(is_red(avg_all(&pixels(&crop))));
    // A rect hanging off the edge is clamped into the image.
    let edge = NormRect {
        x: 0.95,
        y: 0.9,
        w: 0.5,
        h: 0.5,
    };
    let crop = render_crop(&orient(3), "jpg", edge, 0.25, 512, 90).unwrap();
    assert!(crop.width >= 1 && crop.height >= 1);
}

#[test]
fn analyze_each_orientation() {
    let opts = AnalyzeOptions::default();
    for o in 1..=8u16 {
        let a = analyze(&orient(o), "jpg", &opts).unwrap();
        assert_eq!((a.info.width, a.info.height), (120, 80), "orientation {o}");
        assert_eq!(a.info.orientation, ExifOrientation::new(o));
        assert_eq!(
            (a.thumb.width, a.thumb.height),
            (120, 80),
            "no upscale, orientation {o}"
        );
        assert!(a.preview.is_none());
        let thumb = pixels(&a.thumb);
        assert!(
            is_red(avg(&thumb, 16, 16, 32, 32)),
            "orientation {o}: marker top-left"
        );
        assert!(!is_red(avg(&thumb, 80, 40, 110, 70)), "orientation {o}");
    }
}

#[test]
fn render_resized_is_oriented() {
    for o in 1..=8u16 {
        let e = render_resized(&orient(o), "jpg", 60, 90).unwrap();
        assert_eq!((e.width, e.height), (60, 40), "orientation {o}");
        let px = pixels(&e);
        assert!(is_red(avg(&px, 8, 8, 16, 16)), "orientation {o}");
        // Larger than the image: no upscale.
        let e = render_resized(&orient(o), "jpg", 4000, 90).unwrap();
        assert_eq!((e.width, e.height), (120, 80));
    }
}
