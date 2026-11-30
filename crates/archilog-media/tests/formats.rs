//! Format handling, metadata, errors, hashes.

mod common;

use archilog_core::geometry::NormRect;
use archilog_media::{
    AnalyzeOptions, MediaError, analyze, hash, probe, render_crop, render_resized,
};
use common::{avg, avg_all, fixture, hamming, pixels};
use image::{DynamicImage, Rgb, RgbImage};

fn opts() -> AnalyzeOptions {
    AnalyzeOptions::default()
}

fn close(c: [f64; 4], want: [f64; 3], tol: f64) -> bool {
    (0..3).all(|i| (c[i] - want[i]).abs() <= tol)
}

#[test]
fn alpha_png_thumb_is_png_with_alpha() {
    let bytes = fixture("alpha.png");
    let info = probe(&bytes, "png").unwrap();
    assert_eq!(
        (info.width, info.height, info.format.as_str()),
        (64, 48, "png")
    );
    let a = analyze(&bytes, "png", &opts()).unwrap();
    assert_eq!((a.thumb.mime, a.thumb.ext), ("image/png", "png"));
    let px = pixels(&a.thumb);
    let opaque = avg(&px, 2, 2, 20, 46);
    assert!(
        opaque[3] > 250.0 && close(opaque, [0.0, 0.0, 255.0], 10.0),
        "{opaque:?}"
    );
    let clear = avg(&px, 44, 2, 62, 46);
    assert!(clear[3] < 5.0, "{clear:?}");
    let half = avg(&px, 28, 2, 36, 46);
    assert!((100.0..160.0).contains(&half[3]), "{half:?}");
    // Transparent pixels are ignored by the colors: blue first, red second, nothing else.
    assert_eq!(
        a.dominant_colors.first().map(String::as_str),
        Some("#0000ff")
    );
    // A crop of the opaque part only is a JPEG.
    let opaque_part = NormRect {
        x: 0.0,
        y: 0.0,
        w: 0.3,
        h: 1.0,
    };
    let crop = render_crop(&bytes, "png", opaque_part, 0.0, 512, 85).unwrap();
    assert_eq!(crop.mime, "image/jpeg");
}

#[test]
fn sixteen_bit_tiff_decodes_to_8_bit() {
    let bytes = fixture("sixteen.tif");
    let info = probe(&bytes, "tif").unwrap();
    assert_eq!(
        (info.width, info.height, info.format.as_str()),
        (64, 48, "tiff")
    );
    let a = analyze(&bytes, "tiff", &opts()).unwrap();
    assert_eq!(a.thumb.mime, "image/jpeg");
    let px = pixels(&a.thumb);
    assert!(close(avg(&px, 2, 2, 28, 46), [255.0, 0.0, 0.0], 12.0));
    assert!(close(avg(&px, 36, 2, 62, 46), [0.0, 128.0, 255.0], 12.0));
}

#[test]
fn cmyk_jpeg_has_plausible_colors() {
    let bytes = fixture("cmyk.jpg");
    assert_eq!(probe(&bytes, "jpg").unwrap().width, 64);
    let a = analyze(&bytes, "jpg", &opts()).unwrap();
    let px = pixels(&a.thumb);
    let all = avg_all(&px);
    assert!(all[0] + all[1] + all[2] > 300.0, "not black: {all:?}");
    // Cyan ink → (0, 255, 255); yellow ink → (255, 255, 0).
    assert!(
        close(avg(&px, 2, 2, 28, 46), [0.0, 255.0, 255.0], 30.0),
        "{:?}",
        avg(&px, 2, 2, 28, 46)
    );
    assert!(
        close(avg(&px, 36, 2, 62, 46), [255.0, 255.0, 0.0], 30.0),
        "{:?}",
        avg(&px, 36, 2, 62, 46)
    );
}

#[test]
fn progressive_jpeg_decodes() {
    let bytes = fixture("progressive.jpg");
    let a = analyze(&bytes, "jpg", &opts()).unwrap();
    assert_eq!((a.info.width, a.info.height), (64, 48));
    let px = pixels(&a.thumb);
    assert!(close(avg(&px, 2, 2, 28, 46), [200.0, 30.0, 30.0], 20.0));
    assert!(close(avg(&px, 36, 2, 62, 46), [30.0, 30.0, 200.0], 20.0));
}

