//! HEIC/HEIF/AVIF through the decoder of the system: WIC on Windows, ImageIO on macOS. Real
//! decodes are skipped (not failed) when the codec is not installed.

mod common;

use archilog_media::{AnalyzeOptions, MediaError, analyze, probe, render_resized};
use common::{avg, fixture, pixels};

#[test]
fn garbage_heic_and_avif_are_errors_not_panics() {
    let ftyp_heic = b"\0\0\0\x18ftypheic\0\0\0\0mif1heic and then nothing useful".to_vec();
    let ftyp_avif = b"\0\0\0\x1cftypavif\0\0\0\0avifmif1miaf broken".to_vec();
    for (bytes, ext) in [
        (b"definitely not an image".to_vec(), "heic"),
        (b"definitely not an image".to_vec(), "avif"),
        (ftyp_heic, "heic"),
        (ftyp_avif, "avif"),
    ] {
        for r in [
            probe(&bytes, ext).map(|_| ()),
            analyze(&bytes, ext, &AnalyzeOptions::default()).map(|_| ()),
            render_resized(&bytes, ext, 64, 80).map(|_| ()),
        ] {
            assert!(
                matches!(r, Err(MediaError::Corrupt(_) | MediaError::CodecMissing(_))),
                "{ext}: {r:?}"
            );
        }
    }
}

/// `sample.heic`: 64x48, red left half, blue right half (written by the Windows HEIF encoder).
#[test]
fn heic_fixture_decodes_when_the_codec_is_installed() {
    let bytes = fixture("sample.heic");
    let info = match probe(&bytes, "heic") {
        Err(MediaError::CodecMissing(c)) => {
            eprintln!("skipped: HEIF codec not installed ({c})");
            return;
        }
        other => other.unwrap(),
    };
    assert_eq!(info.format, "heic");
    assert_eq!((info.width, info.height), (64, 48));
    let a = match analyze(&bytes, "heic", &AnalyzeOptions::default()) {
        Err(MediaError::CodecMissing(c)) => {
            eprintln!("skipped: HEVC decoder not installed ({c})");
            return;
        }
        other => other.unwrap(),
    };
    assert_eq!((a.thumb.width, a.thumb.height), (64, 48));
    let px = pixels(&a.thumb);
    let left = avg(&px, 4, 4, 28, 44);
    let right = avg(&px, 36, 4, 60, 44);
    assert!(left[0] > 180.0 && left[2] < 90.0, "left {left:?}");
    assert!(right[2] > 180.0 && right[0] < 90.0, "right {right:?}");
}

/// `rotated.heic`: stored 64x48 with a red marker top-left and an `irot` transform for
/// orientation 6. WIC applies the transform and ImageIO reports it; either way it must be applied
/// exactly once.
#[test]
fn heic_rotation_is_applied_exactly_once() {
    let bytes = fixture("rotated.heic");
    let info = match probe(&bytes, "heic") {
        Err(MediaError::CodecMissing(c)) => {
            eprintln!("skipped: HEIF codec not installed ({c})");
            return;
        }
        other => other.unwrap(),
    };
    assert_eq!((info.width, info.height), (48, 64));
    let e = match render_resized(&bytes, "heic", 512, 90) {
        Err(MediaError::CodecMissing(c)) => {
            eprintln!("skipped: HEVC decoder not installed ({c})");
            return;
        }
        other => other.unwrap(),
    };
    assert_eq!((e.width, e.height), (48, 64));
    let px = pixels(&e);
    let top_right = avg(&px, 36, 2, 46, 12);
    let top_left = avg(&px, 2, 2, 12, 12);
    assert!(
        top_right[0] > 180.0 && top_right[1] < 90.0,
        "marker top-right: {top_right:?}"
    );
    assert!(
        (top_left[0] - top_left[1]).abs() < 30.0,
        "gray top-left: {top_left:?}"
    );
}
