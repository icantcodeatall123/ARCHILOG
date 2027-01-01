//! ImageIO decoding for HEIC, HEIF, and AVIF on macOS, from bytes in memory. The codecs are part
//! of the system, so none is ever missing.

use std::ffi::c_void;

use archilog_core::geometry::ExifOrientation;
use image::RgbaImage;
use objc2::rc::autoreleasepool;
use objc2_core_foundation::{
    CFBoolean, CFData, CFDictionary, CFNumber, CFRetained, CFString, CFType, CGPoint, CGRect,
    CGSize,
};
use objc2_core_graphics::{
    CGBitmapContextCreate, CGBlendMode, CGColorSpace, CGContext, CGImage, CGImageAlphaInfo,
    kCGColorSpaceSRGB,
};
use objc2_image_io::{
    CGImageSource, kCGImagePropertyOrientation, kCGImagePropertyPixelHeight,
    kCGImagePropertyPixelWidth, kCGImageSourceShouldCache,
};

use crate::decode::MAX_ALLOC;
use crate::{MediaError, MediaResult};

/// Stored size and orientation, without decoding pixels.
///
/// The container's `irot`/`imir` transforms come back as the orientation, and the pixels as they
/// are stored. (WIC applies them itself and reports 1, so both lead to the same picture.) An EXIF
/// orientation inside a HEIC is not read on top: ImageIO ignores it in favour of `irot`, as HEIF
/// readers must.
pub fn probe(bytes: &[u8], ext: &str) -> MediaResult<(u32, u32, ExifOrientation)> {
    autoreleasepool(|_| {
        let source = source(bytes, ext)?;
        facts(&source, ext)
    })
}

/// Decode the first image to 8-bit RGBA.
pub fn decode(bytes: &[u8], ext: &str) -> MediaResult<(RgbaImage, ExifOrientation)> {
    autoreleasepool(|_| {
        let source = source(bytes, ext)?;
        let (w, h, orientation) = facts(&source, ext)?;
        let len = u64::from(w) * u64::from(h) * 4;
        if len > MAX_ALLOC {
            return Err(MediaError::Unsupported(format!(
                "{ext}: image too large ({w}x{h})"
            )));
        }
        // SAFETY: the source is valid, and no options are passed.
        let image = unsafe { source.image_at_index(0, None) }
            .ok_or_else(|| MediaError::Corrupt(format!("{ext}: can't be decoded")))?;
        let pixels = draw(&image, w, h)
            .ok_or_else(|| MediaError::Corrupt(format!("{ext}: can't be drawn")))?;
        Ok((pixels, orientation))
    })
}

fn source(bytes: &[u8], ext: &str) -> MediaResult<CFRetained<CGImageSource>> {
    let data = CFData::from_bytes(bytes);
    // SAFETY: a constant of the framework.
    let key = unsafe { kCGImageSourceShouldCache };
    let options = CFDictionary::from_slices(&[key], &[CFBoolean::new(false)]);
    // SAFETY: the options have the types ImageIO documents for them.
    unsafe { CGImageSource::with_data(&data, Some(options.as_opaque())) }
        .ok_or_else(|| MediaError::Corrupt(format!("{ext}: not an image")))
}

fn facts(source: &CGImageSource, ext: &str) -> MediaResult<(u32, u32, ExifOrientation)> {
    // SAFETY: the source is valid, and ImageIO documents the keys as strings and the values as
    // Core Foundation types.
    let properties = unsafe {
        source
            .properties_at_index(0, None)
            .map(|p| CFRetained::cast_unchecked::<CFDictionary<CFString, CFType>>(p))
    }
    .ok_or_else(|| MediaError::Corrupt(format!("{ext}: no image in the file")))?;
    let number = |key: &CFString| {
        properties
            .get(key)
            .and_then(|v| v.downcast_ref::<CFNumber>()?.as_i64())
            .and_then(|n| u32::try_from(n).ok())
            .filter(|n| *n > 0)
    };
    // SAFETY: constants of the framework.
    let (w, h, orientation) = unsafe {
        (
            number(kCGImagePropertyPixelWidth),
            number(kCGImagePropertyPixelHeight),
            number(kCGImagePropertyOrientation),
        )
    };
    let (Some(w), Some(h)) = (w, h) else {
        return Err(MediaError::Corrupt(format!("{ext}: zero-sized image")));
    };
    let orientation = match orientation {
        Some(v @ 1..=8) => ExifOrientation::new(v as u16),
        _ => ExifOrientation::NORMAL,
    };
    Ok((w, h, orientation))
}

/// The pixels in sRGB, which is what the thumbnails are in: an iPhone photo has the wider Display
/// P3, and would look dull with its numbers taken for sRGB.
fn draw(image: &CGImage, w: u32, h: u32) -> Option<RgbaImage> {
    let (width, height) = (w as usize, h as usize);
    let mut buf = vec![0u8; width * height * 4];
    // SAFETY: a constant of the framework.
    let space = CGColorSpace::with_name(Some(unsafe { kCGColorSpaceSRGB }))?;
    // SAFETY: the buffer holds height rows of width * 4 bytes, and outlives the context, which is
    // dropped at the end of this block.
    {
        let context = unsafe {
            CGBitmapContextCreate(
                buf.as_mut_ptr().cast::<c_void>(),
                width,
                height,
                8,
                width * 4,
                Some(&space),
                CGImageAlphaInfo::PremultipliedLast.0,
            )
        }?;
        let all = CGRect::new(
            CGPoint::new(0.0, 0.0),
            CGSize::new(f64::from(w), f64::from(h)),
        );
        CGContext::set_blend_mode(Some(&context), CGBlendMode::Copy);
        CGContext::draw_image(Some(&context), all, Some(image));
    }
    // A context can't draw with the alpha apart, so it is divided out again.
    for px in buf.as_chunks_mut::<4>().0 {
        let a = u32::from(px[3]);
        if a != 0 && a != 255 {
            for c in &mut px[..3] {
                *c = ((u32::from(*c) * 255 + a / 2) / a).min(255) as u8;
            }
        }
    }
    RgbaImage::from_raw(w, h, buf)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn garbage_is_corrupt() {
        for (bytes, ext) in [
            (&b"not an image"[..], "heic"),
            (b"\0\0\0\x18ftypheic\0\0\0\0mif1heic garbage", "heic"),
            (b"\0\0\0\x1cftypavif\0\0\0\0avifmif1miaf", "avif"),
        ] {
            assert!(matches!(probe(bytes, ext), Err(MediaError::Corrupt(_))));
            assert!(matches!(decode(bytes, ext), Err(MediaError::Corrupt(_))));
        }
    }
}