#[test]
fn gif_bmp_webp_decode() {
    // GIF: first frame only (green), never the second (magenta).
    let gif = fixture("anim.gif");
    let a = analyze(&gif, "gif", &opts()).unwrap();
    assert_eq!(
        (a.info.width, a.info.height, a.info.format.as_str()),
        (40, 30, "gif")
    );
    assert!(close(avg_all(&pixels(&a.thumb)), [0.0, 200.0, 0.0], 15.0));

    // BMP: yellow on top (rows are stored bottom-up).
    let bmp = fixture("plain.bmp");
    let a = analyze(&bmp, "bmp", &opts()).unwrap();
    assert_eq!(
        (a.info.width, a.info.height, a.info.format.as_str()),
        (40, 30, "bmp")
    );
    let px = pixels(&a.thumb);
    assert!(close(avg(&px, 2, 2, 38, 12), [255.0, 220.0, 0.0], 15.0));
    assert!(close(avg(&px, 2, 18, 38, 28), [0.0, 0.0, 0.0], 15.0));

    // WebP (lossless).
    let webp = fixture("lossless.webp");
    let a = analyze(&webp, "webp", &opts()).unwrap();
    assert_eq!(
        (a.info.width, a.info.height, a.info.format.as_str()),
        (40, 30, "webp")
    );
    let px = pixels(&a.thumb);
    assert!(close(avg(&px, 2, 2, 16, 28), [10.0, 200.0, 10.0], 15.0));
    assert!(close(avg(&px, 24, 2, 38, 28), [200.0, 10.0, 200.0], 15.0));
}

#[test]
fn corrupt_and_empty() {
    let corrupt = fixture("corrupt.jpg");
    assert!(matches!(
        probe(&corrupt, "jpg"),
        Err(MediaError::Corrupt(_))
    ));
    assert!(matches!(
        analyze(&corrupt, "jpg", &opts()),
        Err(MediaError::Corrupt(_))
    ));
    assert!(matches!(
        render_resized(&corrupt, "jpg", 256, 80),
        Err(MediaError::Corrupt(_))
    ));

    let empty = fixture("empty.jpg");
    assert!(empty.is_empty());
    assert_eq!(probe(&empty, "jpg"), Err(MediaError::Empty));
    assert_eq!(analyze(&empty, "jpg", &opts()), Err(MediaError::Empty));
    let r = NormRect {
        x: 0.0,
        y: 0.0,
        w: 1.0,
        h: 1.0,
    };
    assert_eq!(
        render_crop(&empty, "jpg", r, 0.0, 64, 80),
        Err(MediaError::Empty)
    );

    // Truncated real files never panic.
    let full = fixture("orient-6.jpg");
    for cut in [3, 20, 100, 400, full.len() / 2, full.len() - 2] {
        let _ = probe(&full[..cut], "jpg");
        let _ = analyze(&full[..cut], "jpg", &opts());
    }
    let tif = fixture("sixteen.tif");
    let _ = analyze(&tif[..tif.len() / 3], "tif", &opts());
}

#[test]
fn unknown_format_is_unsupported() {
    assert_eq!(
        probe(b"just some text", "txt"),
        Err(MediaError::Unsupported("txt".into()))
    );
    assert!(matches!(
        analyze(b"hello", "psd", &opts()),
        Err(MediaError::Unsupported(_))
    ));
    // Content wins over a wrong extension.
    let png = fixture("alpha.png");
    assert_eq!(probe(&png, "jpg").unwrap().format, "png");
}

#[test]
fn xmp_fields_are_read_exactly() {
    let a = analyze(&fixture("xmp.jpg"), "jpg", &opts()).unwrap();
    let x = &a.xmp;
    assert_eq!(x.subjects, ["Beam", "Glulam"]);
    assert_eq!(x.hierarchical, ["Elements|Structure|Beam"]);
    assert_eq!(x.title.as_deref(), Some("Ridge"));
    assert_eq!(x.creators, ["Hélène Binet"]);
    assert_eq!(x.credit.as_deref(), Some("Studio"));
    assert_eq!(x.source.as_deref(), Some("Book"));
    assert_eq!(
        archilog_media::xmp::read(&fixture("xmp.jpg")).as_ref(),
        Some(x)
    );
    // No XMP elsewhere.
    assert_eq!(
        analyze(&fixture("orient-1.jpg"), "jpg", &opts())
            .unwrap()
            .xmp,
        Default::default()
    );
}

