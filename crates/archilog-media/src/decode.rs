//! Decoding: format detection, header probe, the one-decode analysis, and crop/resize renders.
//!
//! The format is taken from the content (magic bytes) when it is recognized and from the
//! extension otherwise, so a PNG named `.jpg` still decodes. HEIC, HEIF, and AVIF go through
//! the Windows Imaging Component; everything else through the `image` crate. EXIF orientation
//! is applied in memory only, after resizing (or after cropping in raw space), so the full-size
//! image is never rotated.

use std::io::Cursor;

use archilog_core::geometry::{ExifOrientation, NormRect, PxRect};
use image::{DynamicImage, ImageError, ImageFormat, ImageReader, Limits};
use image_hasher::{HashAlg, HasherConfig};

use crate::pipeline::{Analysis, AnalyzeOptions, Encoded, ImageInfo};
use crate::resize::{LANCZOS, fit_long_edge, oriented_resize, resize};
use crate::{MediaError, MediaResult, colors, encode, exif, hash, xmp};

/// Largest decode buffer accepted (bytes). A 16-bit RGB TIFF of ~170 MP still fits.
const MAX_ALLOC: u64 = 1 << 30;

/// The image formats Archilog reads.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Jpeg,
    Png,
    Webp,
    Tiff,
    Gif,
    Bmp,
    Heic,
    Heif,
    Avif,
}

impl Format {
    /// Lowercase name, as stored in `ImageInfo::format`.
    pub fn name(self) -> &'static str {
        match self {
            Self::Jpeg => "jpeg",
            Self::Png => "png",
            Self::Webp => "webp",
            Self::Tiff => "tiff",
            Self::Gif => "gif",
            Self::Bmp => "bmp",
            Self::Heic => "heic",
            Self::Heif => "heif",
            Self::Avif => "avif",
        }
    }

    /// Decoded through the Windows Imaging Component.
    pub fn is_wic(self) -> bool {
        matches!(self, Self::Heic | Self::Heif | Self::Avif)
    }

    fn image_format(self) -> Option<ImageFormat> {
        Some(match self {
            Self::Jpeg => ImageFormat::Jpeg,
            Self::Png => ImageFormat::Png,
            Self::Webp => ImageFormat::WebP,
            Self::Tiff => ImageFormat::Tiff,
            Self::Gif => ImageFormat::Gif,
            Self::Bmp => ImageFormat::Bmp,
            Self::Heic | Self::Heif | Self::Avif => return None,
        })
    }

    /// From a file extension (any case, with or without the dot).
    pub fn from_ext(ext: &str) -> Option<Self> {
        let ext = ext.trim_start_matches('.').to_ascii_lowercase();
        Some(match ext.as_str() {
            "jpg" | "jpeg" | "jpe" | "jfif" => Self::Jpeg,
            "png" => Self::Png,
            "webp" => Self::Webp,
            "tif" | "tiff" => Self::Tiff,
            "gif" => Self::Gif,
            "bmp" | "dib" => Self::Bmp,
            "heic" | "heics" => Self::Heic,
            "heif" | "heifs" | "hif" => Self::Heif,
            "avif" | "avifs" => Self::Avif,
            _ => return None,
        })
    }

    /// From the leading bytes.
    pub fn sniff(bytes: &[u8]) -> Option<Self> {
        let b = bytes;
        if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
            Some(Self::Jpeg)
        } else if b.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(Self::Png)
        } else if b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
            Some(Self::Webp)
        } else if b.starts_with(b"II*\0") || b.starts_with(b"MM\0*") {
            Some(Self::Tiff)
        } else if b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") {
            Some(Self::Gif)
        } else if b.starts_with(b"BM") && b.len() >= 26 {
            Some(Self::Bmp)
        } else {
            sniff_isobmff(b)
        }
    }
}

