//! Archilog media: decode, metadata, orientation, thumbnails, previews, crops, hashes.
//!
//! Every function here works on bytes that `archilog-index::source` already read. This crate
//! never opens files inside library roots. The only module that writes files is [`cache`],
//! which writes inside Archilog's cache folder (docs/DATA_SAFETY.md).

pub mod cache;
pub mod decode;
pub mod encode;
pub mod exif;
pub mod hash;
pub mod pipeline;
pub mod xmp;

#[cfg(windows)]
pub mod wic;

mod colors;
mod resize;

pub use pipeline::{
    Analysis, AnalyzeOptions, Encoded, ImageInfo, analyze, palette, probe, render_crop,
    render_crop_png, render_resized,
};

/// Errors while reading an image. The scanner stores the message on the file row.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum MediaError {
    #[error("empty file")]
    Empty,
    #[error("unsupported format: {0}")]
    Unsupported(String),
    /// HEIC, HEIF, or AVIF without the Windows codec installed.
    #[error("codec not installed: {0}")]
    CodecMissing(String),
    #[error("corrupt image: {0}")]
    Corrupt(String),
    #[error("encode failed: {0}")]
    Encode(String),
}

pub type MediaResult<T> = Result<T, MediaError>;

/// Lowercase file extensions Archilog indexes by default.
pub const DEFAULT_EXTENSIONS: &[&str] = &[
    "jpg", "jpeg", "png", "webp", "tif", "tiff", "gif", "bmp", "heic", "heif", "avif",
];

/// Extensions decoded through the Windows Imaging Component.
pub const WIC_EXTENSIONS: &[&str] = &["heic", "heif", "avif"];
