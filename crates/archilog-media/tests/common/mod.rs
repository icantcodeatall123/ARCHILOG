//! Shared helpers for the integration tests: committed fixtures and pixel checks.

#![allow(dead_code)]

use std::path::PathBuf;

use archilog_media::Encoded;
use image::RgbaImage;

pub fn fixture(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("fixtures")
        .join(name);
    std::fs::read(&path).unwrap_or_else(|e| panic!("fixture {}: {e}", path.display()))
}

/// Decode an encoded cache image back to RGBA.
pub fn pixels(e: &Encoded) -> RgbaImage {
    let img = image::load_from_memory(&e.bytes).expect("cache image decodes");
    assert_eq!(
        (img.width(), img.height()),
        (e.width, e.height),
        "Encoded size matches"
    );
    img.to_rgba8()
}

/// Average RGBA over the pixel box `x0..x1` × `y0..y1`.
pub fn avg(img: &RgbaImage, x0: u32, y0: u32, x1: u32, y1: u32) -> [f64; 4] {
    let mut sum = [0f64; 4];
    let mut n = 0f64;
    for y in y0..y1.min(img.height()) {
        for x in x0..x1.min(img.width()) {
            let p = img.get_pixel(x, y).0;
            for c in 0..4 {
                sum[c] += f64::from(p[c]);
            }
            n += 1.0;
        }
    }
    assert!(n > 0.0, "empty box");
    sum.map(|s| s / n)
}

/// Average over the whole image.
pub fn avg_all(img: &RgbaImage) -> [f64; 4] {
    avg(img, 0, 0, img.width(), img.height())
}

pub fn is_red(c: [f64; 4]) -> bool {
    c[0] > 180.0 && c[1] < 90.0 && c[2] < 90.0
}

/// Hamming distance between two hex strings of equal length.
pub fn hamming(a: &str, b: &str) -> u32 {
    assert_eq!(a.len(), b.len());
    let bytes = |s: &str| -> Vec<u8> {
        (0..s.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
            .collect()
    };
    bytes(a)
        .iter()
        .zip(bytes(b))
        .map(|(x, y)| (x ^ y).count_ones())
        .sum()
}