/// HEIF family from the `ftyp` box brands.
fn sniff_isobmff(b: &[u8]) -> Option<Format> {
    if b.len() < 16 || &b[4..8] != b"ftyp" {
        return None;
    }
    let size = u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as usize;
    let end = size.clamp(16, b.len().min(4096));
    let major: &[u8; 4] = b[8..12].try_into().ok()?;
    let brands = std::iter::once(major).chain(b[16..end].as_chunks::<4>().0);
    let mut heif = false;
    let mut heic = false;
    for brand in brands {
        match brand {
            b"avif" | b"avis" => return Some(Format::Avif),
            b"heic" | b"heix" | b"heim" | b"heis" | b"hevc" | b"hevx" => heic = true,
            b"mif1" | b"msf1" | b"mif2" => heif = true,
            _ => {}
        }
    }
    if heic {
        Some(Format::Heic)
    } else if heif {
        Some(Format::Heif)
    } else {
        None
    }
}

/// Format from content, then from the extension.
pub(crate) fn detect(bytes: &[u8], ext: &str) -> MediaResult<Format> {
    if bytes.is_empty() {
        return Err(MediaError::Empty);
    }
    Format::sniff(bytes)
        .or_else(|| Format::from_ext(ext))
        .ok_or_else(|| MediaError::Unsupported(ext.to_ascii_lowercase()))
}

fn image_error(format: Format, e: ImageError) -> MediaError {
    match e {
        ImageError::Unsupported(u) => MediaError::Unsupported(format!("{}: {u}", format.name())),
        ImageError::Limits(l) => MediaError::Unsupported(format!("{}: {l}", format.name())),
        other => MediaError::Corrupt(format!("{}: {other}", format.name())),
    }
}

/// Run decoder code and turn a panic inside a third-party decoder into `Corrupt`.
fn guard<T>(f: impl FnOnce() -> MediaResult<T>) -> MediaResult<T> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(r) => r,
        Err(panic) => {
            let msg = panic
                .downcast_ref::<&str>()
                .map(|s| s.to_string())
                .or_else(|| panic.downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "unknown".into());
            Err(MediaError::Corrupt(format!("decoder panicked: {msg}")))
        }
    }
}

fn info(
    raw_w: u32,
    raw_h: u32,
    orientation: ExifOrientation,
    format: Format,
) -> MediaResult<ImageInfo> {
    if raw_w == 0 || raw_h == 0 {
        return Err(MediaError::Corrupt(format!(
            "{}: zero-sized image",
            format.name()
        )));
    }
    let (width, height) = orientation.oriented_dims(raw_w, raw_h);
    Ok(ImageInfo {
        raw_width: raw_w,
        raw_height: raw_h,
        orientation,
        width,
        height,
        format: format.name().to_string(),
    })
}

/// Header only: dimensions and orientation, without decoding pixels.
pub fn probe(bytes: &[u8], ext: &str) -> MediaResult<ImageInfo> {
    guard(|| {
        let format = detect(bytes, ext)?;
        if format.is_wic() {
            let (w, h, orientation) = wic_probe(bytes, format)?;
            return info(w, h, orientation, format);
        }
        let image_format = format
            .image_format()
            .ok_or_else(|| MediaError::Unsupported(format.name().into()))?;
        let (w, h) = ImageReader::with_format(Cursor::new(bytes), image_format)
            .into_dimensions()
            .map_err(|e| image_error(format, e))?;
        info(w, h, exif::orientation(bytes), format)
    })
}

/// A decoded image in raw (stored) orientation, normalized to 8-bit RGB or RGBA.
struct Decoded {
    img: DynamicImage,
    orientation: ExifOrientation,
    format: Format,
}

