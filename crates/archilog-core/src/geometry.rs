//! Region geometry. Boxes are stored as normalized numbers (0..1) in the ORIENTED image space
//! (after EXIF orientation). The UI scales them with CSS; the media crate maps them to pixels.

use serde::{Deserialize, Serialize};
use specta::Type;

/// A normalized rectangle: top-left corner and size, each in 0..=1 of the oriented image.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, Type)]
pub struct NormRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A pixel rectangle in some image space.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct PxRect {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

/// Minimum box size in pixels at the preview resolution (long edge 2560 px).
pub const MIN_BOX_PX_AT_PREVIEW: f64 = 8.0;
pub const PREVIEW_LONG_EDGE: u32 = 2560;

impl NormRect {
    /// Clamp into the unit square, keep a positive size, and enforce the minimum size for an
    /// image of `width` × `height` oriented pixels.
    pub fn clamped(self, width: u32, height: u32) -> Self {
        let (min_w, min_h) = min_norm_size(width, height);
        let mut w = finite_or(self.w, min_w).abs().clamp(min_w, 1.0);
        let mut h = finite_or(self.h, min_h).abs().clamp(min_h, 1.0);
        let x = finite_or(self.x, 0.0).clamp(0.0, 1.0 - w);
        let y = finite_or(self.y, 0.0).clamp(0.0, 1.0 - h);
        w = w.min(1.0 - x);
        h = h.min(1.0 - y);
        Self { x, y, w, h }
    }

    /// Map to pixels in an image of `width` × `height`, rounding outward, clamped to the image.
    pub fn to_px(self, width: u32, height: u32) -> PxRect {
        let (wf, hf) = (width as f64, height as f64);
        // A tiny epsilon keeps floating-point noise (0.1 + 0.2) from adding a pixel.
        const EPS: f64 = 1e-6;
        let x0 = (self.x * wf + EPS).floor().clamp(0.0, wf);
        let y0 = (self.y * hf + EPS).floor().clamp(0.0, hf);
        let x1 = ((self.x + self.w) * wf - EPS).ceil().clamp(0.0, wf);
        let y1 = ((self.y + self.h) * hf - EPS).ceil().clamp(0.0, hf);
        let w = (x1 - x0).max(1.0).min(wf - x0).max(0.0);
        let h = (y1 - y0).max(1.0).min(hf - y0).max(0.0);
        PxRect {
            x: x0 as u32,
            y: y0 as u32,
            w: w as u32,
            h: h as u32,
        }
    }

    /// Back from pixels to normalized.
    pub fn from_px(px: PxRect, width: u32, height: u32) -> Self {
        let (wf, hf) = (width.max(1) as f64, height.max(1) as f64);
        Self {
            x: px.x as f64 / wf,
            y: px.y as f64 / hf,
            w: px.w as f64 / wf,
            h: px.h as f64 / hf,
        }
    }

    /// Grow by `padding` (fraction of the box size, e.g. 0.1 = 10 %) on every side, limited by
    /// the image edges.
    pub fn padded(self, padding: f64) -> Self {
        let p = padding.max(0.0);
        let dx = self.w * p;
        let dy = self.h * p;
        let x0 = (self.x - dx).max(0.0);
        let y0 = (self.y - dy).max(0.0);
        let x1 = (self.x + self.w + dx).min(1.0);
        let y1 = (self.y + self.h + dy).min(1.0);
        Self {
            x: x0,
            y: y0,
            w: x1 - x0,
            h: y1 - y0,
        }
    }

    pub fn aspect(self, width: u32, height: u32) -> f64 {
        let w = self.w * width as f64;
        let h = self.h * height as f64;
        if h <= 0.0 { 1.0 } else { w / h }
    }
}

fn finite_or(v: f64, fallback: f64) -> f64 {
    if v.is_finite() { v } else { fallback }
}

/// Minimum normalized width and height so the box is at least 8 px at preview resolution.
pub fn min_norm_size(width: u32, height: u32) -> (f64, f64) {
    let long = width.max(height).max(1) as f64;
    let scale = (PREVIEW_LONG_EDGE as f64 / long).min(1.0);
    let pw = (width.max(1) as f64 * scale).max(1.0);
    let ph = (height.max(1) as f64 * scale).max(1.0);
    (
        (MIN_BOX_PX_AT_PREVIEW / pw).min(1.0),
        (MIN_BOX_PX_AT_PREVIEW / ph).min(1.0),
    )
}

/// Allowed crop paddings (fractions of the box size).
pub const CROP_PADDINGS: [f64; 4] = [0.0, 0.05, 0.10, 0.25];

/// EXIF orientation (1..=8). Transforms between the stored (raw) pixel grid and the oriented
/// (display) grid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
pub struct ExifOrientation(pub u8);

impl ExifOrientation {
    pub const NORMAL: Self = Self(1);

    pub fn new(v: u16) -> Self {
        if (1..=8).contains(&v) {
            Self(v as u8)
        } else {
            Self::NORMAL
        }
    }

    /// True when the oriented image swaps width and height (orientations 5..=8).
    pub fn swaps_dims(self) -> bool {
        self.0 >= 5
    }

    /// Oriented dimensions from raw dimensions.
    pub fn oriented_dims(self, raw_w: u32, raw_h: u32) -> (u32, u32) {
        if self.swaps_dims() {
            (raw_h, raw_w)
        } else {
            (raw_w, raw_h)
        }
    }

