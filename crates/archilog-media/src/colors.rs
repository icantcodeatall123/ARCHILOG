//! Dominant colors: the palette a person would name for the image, not only its largest areas.
//!
//! A small nearest-neighbour sample is counted into a 4-bit-per-channel histogram (nearest
//! sampling avoids inventing blended edge colors). Each bin is put in a family by its hue:
//! neutral, warm, green, blue, purple. Bins merge only inside their family, so the browns of a
//! stone wall are never averaged into the gray beside them. Every family that is a real part of
//! the image gets a place in the palette; the remaining places go by weight, where a colored
//! area counts for more than a gray one of the same size (D-144).

use fast_image_resize::ResizeAlg;
use image::DynamicImage;

use crate::resize::{fit_long_edge, resize};

/// Long edge of the sample the histogram is computed on.
const SAMPLE_EDGE: u32 = 96;
/// Bins of one family closer than this in Oklab are merged.
const MERGE_DISTANCE: f64 = 0.085;
/// Hue and chroma count this many times lightness when two colors are compared: two grays a
/// step apart are one color, a gray and a brown of the same lightness are two.
const CHROMA_WEIGHT: f64 = 2.2;
/// Clusters below this share of the sampled pixels are left out.
const MIN_SHARE: f64 = 0.008;
/// Below this Oklab chroma a color has no hue to speak of.
const NEUTRAL_CHROMA: f64 = 0.03;
/// How much more a colored area weighs than a gray one of the same size, per unit of chroma.
const SALIENCE: f64 = 25.0;
/// A family with at least this share of the image always has a color in the palette.
const FAMILY_SHARE: f64 = 0.05;
/// Two colors of one family closer than this compete for one place.
const SPREAD: f64 = 0.16;
/// The color shown for a cluster leans to its vivid part by this much (per chroma squared).
const VIVID: f64 = 600.0;

const FAMILIES: usize = 5;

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
}

/// Bins of one family that read as one color.
#[derive(Clone, Copy)]
struct Cluster {
    family: usize,
    n: f64,
    sum: [f64; 3],
    /// The same sum with vivid bins counted for more: the color shown.
    weight: f64,
    vivid: [f64; 3],
}

impl Cluster {
    fn new(family: usize) -> Self {
        Self {
            family,
            n: 0.0,
            sum: [0.0; 3],
            weight: 0.0,
            vivid: [0.0; 3],
        }
    }

    fn add(&mut self, bin: &Bin, lab: [f64; 3]) {
        let n = bin.n as f64;
        let m = bin.mean();
        let w = n * (1.0 + VIVID * (lab[1] * lab[1] + lab[2] * lab[2]));
        self.n += n;
        self.weight += w;
        for (i, channel) in m.iter().enumerate() {
            self.sum[i] += channel * n;
            self.vivid[i] += channel * w;
        }
    }

    fn lab(&self) -> [f64; 3] {
        oklab(self.sum.map(|v| v / self.n.max(1.0)))
    }

    fn shown(&self) -> [f64; 3] {
        self.vivid.map(|v| v / self.weight.max(1.0))
    }
}

/// sRGB (0 to 255) to Oklab: lightness, then green to red, then blue to yellow.
fn oklab(rgb: [f64; 3]) -> [f64; 3] {
    let [r, g, b] = rgb.map(|c| {
        let c = c / 255.0;
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    });
    let l = (0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b).cbrt();
    let m = (0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b).cbrt();
    let s = (0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b).cbrt();
    [
        0.210_454_255_3 * l + 0.793_617_785 * m - 0.004_072_046_8 * s,
        1.977_998_495_1 * l - 2.428_592_205 * m + 0.450_593_709_9 * s,
        0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766 * s,
    ]
}

fn chroma(lab: [f64; 3]) -> f64 {
    lab[1].hypot(lab[2])
}

/// 0 neutral, 1 warm (pink, red, orange, brown, yellow), 2 green, 3 cyan and blue, 4 purple
/// and magenta.
fn family(lab: [f64; 3]) -> usize {
    if chroma(lab) < NEUTRAL_CHROMA {
        return 0;
    }
    let hue = lab[2].atan2(lab[1]).to_degrees().rem_euclid(360.0);
    if !(115.0..350.0).contains(&hue) {
        1
    } else if hue < 180.0 {
        2
    } else if hue < 290.0 {
        3
    } else {
        4
    }
}

/// How far apart two colors look, hue and chroma counting for more than lightness.
fn apart(a: [f64; 3], b: [f64; 3]) -> f64 {
    let d = [
        a[0] - b[0],
        CHROMA_WEIGHT * (a[1] - b[1]),
        CHROMA_WEIGHT * (a[2] - b[2]),
    ];
    (d[0] * d[0] + d[1] * d[1] + d[2] * d[2]).sqrt()
}