/// Full decode. `orientation` is the EXIF orientation for `image`-crate formats; WIC formats
/// report their own.
fn decode(bytes: &[u8], format: Format, orientation: ExifOrientation) -> MediaResult<Decoded> {
    if format.is_wic() {
        let (img, orientation) = wic_decode(bytes, format)?;
        return Ok(Decoded {
            img: normalize(DynamicImage::ImageRgba8(img)),
            orientation,
            format,
        });
    }
    let image_format = format
        .image_format()
        .ok_or_else(|| MediaError::Unsupported(format.name().into()))?;
    let mut reader = ImageReader::with_format(Cursor::new(bytes), image_format);
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_ALLOC);
    reader.limits(limits);
    let img = reader.decode().map_err(|e| image_error(format, e))?;
    if img.width() == 0 || img.height() == 0 {
        return Err(MediaError::Corrupt(format!(
            "{}: zero-sized image",
            format.name()
        )));
    }
    Ok(Decoded {
        img: normalize(img),
        orientation,
        format,
    })
}

/// 8-bit RGB, or 8-bit RGBA when some pixel is not opaque. 16-bit and float images are
/// scaled down to 8 bits; grayscale becomes RGB.
fn normalize(img: DynamicImage) -> DynamicImage {
    match img {
        DynamicImage::ImageRgb8(_) => img,
        DynamicImage::ImageRgba8(ref b) if b.pixels().any(|p| p[3] < u8::MAX) => img,
        other if other.color().has_alpha() => {
            let rgba = other.into_rgba8();
            if rgba.pixels().any(|p| p[3] < u8::MAX) {
                DynamicImage::ImageRgba8(rgba)
            } else {
                DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(rgba).into_rgb8())
            }
        }
        other => DynamicImage::ImageRgb8(other.into_rgb8()),
    }
}

/// One decode → hash, metadata, thumbnail, preview, perceptual hash, dominant colors.
pub fn analyze(bytes: &[u8], ext: &str, opts: &AnalyzeOptions) -> MediaResult<Analysis> {
    guard(|| {
        let format = detect(bytes, ext)?;
        let exif = exif::read(bytes).unwrap_or_default();
        let decoded = decode(bytes, format, exif.orientation)?;
        let info = info(
            decoded.img.width(),
            decoded.img.height(),
            decoded.orientation,
            decoded.format,
        )?;

        let preview = if info.width.max(info.height) > opts.preview_long_edge {
            Some(oriented_resize(
                &decoded.img,
                decoded.orientation,
                opts.preview_long_edge,
            )?)
        } else {
            None
        };
        let thumb = match &preview {
            Some(p) => {
                let (w, h) = fit_long_edge(p.width(), p.height(), opts.thumb_long_edge);
                resize(p, w, h, LANCZOS)?
            }
            None => oriented_resize(&decoded.img, decoded.orientation, opts.thumb_long_edge)?,
        };
        drop(decoded);

        let phash = perceptual_hash(&thumb);
        let dominant_colors = colors::dominant(&thumb, 5);
        let thumb = encode::encode(&thumb, opts.jpeg_quality)?;
        let preview = preview
            .map(|p| encode::encode(&p, opts.jpeg_quality))
            .transpose()?;

        Ok(Analysis {
            info,
            content_hash: hash::content_hash(bytes),
            taken_at: exif.taken_at,
            camera: exif.camera,
            lens: exif.lens,
            gps_lat: exif.gps_lat,
            gps_lon: exif.gps_lon,
            xmp: xmp::read(bytes).unwrap_or_default(),
            phash,
            dominant_colors,
            thumb,
            preview,
        })
    })
}

/// 64-bit gradient hash (image_hasher), lowercase hex.
fn perceptual_hash(img: &DynamicImage) -> Option<String> {
    if img.width() == 0 || img.height() == 0 {
        return None;
    }
    let hasher = HasherConfig::new()
        .hash_alg(HashAlg::Gradient)
        .hash_size(8, 8)
        .to_hasher();
    let hash = hasher.hash_image(img);
    let hex: String = hash.as_bytes().iter().map(|b| format!("{b:02x}")).collect();
    (!hex.is_empty()).then_some(hex)
}

