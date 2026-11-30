//! Dominant colors: a 4-bit-per-channel histogram of a small nearest-neighbour sample, with
//! close bins merged. Nearest sampling avoids inventing blended edge colors.

use fast_image_resize::ResizeAlg;
use image::DynamicImage;

use crate::resize::{fit_long_edge, resize};

/// Long edge of the sample the histogram is computed on.
const SAMPLE_EDGE: u32 = 64;
/// Bins whose mean colors are closer than this (Euclidean RGB) are merged.
const MERGE_DISTANCE: f64 = 40.0;
/// Clusters below this share of the sampled pixels are left out.
const MIN_SHARE: f64 = 0.02;

#[derive(Clone, Copy, Default)]
struct Bin {
    n: u64,
    r: u64,
    g: u64,
    b: u64,
}

impl Bin {
    fn mean(&self) -> [f64; 3] {
        let n = self.n.max(1) as f64;
        [self.r as f64 / n, self.g as f64 / n, self.b as f64 / n]
    }

    fn add(&mut self, o: &Bin) {
        self.n += o.n;
        self.r += o.r;
        self.g += o.g;
        self.b += o.b;
    }
}

/// Up to `max` dominant colors as `#rrggbb`, most frequent first. Transparent pixels are
/// ignored.
pub(crate) fn dominant(img: &DynamicImage, max: usize) -> Vec<String> {
    let (w, h) = fit_long_edge(img.width(), img.height(), SAMPLE_EDGE);
    let Ok(sample) = resize(img, w, h, ResizeAlg::Nearest) else {
        return vec![];
    };
    let rgba = sample.to_rgba8();

    let mut bins = vec![Bin::default(); 4096];
    for p in rgba.pixels() {
        let [r, g, b, a] = p.0;
        if a < 128 {
            continue;
        }
        let i = (usize::from(r >> 4) << 8) | (usize::from(g >> 4) << 4) | usize::from(b >> 4);
        let bin = &mut bins[i];
        bin.n += 1;
        bin.r += u64::from(r);
        bin.g += u64::from(g);
        bin.b += u64::from(b);
    }

    let mut filled: Vec<Bin> = bins.into_iter().filter(|b| b.n > 0).collect();
    filled.sort_by_key(|b| std::cmp::Reverse(b.n));
    let total: u64 = filled.iter().map(|b| b.n).sum();
    if total == 0 {
        return vec![];
    }

    let mut clusters: Vec<Bin> = Vec::new();
    for bin in &filled {
        let m = bin.mean();
        match clusters
            .iter_mut()
            .find(|c| distance(c.mean(), m) <= MERGE_DISTANCE)
        {
            Some(c) => c.add(bin),
            None => clusters.push(*bin),
        }
    }
    clusters.sort_by_key(|c| std::cmp::Reverse(c.n));
    clusters
        .iter()
        .filter(|c| c.n as f64 / total as f64 >= MIN_SHARE)
        .take(max)
        .map(|c| {
            let [r, g, b] = c.mean().map(|v| v.round().clamp(0.0, 255.0) as u8);
            format!("#{r:02x}{g:02x}{b:02x}")
        })
        .collect()
}

fn distance(a: [f64; 3], b: [f64; 3]) -> f64 {
    ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage, Rgba, RgbaImage};

    fn hex_to_rgb(s: &str) -> [f64; 3] {
        let v = |i: usize| f64::from(u8::from_str_radix(&s[i..i + 2], 16).unwrap());
        [v(1), v(3), v(5)]
    }

    #[test]
    fn two_colors_larger_area_first() {
        let blue = [20u8, 90, 200];
        let orange = [230u8, 120, 20];
        let img = RgbImage::from_fn(300, 100, |x, _| Rgb(if x < 200 { blue } else { orange }));
        let colors = dominant(&DynamicImage::ImageRgb8(img), 5);
        assert_eq!(colors.len(), 2, "{colors:?}");
        assert!(
            distance(hex_to_rgb(&colors[0]), blue.map(f64::from)) < 3.0,
            "{colors:?}"
        );
        assert!(
            distance(hex_to_rgb(&colors[1]), orange.map(f64::from)) < 3.0,
            "{colors:?}"
        );

        // Swap the areas: orange first.
        let img = RgbImage::from_fn(300, 100, |x, _| Rgb(if x < 80 { blue } else { orange }));
        let colors = dominant(&DynamicImage::ImageRgb8(img), 5);
        assert_eq!(colors[0], "#e67814");
        assert_eq!(colors[1], "#145ac8");
    }

    #[test]
    fn close_shades_merge_and_transparency_is_ignored() {
        let img = RgbaImage::from_fn(100, 100, |x, y| {
            if y < 50 {
                Rgba([200, 30, 30, 0]) // transparent: ignored
            } else if x < 50 {
                Rgba([100, 100, 100, 255])
            } else {
                Rgba([108, 104, 100, 255])
            }
        });
        let colors = dominant(&DynamicImage::ImageRgba8(img), 5);
        assert_eq!(colors.len(), 1, "{colors:?}");
        let fully_transparent = RgbaImage::from_pixel(10, 10, Rgba([0, 0, 0, 0]));
        assert!(dominant(&DynamicImage::ImageRgba8(fully_transparent), 5).is_empty());
    }

    #[test]
    fn at_most_max_colors() {
        let img = RgbImage::from_fn(50, 10, |x, _| {
            let v = (x / 10) as u8;
            Rgb([v * 60, 255 - v * 60, (v % 2) * 255])
        });
        assert_eq!(dominant(&DynamicImage::ImageRgb8(img.clone()), 3).len(), 3);
        assert_eq!(dominant(&DynamicImage::ImageRgb8(img), 5).len(), 5);
    }
}