/// Up to `max` dominant colors as `#rrggbb`, the largest area first. Transparent pixels are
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
    let total: f64 = filled.iter().map(|b| b.n as f64).sum();
    if total == 0.0 || max == 0 {
        return vec![];
    }

    // Merge each bin into the nearest cluster of its own family, largest bins first.
    let mut clusters: Vec<Cluster> = Vec::new();
    for bin in &filled {
        let lab = oklab(bin.mean());
        let fam = family(lab);
        let nearest = clusters
            .iter_mut()
            .filter(|c| c.family == fam)
            .map(|c| (apart(c.lab(), lab), c))
            .min_by(|a, b| a.0.total_cmp(&b.0));
        match nearest {
            Some((d, c)) if d <= MERGE_DISTANCE => c.add(bin, lab),
            _ => {
                let mut c = Cluster::new(fam);
                c.add(bin, lab);
                clusters.push(c);
            }
        }
    }

    // What each cluster and each family weighs: its share, counted for more the more colored.
    let mass = |c: &Cluster| (c.n / total) * (1.0 + SALIENCE * chroma(c.lab()));
    let mut family_share = [0.0; FAMILIES];
    let mut family_mass = [0.0; FAMILIES];
    let mut lists: [Vec<Cluster>; FAMILIES] = Default::default();
    for c in &clusters {
        family_share[c.family] += c.n / total;
        family_mass[c.family] += mass(c);
        if c.n / total >= MIN_SHARE {
            lists[c.family].push(*c);
        }
    }
    for list in &mut lists {
        list.sort_by(|a, b| mass(b).total_cmp(&mass(a)));
    }

    // Places: one for every family that is a real part of the image, heaviest first; the rest
    // by weight, each further place of a family counting for less (divisors 1, 3, 5).
    let mut order: Vec<usize> = (0..FAMILIES).filter(|f| !lists[*f].is_empty()).collect();
    order.sort_by(|a, b| family_mass[*b].total_cmp(&family_mass[*a]));
    let mut places = [0usize; FAMILIES];
    let mut left = max;
    for &f in &order {
        if left > 0 && family_share[f] >= FAMILY_SHARE {
            places[f] = 1;
            left -= 1;
        }
    }
    while left > 0 {
        let claim = |f: usize| family_mass[f] / (2 * places[f] + 1) as f64;
        let Some(f) = order
            .iter()
            .copied()
            .filter(|&f| places[f] < lists[f].len())
            .reduce(|best, f| if claim(f) > claim(best) { f } else { best })
        else {
            break;
        };
        places[f] += 1;
        left -= 1;
    }

    // Inside a family, the heaviest cluster first, then the heaviest that is not a shade of one
    // already taken.
    let mut picked: Vec<Cluster> = Vec::new();
    for f in order {
        let mut pool = std::mem::take(&mut lists[f]);
        let mut mine: Vec<Cluster> = Vec::new();
        while mine.len() < places[f] && !pool.is_empty() {
            let score = |c: &Cluster| {
                let near = mine
                    .iter()
                    .map(|m| apart(m.lab(), c.lab()))
                    .fold(f64::INFINITY, f64::min);
                mass(c) * (near / SPREAD).min(1.0)
            };
            let best = (0..pool.len())
                .reduce(|best, i| {
                    if score(&pool[i]) > score(&pool[best]) {
                        i
                    } else {
                        best
                    }
                })
                .unwrap_or(0);
            mine.push(pool.remove(best));
        }
        picked.extend(mine);
    }

    picked.sort_by(|a, b| b.n.total_cmp(&a.n));
    picked
        .iter()
        .map(|c| {
            let [r, g, b] = c.shown().map(|v| v.round().clamp(0.0, 255.0) as u8);
            format!("#{r:02x}{g:02x}{b:02x}")
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage, Rgba, RgbaImage};

    fn hex_to_rgb(s: &str) -> [f64; 3] {
        let v = |i: usize| f64::from(u8::from_str_radix(&s[i..i + 2], 16).unwrap());
        [v(1), v(3), v(5)]
    }

    fn distance(a: [f64; 3], b: [f64; 3]) -> f64 {
        ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2) + (a[2] - b[2]).powi(2)).sqrt()
    }

    fn families(colors: &[String]) -> Vec<usize> {
        colors
            .iter()
            .map(|c| family(oklab(hex_to_rgb(c))))
            .collect()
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

    /// A dark facade, a gray path, a pale wall and a blue sky fill most of the frame; a stone
    /// wall of mixed browns, none of them a large area, is a tenth of it. The wall is in the
    /// palette (D-144): before, its browns were averaged into the grays.
    #[test]
    fn a_mottled_brown_wall_is_in_the_palette() {
        let browns = [
            [150u8, 105, 70],
            [120, 95, 75],
            [165, 120, 80],
            [105, 80, 60],
        ];
        let img = RgbImage::from_fn(200, 100, |x, y| {
            Rgb(match y {
                0..30 => [140, 180, 225], // sky
                30..55 => [34, 34, 32],   // facade
                55..65 => browns[((x / 3 + y) % 4) as usize],
                65..85 => [150, 148, 145], // path
                _ => [95, 96, 96],         // shadow
            })
        });
        let colors = dominant(&DynamicImage::ImageRgb8(img), 5);
        let fams = families(&colors);
        assert!(fams.contains(&1), "a warm color: {colors:?}");
        assert!(fams.contains(&3), "the sky: {colors:?}");
        assert!(fams.contains(&0), "a neutral: {colors:?}");
        assert!(colors.len() <= 5);
    }

    /// One small, strongly colored thing in a gray photo is still one of its colors.
    #[test]
    fn a_red_door_in_a_gray_photo() {
        let img = RgbImage::from_fn(200, 100, |x, y| {
            Rgb(if (90..110).contains(&x) && (60..80).contains(&y) {
                [200, 40, 30]
            } else {
                let v = 60 + ((y / 25) as u8) * 45;
                [v, v, v]
            })
        });
        let colors = dominant(&DynamicImage::ImageRgb8(img), 5);
        assert!(families(&colors).contains(&1), "{colors:?}");
        // The grays still lead: largest area first.
        assert_eq!(family(oklab(hex_to_rgb(&colors[0]))), 0, "{colors:?}");
    }
}