/// Decode, crop the oriented-space `rect` (grown by `padding`, limited by the edges, rounded
/// outward to pixels), resize so the long edge is `long_edge` (never upscale), encode.
pub fn render_crop(
    bytes: &[u8],
    ext: &str,
    rect: NormRect,
    padding: f64,
    long_edge: u32,
    q: u8,
) -> MediaResult<Encoded> {
    guard(|| {
        let format = detect(bytes, ext)?;
        let d = decode(bytes, format, orientation_for(bytes, format))?;
        let (raw_w, raw_h) = (d.img.width(), d.img.height());
        let (ow, oh) = d.orientation.oriented_dims(raw_w, raw_h);
        let padding = if padding.is_finite() { padding } else { 0.0 };
        let px = rect.clamped(ow, oh).padded(padding).to_px(ow, oh);
        // Crop in raw space, then orient only the crop.
        let raw = oriented_px_to_raw(px, d.orientation, raw_w, raw_h);
        let cropped = d.img.crop_imm(raw.x, raw.y, raw.w, raw.h);
        drop(d.img);
        let out = oriented_resize(&cropped, d.orientation, long_edge)?;
        encode::encode(&out, q)
    })
}

/// Like [`render_crop`], but always lossless PNG (for exporting a snip).
pub fn render_crop_png(
    bytes: &[u8],
    ext: &str,
    rect: NormRect,
    padding: f64,
    long_edge: u32,
) -> MediaResult<Encoded> {
    guard(|| {
        let format = detect(bytes, ext)?;
        let d = decode(bytes, format, orientation_for(bytes, format))?;
        let (raw_w, raw_h) = (d.img.width(), d.img.height());
        let (ow, oh) = d.orientation.oriented_dims(raw_w, raw_h);
        let padding = if padding.is_finite() { padding } else { 0.0 };
        let px = rect.clamped(ow, oh).padded(padding).to_px(ow, oh);
        let raw = oriented_px_to_raw(px, d.orientation, raw_w, raw_h);
        let cropped = d.img.crop_imm(raw.x, raw.y, raw.w, raw.h);
        drop(d.img);
        let out = oriented_resize(&cropped, d.orientation, long_edge)?.to_rgba8();
        let (width, height) = out.dimensions();
        Ok(Encoded {
            bytes: encode::png(&out)?,
            mime: "image/png",
            ext: "png",
            width,
            height,
        })
    })
}

/// Decode, orient, resize so the long edge is `long_edge` (never upscale), encode.
pub fn render_resized(bytes: &[u8], ext: &str, long_edge: u32, q: u8) -> MediaResult<Encoded> {
    guard(|| {
        let format = detect(bytes, ext)?;
        let d = decode(bytes, format, orientation_for(bytes, format))?;
        let out = oriented_resize(&d.img, d.orientation, long_edge)?;
        drop(d);
        encode::encode(&out, q)
    })
}

fn orientation_for(bytes: &[u8], format: Format) -> ExifOrientation {
    if format.is_wic() {
        ExifOrientation::NORMAL // WIC reports its own
    } else {
        exif::orientation(bytes)
    }
}

/// Map a pixel rectangle in oriented space to the raw pixel grid. Corners are pixel edges, so
/// the mapping is exact.
fn oriented_px_to_raw(px: PxRect, o: ExifOrientation, raw_w: u32, raw_h: u32) -> PxRect {
    let (rw, rh) = (f64::from(raw_w), f64::from(raw_h));
    let (ax, ay) = o.oriented_to_raw(f64::from(px.x), f64::from(px.y), rw, rh);
    let (bx, by) = o.oriented_to_raw(f64::from(px.x + px.w), f64::from(px.y + px.h), rw, rh);
    let x0 = ax.min(bx).round().clamp(0.0, rw) as u32;
    let y0 = ay.min(by).round().clamp(0.0, rh) as u32;
    let x1 = ax.max(bx).round().clamp(0.0, rw) as u32;
    let y1 = ay.max(by).round().clamp(0.0, rh) as u32;
    PxRect {
        x: x0.min(raw_w.saturating_sub(1)),
        y: y0.min(raw_h.saturating_sub(1)),
        w: (x1 - x0).max(1),
        h: (y1 - y0).max(1),
    }
}

