//! Encoding cache images: JPEG when the image is opaque, PNG when any pixel is not.

use std::borrow::Cow;

use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::{CompressionType, FilterType, PngEncoder};
use image::{DynamicImage, ExtendedColorType, ImageEncoder, RgbImage, RgbaImage};

use crate::pipeline::Encoded;
use crate::{MediaError, MediaResult};

/// Encode a cache image (thumbnail, preview, crop). Opaque images become JPEG at
/// `jpeg_quality`; images with any non-opaque pixel become PNG (fast compression).
pub fn encode(img: &DynamicImage, jpeg_quality: u8) -> MediaResult<Encoded> {
    let (width, height) = (img.width(), img.height());
    if has_transparency(img) {
        Ok(Encoded {
            bytes: png(&rgba(img))?,
            mime: "image/png",
            ext: "png",
            width,
            height,
        })
    } else {
        Ok(Encoded {
            bytes: jpeg(&rgb(img), jpeg_quality)?,
            mime: "image/jpeg",
            ext: "jpg",
            width,
            height,
        })
    }
}

/// True when the image has an alpha channel and at least one pixel is not fully opaque.
pub fn has_transparency(img: &DynamicImage) -> bool {
    match img {
        DynamicImage::ImageRgba8(b) => b.pixels().any(|p| p[3] < u8::MAX),
        DynamicImage::ImageLumaA8(b) => b.pixels().any(|p| p[1] < u8::MAX),
        DynamicImage::ImageRgba16(b) => b.pixels().any(|p| p[3] < u16::MAX),
        DynamicImage::ImageLumaA16(b) => b.pixels().any(|p| p[1] < u16::MAX),
        other if other.color().has_alpha() => other.to_rgba8().pixels().any(|p| p[3] < u8::MAX),
        _ => false,
    }
}

fn rgb(img: &DynamicImage) -> Cow<'_, RgbImage> {
    match img {
        DynamicImage::ImageRgb8(b) => Cow::Borrowed(b),
        other => Cow::Owned(other.to_rgb8()),
    }
}

fn rgba(img: &DynamicImage) -> Cow<'_, RgbaImage> {
    match img {
        DynamicImage::ImageRgba8(b) => Cow::Borrowed(b),
        other => Cow::Owned(other.to_rgba8()),
    }
}

/// Baseline JPEG with image's encoder.
pub fn jpeg(img: &RgbImage, quality: u8) -> MediaResult<Vec<u8>> {
    let mut out = Vec::with_capacity((img.width() * img.height()) as usize / 4 + 1024);
    JpegEncoder::new_with_quality(&mut out, quality.clamp(1, 100))
        .encode_image(img)
        .map_err(|e| MediaError::Encode(format!("jpeg: {e}")))?;
    Ok(out)
}

/// PNG with fast compression and adaptive filtering.
pub fn png(img: &RgbaImage) -> MediaResult<Vec<u8>> {
    let mut out = Vec::new();
    PngEncoder::new_with_quality(&mut out, CompressionType::Fast, FilterType::Adaptive)
        .write_image(
            img.as_raw(),
            img.width(),
            img.height(),
            ExtendedColorType::Rgba8,
        )
        .map_err(|e| MediaError::Encode(format!("png: {e}")))?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    #[test]
    fn opaque_is_jpeg_and_transparent_is_png() {
        let opaque = DynamicImage::ImageRgba8(RgbaImage::from_pixel(8, 6, Rgba([10, 20, 30, 255])));
        let e = encode(&opaque, 82).unwrap();
        assert_eq!(
            (e.mime, e.ext, e.width, e.height),
            ("image/jpeg", "jpg", 8, 6)
        );
        assert!(e.bytes.starts_with(&[0xFF, 0xD8, 0xFF]));

        let mut img = RgbaImage::from_pixel(8, 6, Rgba([10, 20, 30, 255]));
        img.put_pixel(3, 3, Rgba([0, 0, 0, 128]));
        let e = encode(&DynamicImage::ImageRgba8(img), 82).unwrap();
        assert_eq!((e.mime, e.ext), ("image/png", "png"));
        assert!(e.bytes.starts_with(b"\x89PNG"));
    }
}