#[test]
fn exif_fields_are_read() {
    let a = analyze(&fixture("exif.jpg"), "jpg", &opts()).unwrap();
    assert_eq!(a.taken_at.as_deref(), Some("2021-06-15T14:30:05"));
    assert_eq!(a.camera.as_deref(), Some("Canon EOS 5D Mark IV"));
    assert_eq!(a.lens.as_deref(), Some("EF24-70mm f/2.8L II USM"));
    let lat = a.gps_lat.unwrap();
    let lon = a.gps_lon.unwrap();
    assert!(
        (lat - -(33.0 + 51.0 / 60.0 + 25.0 / 3600.0)).abs() < 1e-9,
        "{lat}"
    );
    assert!(
        (lon - (151.0 + 12.0 / 60.0 + 55.0 / 3600.0)).abs() < 1e-9,
        "{lon}"
    );
    // Orientation-only EXIF: nothing else.
    let a = analyze(&fixture("orient-3.jpg"), "jpg", &opts()).unwrap();
    assert_eq!(
        (a.taken_at, a.camera, a.lens, a.gps_lat),
        (None, None, None, None)
    );
}

#[test]
fn content_hash_is_blake3_of_the_bytes() {
    let bytes = fixture("orient-1.jpg");
    let a = analyze(&bytes, "jpg", &opts()).unwrap();
    assert_eq!(a.content_hash, hash::content_hash(&bytes));
    assert_eq!(a.content_hash.len(), 64);
    assert_eq!(a.phash.as_ref().map(String::len), Some(16));
}

/// A structured synthetic photo: gradients, bars and a disc.
fn structured(w: u32, h: u32) -> RgbImage {
    RgbImage::from_fn(w, h, |x, y| {
        let (fx, fy) = (x as f32 / w as f32, y as f32 / h as f32);
        let mut c = [
            (fx * 200.0) as u8 + 30,
            (fy * 180.0) as u8 + 40,
            ((1.0 - fx) * 150.0) as u8 + 50,
        ];
        if (x / 40) % 3 == 0 && fy > 0.5 {
            c = [20, 20, 30];
        }
        let (dx, dy) = (fx - 0.65, fy - 0.35);
        if dx * dx + dy * dy < 0.02 {
            c = [240, 230, 200];
        }
        Rgb(c)
    })
}

fn jpeg_bytes(img: &RgbImage, q: u8) -> Vec<u8> {
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, q)
        .encode_image(img)
        .unwrap();
    out
}

#[test]
fn phash_is_stable_across_jpeg_quality() {
    let img = structured(640, 480);
    let hi = analyze(&jpeg_bytes(&img, 95), "jpg", &opts()).unwrap();
    let lo = analyze(&jpeg_bytes(&img, 40), "jpg", &opts()).unwrap();
    let (a, b) = (hi.phash.unwrap(), lo.phash.unwrap());
    let d = hamming(&a, &b);
    assert!(d <= 6, "hamming {d}: {a} vs {b}");
    // A different picture is far away.
    let other = DynamicImage::ImageRgb8(structured(640, 480))
        .rotate180()
        .into_rgb8();
    let c = analyze(&jpeg_bytes(&other, 95), "jpg", &opts())
        .unwrap()
        .phash
        .unwrap();
    assert!(hamming(&a, &c) > 12, "{a} vs {c}");
}

#[test]
fn large_image_gets_preview_and_thumb() {
    let img = structured(3000, 2000);
    let bytes = jpeg_bytes(&img, 85);
    let a = analyze(&bytes, "jpg", &opts()).unwrap();
    assert_eq!((a.info.width, a.info.height), (3000, 2000));
    let p = a.preview.as_ref().unwrap();
    assert_eq!((p.width, p.height), (2560, 1707));
    assert_eq!((a.thumb.width, a.thumb.height), (512, 341));
    assert_eq!(a.thumb.mime, "image/jpeg");
    assert!(!a.dominant_colors.is_empty() && a.dominant_colors.len() <= 5);
    assert!(
        a.dominant_colors
            .iter()
            .all(|c| c.len() == 7 && c.starts_with('#'))
    );
    // Exactly the preview size: no preview.
    let small = jpeg_bytes(&structured(2560, 1000), 85);
    assert!(analyze(&small, "jpg", &opts()).unwrap().preview.is_none());
}