    /// Map a point in oriented space (pixel centers, 0..ow, 0..oh) to raw space.
    /// Raw size is `raw_w` × `raw_h`.
    pub fn oriented_to_raw(self, ox: f64, oy: f64, raw_w: f64, raw_h: f64) -> (f64, f64) {
        // Inverse of raw_to_oriented, per EXIF spec (TIFF 6 orientation tag).
        match self.0 {
            2 => (raw_w - ox, oy),
            3 => (raw_w - ox, raw_h - oy),
            4 => (ox, raw_h - oy),
            5 => (oy, ox),
            6 => (oy, raw_h - ox),
            7 => (raw_w - oy, raw_h - ox),
            8 => (raw_w - oy, ox),
            _ => (ox, oy),
        }
    }

    /// Map a point in raw space to oriented space.
    pub fn raw_to_oriented(self, rx: f64, ry: f64, raw_w: f64, raw_h: f64) -> (f64, f64) {
        match self.0 {
            2 => (raw_w - rx, ry),
            3 => (raw_w - rx, raw_h - ry),
            4 => (rx, raw_h - ry),
            5 => (ry, rx),
            6 => (raw_h - ry, rx),
            7 => (raw_h - ry, raw_w - rx),
            8 => (ry, raw_w - rx),
            _ => (rx, ry),
        }
    }

    /// Map a normalized rect in oriented space to a normalized rect in raw space.
    pub fn oriented_rect_to_raw(self, r: NormRect) -> NormRect {
        let (ax, ay) = self.oriented_to_raw(r.x, r.y, 1.0, 1.0);
        let (bx, by) = self.oriented_to_raw(r.x + r.w, r.y + r.h, 1.0, 1.0);
        NormRect {
            x: ax.min(bx),
            y: ay.min(by),
            w: (ax - bx).abs(),
            h: (ay - by).abs(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn clamps_into_image() {
        let r = NormRect {
            x: 0.9,
            y: -0.2,
            w: 0.5,
            h: 0.5,
        }
        .clamped(1000, 1000);
        assert!(r.x >= 0.0 && r.y >= 0.0 && r.x + r.w <= 1.0 + 1e-12 && r.y + r.h <= 1.0 + 1e-12);
        assert!((r.w - 0.5).abs() < 1e-9);
        let tiny = NormRect {
            x: 0.5,
            y: 0.5,
            w: 0.0,
            h: 0.0,
        }
        .clamped(2560, 1280);
        assert!((tiny.w * 2560.0 - 8.0).abs() < 1e-6);
        assert!((tiny.h * 1280.0 - 8.0).abs() < 1e-6);
        let nan = NormRect {
            x: f64::NAN,
            y: 0.1,
            w: 0.2,
            h: f64::INFINITY,
        }
        .clamped(100, 100);
        assert!(nan.x.is_finite() && nan.h.is_finite());
    }

    #[test]
    fn padding_is_limited_by_edges() {
        let r = NormRect {
            x: 0.0,
            y: 0.4,
            w: 0.2,
            h: 0.2,
        }
        .padded(0.25);
        assert_eq!(r.x, 0.0);
        assert!((r.y - 0.35).abs() < 1e-12);
        assert!((r.w - 0.25).abs() < 1e-12);
        assert!((r.h - 0.3).abs() < 1e-12);
    }

    #[test]
    fn orientation_dims() {
        assert_eq!(
            ExifOrientation::new(6).oriented_dims(4000, 3000),
            (3000, 4000)
        );
        assert_eq!(
            ExifOrientation::new(3).oriented_dims(4000, 3000),
            (4000, 3000)
        );
        assert_eq!(ExifOrientation::new(0), ExifOrientation::NORMAL);
    }

    #[test]
    fn orientation_round_trips() {
        for o in 1..=8 {
            let o = ExifOrientation::new(o);
            let (rw, rh) = (40.0, 30.0);
            let (ow, oh) = if o.swaps_dims() { (rh, rw) } else { (rw, rh) };
            for (ox, oy) in [(0.0, 0.0), (ow, 0.0), (0.0, oh), (5.0, 7.0)] {
                let (rx, ry) = o.oriented_to_raw(ox, oy, rw, rh);
                let (bx, by) = o.raw_to_oriented(rx, ry, rw, rh);
                assert!(
                    (bx - ox).abs() < 1e-9 && (by - oy).abs() < 1e-9,
                    "orientation {}",
                    o.0
                );
            }
        }
    }

    proptest! {
        #[test]
        fn norm_px_norm_round_trip_within_one_pixel(
            width in 16u32..9000, height in 16u32..9000,
            x in 0.0f64..0.95, y in 0.0f64..0.95, w in 0.01f64..1.0, h in 0.01f64..1.0,
        ) {
            let r = NormRect { x, y, w, h }.clamped(width, height);
            let px = r.to_px(width, height);
            prop_assert!(px.x + px.w <= width && px.y + px.h <= height);
            let back = NormRect::from_px(px, width, height);
            let tol_x = 1.0 / width as f64 + 1e-9;
            let tol_y = 1.0 / height as f64 + 1e-9;
            prop_assert!((back.x - r.x).abs() <= tol_x);
            prop_assert!((back.y - r.y).abs() <= tol_y);
            prop_assert!(((back.x + back.w) - (r.x + r.w)).abs() <= tol_x);
            prop_assert!(((back.y + back.h) - (r.y + r.h)).abs() <= tol_y);
            // Rounding outward: the pixel rect covers the normalized rect.
            prop_assert!(back.x <= r.x + 1e-9 && back.x + back.w >= r.x + r.w - 1e-9);
        }
    }
}
