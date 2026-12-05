//! The public pipeline: probe, analyze (one decode → hash, metadata, thumb, preview, phash,
//! colors), and render crops and resized images for the cache.
//!
//! CONTRACT (used by archilog-index and src-tauri; keep these signatures):
//! - `probe(bytes)`: header only, fast (dimensions + EXIF orientation), no full decode.
//! - `analyze(bytes, ext, opts)`: full analysis of one file.
//! - `render_crop(bytes, ext, rect, padding, long_edge)`: rect is normalized in ORIENTED space.
//! - `render_resized(bytes, ext, long_edge)`: oriented, resized, encoded.

use archilog_core::geometry::{ExifOrientation, NormRect};

use crate::MediaResult;
use crate::xmp::XmpData;

/// Image facts from the header.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageInfo {
    /// Stored (raw) pixel size.
    pub raw_width: u32,
    pub raw_height: u32,
    pub orientation: ExifOrientation,
    /// Oriented (display) pixel size.
    pub width: u32,
    pub height: u32,
    /// Lowercase format name: jpeg, png, webp, tiff, gif, bmp, heic, heif, avif.
    pub format: String,
}

/// An encoded cache image.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Encoded {
    pub bytes: Vec<u8>,
    /// `image/jpeg` or `image/png` (PNG only when the source has transparency).
    pub mime: &'static str,
    pub ext: &'static str,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AnalyzeOptions {
    /// Long edge of the grid thumbnail.
    pub thumb_long_edge: u32,
    /// Long edge of the viewer preview.
    pub preview_long_edge: u32,
    /// JPEG quality for cache images (1..=100).
    pub jpeg_quality: u8,
}

impl Default for AnalyzeOptions {
    fn default() -> Self {
        Self {
            thumb_long_edge: 512,
            preview_long_edge: 2560,
            jpeg_quality: 82,
        }
    }
}

/// Everything the scanner needs from one file's bytes, from a single decode.
#[derive(Debug, Clone, PartialEq)]
pub struct Analysis {
    pub info: ImageInfo,
    /// BLAKE3 of the file bytes, lowercase hex (64 chars).
    pub content_hash: String,
    /// EXIF DateTimeOriginal as `YYYY-MM-DDTHH:MM:SS` (no zone), if present.
    pub taken_at: Option<String>,
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub gps_lat: Option<f64>,
    pub gps_lon: Option<f64>,
    pub xmp: XmpData,
    /// Perceptual hash (image_hasher, 64-bit gradient hash), hex. None if it could not be made.
    pub phash: Option<String>,
    /// Up to 5 dominant colors as `#rrggbb`, most common first.
    pub dominant_colors: Vec<String>,
    pub thumb: Encoded,
    /// None when the oriented image is not larger than the preview size (serve the thumb or
    /// the original instead).
    pub preview: Option<Encoded>,
}

/// The palette of an already encoded picture (a cached thumbnail): up to five `#rrggbb`
/// colors, the largest area first. `None` when it can't be read.
pub fn palette(bytes: &[u8]) -> Option<Vec<String>> {
    let img = image::load_from_memory(bytes).ok()?;
    Some(crate::colors::dominant(&img, 5))
}

pub fn probe(bytes: &[u8], ext: &str) -> MediaResult<ImageInfo> {
    crate::decode::probe(bytes, ext)
}

pub fn analyze(bytes: &[u8], ext: &str, opts: &AnalyzeOptions) -> MediaResult<Analysis> {
    crate::decode::analyze(bytes, ext, opts)
}

pub fn render_crop(
    bytes: &[u8],
    ext: &str,
    rect: NormRect,
    padding: f64,
    long_edge: u32,
    jpeg_quality: u8,
) -> MediaResult<Encoded> {
    crate::decode::render_crop(bytes, ext, rect, padding, long_edge, jpeg_quality)
}

pub fn render_crop_png(
    bytes: &[u8],
    ext: &str,
    rect: NormRect,
    padding: f64,
    long_edge: u32,
) -> MediaResult<Encoded> {
    crate::decode::render_crop_png(bytes, ext, rect, padding, long_edge)
}

pub fn render_resized(
    bytes: &[u8],
    ext: &str,
    long_edge: u32,
    jpeg_quality: u8,
) -> MediaResult<Encoded> {
    crate::decode::render_resized(bytes, ext, long_edge, jpeg_quality)
}
