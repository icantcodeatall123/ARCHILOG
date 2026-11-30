//! Decoding (placeholder; implemented in Phase 2).

use archilog_core::geometry::NormRect;

use crate::pipeline::{AnalyzeOptions, Analysis, Encoded, ImageInfo};
use crate::{MediaError, MediaResult};

pub fn probe(_bytes: &[u8], ext: &str) -> MediaResult<ImageInfo> {
    Err(MediaError::Unsupported(ext.into()))
}

pub fn analyze(_bytes: &[u8], ext: &str, _opts: &AnalyzeOptions) -> MediaResult<Analysis> {
    Err(MediaError::Unsupported(ext.into()))
}

pub fn render_crop(
    _bytes: &[u8],
    ext: &str,
    _rect: NormRect,
    _padding: f64,
    _long_edge: u32,
    _q: u8,
) -> MediaResult<Encoded> {
    Err(MediaError::Unsupported(ext.into()))
}

pub fn render_resized(_bytes: &[u8], ext: &str, _long_edge: u32, _q: u8) -> MediaResult<Encoded> {
    Err(MediaError::Unsupported(ext.into()))
}
