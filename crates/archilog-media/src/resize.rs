//! Resizing with fast_image_resize, and orientation applied after resizing (cheaper than
//! rotating the full-size image first).

use archilog_core::geometry::ExifOrientation;
use fast_image_resize::{FilterType, ResizeAlg, ResizeOptions, Resizer};
use image::DynamicImage;
use image::metadata::Orientation;

use crate::{MediaError, MediaResult};

/// Size that fits `long_edge` on the longer side, keeping the aspect ratio. Never upscales.
pub(crate) fn fit_long_edge(w: u32, h: u32, long_edge: u32) -> (u32, u32) {
    let long_edge = long_edge.max(1);
    let long = w.max(h);
    if long <= long_edge {
        return (w.max(1), h.max(1));
    }
    let scale = f64::from(long_edge) / f64::from(long);
    let fit = |v: u32| ((f64::from(v) * scale).round() as u32).clamp(1, long_edge);
    if w >= h {
        (long_edge, fit(h))
    } else {
        (fit(w), long_edge)
    }
}

/// Resize an 8-bit RGB or RGBA image to exactly `w` × `h` (Lanczos3, alpha-aware).
pub(crate) fn resize(
    img: &DynamicImage,
    w: u32,
    h: u32,
    alg: ResizeAlg,
) -> MediaResult<DynamicImage> {
    if img.width() == w && img.height() == h {
        return Ok(img.clone());
    }
    let mut dst = DynamicImage::new(w, h, img.color());
    Resizer::new()
        .resize(img, &mut dst, &ResizeOptions::new().resize_alg(alg))
        .map_err(|e| MediaError::Encode(format!("resize: {e}")))?;
    Ok(dst)
}

pub(crate) const LANCZOS: ResizeAlg = ResizeAlg::Convolution(FilterType::Lanczos3);

/// Resize a raw (stored) image so its ORIENTED long edge is at most `long_edge`, then apply the
/// orientation. The result is in oriented (display) space.
pub(crate) fn oriented_resize(
    raw: &DynamicImage,
    orientation: ExifOrientation,
    long_edge: u32,
) -> MediaResult<DynamicImage> {
    let (ow, oh) = orientation.oriented_dims(raw.width(), raw.height());
    let (tw, th) = fit_long_edge(ow, oh, long_edge);
    let (rw, rh) = if orientation.swaps_dims() {
        (th, tw)
    } else {
        (tw, th)
    };
    let mut out = resize(raw, rw, rh, LANCZOS)?;
    out.apply_orientation(
        Orientation::from_exif(orientation.0).unwrap_or(Orientation::NoTransforms),
    );
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fits_without_upscaling() {
        assert_eq!(fit_long_edge(120, 80, 512), (120, 80));
        assert_eq!(fit_long_edge(4000, 3000, 512), (512, 384));
        assert_eq!(fit_long_edge(3000, 4000, 512), (384, 512));
        assert_eq!(fit_long_edge(10000, 10, 100), (100, 1));
        assert_eq!(fit_long_edge(512, 512, 512), (512, 512));
        assert_eq!(fit_long_edge(10, 10, 0), (1, 1));
    }

    #[test]
    fn orientation_is_applied_after_resize() {
        // Raw 40x20 with a white left half; orientation 6 rotates 90° clockwise, so the white
        // half ends up on top of a 10x20 result.
        let mut raw = image::RgbImage::new(40, 20);
        for (x, _, p) in raw.enumerate_pixels_mut() {
            *p = if x < 20 {
                image::Rgb([255, 255, 255])
            } else {
                image::Rgb([0, 0, 0])
            };
        }
        let out =
            oriented_resize(&DynamicImage::ImageRgb8(raw), ExifOrientation::new(6), 20).unwrap();
        assert_eq!((out.width(), out.height()), (10, 20));
        let rgb = out.to_rgb8();
        assert!(rgb.get_pixel(5, 2)[0] > 200);
        assert!(rgb.get_pixel(5, 17)[0] < 50);
    }
}