#[cfg(windows)]
fn wic_probe(bytes: &[u8], format: Format) -> MediaResult<(u32, u32, ExifOrientation)> {
    let i = crate::wic::probe(bytes, format.name())?;
    Ok((i.width, i.height, i.orientation))
}

#[cfg(windows)]
fn wic_decode(bytes: &[u8], format: Format) -> MediaResult<(image::RgbaImage, ExifOrientation)> {
    let d = crate::wic::decode(bytes, format.name())?;
    Ok((d.image, d.orientation))
}

#[cfg(not(windows))]
fn wic_probe(_bytes: &[u8], format: Format) -> MediaResult<(u32, u32, ExifOrientation)> {
    Err(MediaError::CodecMissing(format.name().into()))
}

#[cfg(not(windows))]
fn wic_decode(_bytes: &[u8], format: Format) -> MediaResult<(image::RgbaImage, ExifOrientation)> {
    Err(MediaError::CodecMissing(format.name().into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_by_content_then_extension() {
        assert_eq!(detect(b"", "jpg"), Err(MediaError::Empty));
        assert_eq!(detect(b"\x89PNG\r\n\x1a\n rest", "jpg"), Ok(Format::Png));
        assert_eq!(detect(b"garbage", "JPG"), Ok(Format::Jpeg));
        assert_eq!(
            detect(b"garbage", "txt"),
            Err(MediaError::Unsupported("txt".into()))
        );
        let mut avif = b"\0\0\0\x1cftypmif1\0\0\0\0mif1avifmiaf".to_vec();
        avif.extend_from_slice(&[0; 8]);
        assert_eq!(detect(&avif, "bin"), Ok(Format::Avif));
        let heic = b"\0\0\0\x18ftypheic\0\0\0\0mif1heic";
        assert_eq!(detect(heic, ""), Ok(Format::Heic));
        let heif = b"\0\0\0\x14ftypmif1\0\0\0\0mif1";
        assert_eq!(detect(heif, ""), Ok(Format::Heif));
    }

    #[test]
    fn oriented_pixel_rects_map_to_raw_exactly() {
        // Raw 80x120, orientation 6 (oriented 120x80). Oriented rect x 12..36, y 12..36.
        let px = PxRect {
            x: 12,
            y: 12,
            w: 24,
            h: 24,
        };
        for o in 1..=8u16 {
            let o = ExifOrientation::new(o);
            let (rw, rh) = if o.swaps_dims() { (80, 120) } else { (120, 80) };
            let raw = oriented_px_to_raw(px, o, rw, rh);
            assert_eq!((raw.w, raw.h), (24, 24), "orientation {}", o.0);
            assert!(raw.x + raw.w <= rw && raw.y + raw.h <= rh);
        }
        let raw = oriented_px_to_raw(px, ExifOrientation::new(6), 80, 120);
        assert_eq!((raw.x, raw.y), (12, 120 - 36));
    }

    #[test]
    fn bad_input_never_panics() {
        let opts = AnalyzeOptions::default();
        for (bytes, ext) in [
            (&b"\xFF\xD8\xFF"[..], "jpg"),
            (b"\x89PNG\r\n\x1a\n", "png"),
            (b"RIFF\0\0\0\0WEBPVP8 ", "webp"),
            (b"II*\0\x08\0\0\0", "tif"),
            (b"GIF89a", "gif"),
            (b"BM0000000000000000000000000000", "bmp"),
        ] {
            assert!(matches!(
                probe(bytes, ext),
                Err(MediaError::Corrupt(_) | MediaError::Unsupported(_))
            ));
            assert!(matches!(
                analyze(bytes, ext, &opts),
                Err(MediaError::Corrupt(_) | MediaError::Unsupported(_))
            ));
        }
    }
}
