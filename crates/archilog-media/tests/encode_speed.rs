//! Timing for the cache-image encoder (not a pass/fail test). Run with:
//!
//! ```text
//! cargo test -p archilog-media --release --test encode_speed -- --ignored --nocapture
//! ```

use std::time::Instant;

use archilog_media::{AnalyzeOptions, analyze, encode};
use image::{DynamicImage, Rgb, RgbImage};

fn photo_like(w: u32, h: u32) -> RgbImage {
    let mut seed = 7u32;
    RgbImage::from_fn(w, h, |x, y| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        let noise = (seed >> 27) as u8;
        let (fx, fy) = (x as f32 / w as f32, y as f32 / h as f32);
        Rgb([
            (fx * 180.0) as u8 + noise,
            (fy * 160.0) as u8 + noise,
            ((fx * fy) * 200.0) as u8 + noise,
        ])
    })
}

fn time<T>(runs: u32, mut f: impl FnMut() -> T) -> (f64, T) {
    let mut last = f();
    let start = Instant::now();
    for _ in 0..runs {
        last = f();
    }
    (
        start.elapsed().as_secs_f64() * 1000.0 / f64::from(runs),
        last,
    )
}

#[test]
#[ignore = "timing only"]
#[allow(clippy::print_stdout)]
fn thumbnail_encode_speed() {
    let thumb = photo_like(512, 341);
    let img = DynamicImage::ImageRgb8(thumb.clone());
    for q in [75u8, 82, 90] {
        let (ms, e) = time(50, || encode::encode(&img, q).unwrap());
        println!(
            "image JpegEncoder q{q}: {ms:.2} ms, {:.1} KB",
            e.bytes.len() as f64 / 1024.0
        );
        let (ms2, bytes) = time(50, || {
            let mut out = Vec::new();
            jpeg_encoder::Encoder::new(&mut out, q)
                .encode(thumb.as_raw(), 512, 341, jpeg_encoder::ColorType::Rgb)
                .unwrap();
            out
        });
        println!(
            "jpeg-encoder      q{q}: {ms2:.2} ms, {:.1} KB",
            bytes.len() as f64 / 1024.0
        );
    }
    let rgba = DynamicImage::ImageRgba8(image::RgbaImage::from_fn(512, 341, |x, y| {
        let p = thumb.get_pixel(x, y).0;
        image::Rgba([p[0], p[1], p[2], if x < 256 { 255 } else { 128 }])
    }));
    let (ms, e) = time(20, || encode::encode(&rgba, 82).unwrap());
    println!(
        "PNG (alpha)       : {ms:.2} ms, {:.1} KB",
        e.bytes.len() as f64 / 1024.0
    );

    let mut big = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut big, 90)
        .encode_image(&photo_like(6000, 4000))
        .unwrap();
    let (ms, a) = time(3, || {
        analyze(&big, "jpg", &AnalyzeOptions::default()).unwrap()
    });
    println!(
        "analyze 24 MP JPEG ({:.1} MB): {ms:.0} ms (thumb {:.1} KB, preview {:.1} KB)",
        big.len() as f64 / 1e6,
        a.thumb.bytes.len() as f64 / 1024.0,
        a.preview.map_or(0, |p| p.bytes.len()) as f64 / 1024.0
    );
}
