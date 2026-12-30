//! Finds the piece in a photo of art (D-170): the painting on its wall, the sculpture in its room.
//!
//! Local and quick, so new art is framed the moment it is added. It answers only when the photo
//! is plain: a wall reaches every edge and one thing stands clear of it. In any other photo it
//! says nothing, the whole photo stays, and the user's Claude or the user frames it.

use std::collections::VecDeque;

use archilog_core::geometry::NormRect;
use image::{DynamicImage, RgbImage};

use crate::resize::{LANCZOS, fit_long_edge, resize};

/// Long edge of the copy that is searched. The frame is exact to about half a percent, and the
/// grain of a wall is averaged away.
const SEARCH_EDGE: u32 = 224;

/// Largest step between two neighbours of one wall, 0..255. The light on a wall changes by far
/// less from pixel to pixel at this size, and the edge of a canvas by more.
const WALL_STEP: f32 = 7.0;

/// How far a wall may drift from where it met the photo's edge: a lot in brightness (a spotlight,
/// a shaded corner), little in colour.
const WALL_LIGHT: f32 = 70.0;
const WALL_COLOUR: f32 = 16.0;

/// A ground more colourful than this is more likely the painting itself, seen without a wall (a
/// colour field), than a painted gallery wall.
const WALL_CHROMA: f32 = 42.0;

struct Pixels {
    w: usize,
    h: usize,
    /// Brightness and two colour differences, each 0..255.
    yuv: Vec<[f32; 3]>,
}

impl Pixels {
    fn new(img: &RgbImage) -> Self {
        let yuv = img
            .pixels()
            .map(|p| {
                let [r, g, b] = p.0.map(f32::from);
                let y = 0.299 * r + 0.587 * g + 0.114 * b;
                [y, 0.564 * (b - y), 0.713 * (r - y)]
            })
            .collect();
        Self {
            w: img.width() as usize,
            h: img.height() as usize,
            yuv,
        }
    }

    fn neighbours(&self, i: usize) -> impl Iterator<Item = usize> + use<> {
        let (w, h) = (self.w, self.h);
        let (x, y) = (i % w, i / w);
        [
            (x > 0).then(|| i - 1),
            (x + 1 < w).then(|| i + 1),
            (y > 0).then(|| i - w),
            (y + 1 < h).then(|| i + w),
        ]
        .into_iter()
        .flatten()
    }

    fn on_edge(&self, i: usize) -> bool {
        let (x, y) = (i % self.w, i / self.w);
        x == 0 || y == 0 || x + 1 == self.w || y + 1 == self.h
    }

    /// Everything smooth that reaches an edge of the photo: wall, floor, ceiling.
    fn ground(&self) -> Vec<bool> {
        let mut ground = vec![false; self.yuv.len()];
        let mut queue = VecDeque::new();
        for i in 0..self.yuv.len() {
            if self.on_edge(i) {
                ground[i] = true;
                queue.push_back((i, self.yuv[i]));
            }
        }
        while let Some((i, seed)) = queue.pop_front() {
            for n in self.neighbours(i) {
                if ground[n] {
                    continue;
                }
                let next = self.yuv[n];
                let colour = (seed[1] - next[1]).hypot(seed[2] - next[2]);
                if self.step(i, n) <= WALL_STEP
                    && (seed[0] - next[0]).abs() <= WALL_LIGHT
                    && colour <= WALL_COLOUR
                {
                    ground[n] = true;
                    queue.push_back((n, seed));
                }
            }
        }
        ground
    }

    fn step(&self, a: usize, b: usize) -> f32 {
        (0..3)
            .map(|c| (self.yuv[a][c] - self.yuv[b][c]).abs())
            .fold(0.0, f32::max)
    }

    /// How much of the ground its three largest surfaces make up. A room has a wall, a floor and
    /// perhaps a ceiling; a painting that fills the photo has patches of colour all along its
    /// edges, and those are no wall.
    fn plainness(&self, ground: &[bool]) -> f32 {
        let mut seen = vec![false; ground.len()];
        let mut sizes = Vec::new();
        let mut stack = Vec::new();
        for start in 0..ground.len() {
            if !ground[start] || seen[start] {
                continue;
            }
            seen[start] = true;
            stack.push(start);
            let mut size = 0usize;
            while let Some(i) = stack.pop() {
                size += 1;
                for n in self.neighbours(i) {
                    if ground[n] && !seen[n] && self.step(i, n) <= WALL_STEP {
                        seen[n] = true;
                        stack.push(n);
                    }
                }
            }
            sizes.push(size);
        }
        sizes.sort_unstable_by(|a, b| b.cmp(a));
        let all: usize = sizes.iter().sum();
        sizes.iter().take(3).sum::<usize>() as f32 / all.max(1) as f32
    }
}

/// Remove what is only a pixel or two thick: skirting lines, wires, the seams of a wall.
fn without_threads(px: &Pixels, mask: &[bool]) -> Vec<bool> {
    let core: Vec<bool> = (0..mask.len())
        .map(|i| mask[i] && px.neighbours(i).all(|n| mask[n]))
        .collect();
    (0..mask.len())
        .map(|i| mask[i] && (core[i] || px.neighbours(i).any(|n| core[n])))
        .collect()
}

struct Shape {
    pixels: Vec<usize>,
    reaches_edge: bool,
}

/// The separate things standing on the ground.
fn shapes(px: &Pixels, mask: &[bool]) -> Vec<Shape> {
    let mut seen = vec![false; mask.len()];
    let mut out = Vec::new();
    for start in 0..mask.len() {
        if !mask[start] || seen[start] {
            continue;
        }
        let mut shape = Shape {
            pixels: vec![start],
            reaches_edge: false,
        };
        seen[start] = true;
        let mut next = 0;
        while next < shape.pixels.len() {
            let i = shape.pixels[next];
            next += 1;
            // The outermost pixels are always ground, so the ring just inside stands for the edge.
            shape.reaches_edge |= px.neighbours(i).any(|n| px.on_edge(n));
            for n in px.neighbours(i) {
                if mask[n] && !seen[n] {
                    seen[n] = true;
                    shape.pixels.push(n);
                }
            }
        }
        out.push(shape);
    }
    out.sort_by_key(|s| std::cmp::Reverse(s.pixels.len()));
    out
}

/// First and last pixel of a shape on each line, as lengths; `None` where it has none.
fn spans(lines: usize, points: impl Iterator<Item = (usize, usize)>) -> Vec<Option<usize>> {
    let mut ends: Vec<Option<(usize, usize)>> = vec![None; lines];
    for (line, at) in points {
        let e = ends[line].get_or_insert((at, at));
        *e = (e.0.min(at), e.1.max(at));
    }
    ends.into_iter()
        .map(|e| e.map(|(a, b)| b - a + 1))
        .collect()
}

/// The lines a shape really fills: a hook above a frame or the shadow under it is far shorter
/// than the frame, and is left out. Returns the first and last line, and how full they are.
fn body(spans: &[Option<usize>]) -> Option<(usize, usize, f32)> {
    let mut lengths: Vec<usize> = spans.iter().flatten().copied().collect();
    lengths.sort_unstable();
    let usual = *lengths.get(lengths.len() / 2)?;
    let long = |s: &Option<usize>| s.is_some_and(|s| s * 5 >= usual * 3);
    let first = spans.iter().position(long)?;
    let last = spans.iter().rposition(long)?;
    let widest = spans[first..=last].iter().flatten().max().copied()? as f32;
    let filled: f32 = spans[first..=last]
        .iter()
        .map(|s| s.unwrap_or(0) as f32 / widest)
        .sum();
    Some((first, last, filled / (last - first + 1) as f32))
}

/// [`find`] in an encoded image that is already the right way up: a cached thumbnail.
pub fn find_in(encoded: &[u8]) -> Option<NormRect> {
    find(&image::load_from_memory(encoded).ok()?)
}

/// Where the piece is, in the photo as it is shown. None when the photo is only the piece, or
/// when it is not clear what the piece is.
pub fn find(photo: &DynamicImage) -> Option<NormRect> {
    let (w, h) = fit_long_edge(photo.width(), photo.height(), SEARCH_EDGE);
    if w.min(h) < 32 {
        return None;
    }
    let small = resize(photo, w, h, LANCZOS).ok()?;
    let px = Pixels::new(&small.into_rgb8());
    let ground = px.ground();

    let chroma: f32 = {
        let (sum, n) = px
            .yuv
            .iter()
            .zip(&ground)
            .filter(|(_, g)| **g)
            .fold((0.0, 0.0), |(s, n), (c, _)| (s + c[1].hypot(c[2]), n + 1.0));
        sum / f32::max(n, 1.0)
    };
    if chroma > WALL_CHROMA || px.plainness(&ground) < 0.85 {
        return None;
    }

    let mask: Vec<bool> = ground.iter().map(|g| !g).collect();
    let mask = without_threads(&px, &mask);
    let shapes = shapes(&px, &mask);
    let piece = shapes.first().filter(|s| !s.reaches_edge)?;
    // Two things of about the same size: no telling which one the photo is of.
    if shapes
        .get(1)
        .is_some_and(|s| s.pixels.len() * 2 > piece.pixels.len())
    {
        return None;
    }

    let rows = spans(px.h, piece.pixels.iter().map(|i| (i / px.w, i % px.w)));
    let cols = spans(px.w, piece.pixels.iter().map(|i| (i % px.w, i / px.w)));
    let (top, bottom, rows_full) = body(&rows)?;
    let (left, right, cols_full) = body(&cols)?;
    let flat = rows_full.min(cols_full) >= 0.88;
    let (x0, y0, x1, y1) = if flat {
        (left, top, right + 1, bottom + 1)
    } else {
        // Not a rectangle: a sculpture, a shaped canvas. All of it, with some air around it.
        let first = |s: &[Option<usize>]| s.iter().position(Option::is_some);
        let last = |s: &[Option<usize>]| s.iter().rposition(Option::is_some);
        let air = SEARCH_EDGE as usize / 40;
        (
            first(&cols)?.saturating_sub(air),
            first(&rows)?.saturating_sub(air),
            (last(&cols)? + 1 + air).min(px.w),
            (last(&rows)? + 1 + air).min(px.h),
        )
    };
    let area = ((x1 - x0) * (y1 - y0)) as f32 / px.yuv.len() as f32;
    // Below, the photo is of the room; above, there is next to nothing to cut away.
    if !(0.06..=0.9).contains(&area) {
        return None;
    }

    // The rest of the photo has to be ground, or this is a room full of things.
    let (mut around, mut clear) = (0u32, 0u32);
    for (i, g) in ground.iter().enumerate() {
        let (x, y) = (i % px.w, i / px.w);
        if x < x0 || x >= x1 || y < y0 || y >= y1 {
            around += 1;
            clear += u32::from(*g);
        }
    }
    if (clear as f32) < around as f32 * 0.85 {
        return None;
    }

    let (w, h) = (px.w as f64, px.h as f64);
    Some(NormRect {
        x: x0 as f64 / w,
        y: y0 as f64 / h,
        w: (x1 - x0) as f64 / w,
        h: (y1 - y0) as f64 / h,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    /// A little noise, the same on every run.
    fn grain(x: u32, y: u32, amount: i32) -> i32 {
        let n = x
            .wrapping_mul(374_761_393)
            .wrapping_add(y.wrapping_mul(668_265_263));
        let n = (n ^ (n >> 13)).wrapping_mul(1_274_126_177);
        (n >> 16) as i32 % (2 * amount + 1) - amount
    }

    fn shade(c: [i32; 3], by: i32) -> Rgb<u8> {
        Rgb(c.map(|v| (v + by).clamp(0, 255) as u8))
    }

    /// A photo of `w` × `h`: a wall under a spotlight, a floor, and what `thing` puts in front.
    fn room(w: u32, h: u32, thing: impl Fn(f32, f32) -> Option<[i32; 3]>) -> DynamicImage {
        DynamicImage::ImageRgb8(RgbImage::from_fn(w, h, |x, y| {
            let (u, v) = (x as f32 / w as f32, y as f32 / h as f32);
            let light = (30.0 * (1.0 - ((u - 0.5).powi(2) + (v - 0.4).powi(2)) * 2.5)) as i32;
            match thing(u, v) {
                Some(c) => shade(c, grain(x, y, 6)),
                None if v > 0.85 => shade([120, 104, 90], light + grain(x, y, 5)),
                None => shade([205, 202, 196], light + grain(x, y, 5)),
            }
        }))
    }

    fn inside(u: f32, v: f32, r: NormRect) -> bool {
        let (u, v) = (f64::from(u), f64::from(v));
        u >= r.x && u < r.x + r.w && v >= r.y && v < r.y + r.h
    }

    fn close(found: Option<NormRect>, want: NormRect, by: f64) {
        let f = found.expect("a piece");
        for (a, b) in [
            (f.x, want.x),
            (f.y, want.y),
            (f.x + f.w, want.x + want.w),
            (f.y + f.h, want.y + want.h),
        ] {
            assert!((a - b).abs() <= by, "{f:?} is not {want:?}");
        }
    }

    const CANVAS: NormRect = NormRect {
        x: 0.24,
        y: 0.18,
        w: 0.48,
        h: 0.55,
    };

    /// Stripes in several colours, one of them the colour of the wall.
    fn painting(u: f32, v: f32) -> [i32; 3] {
        match ((u * 9.0) as i32 + (v * 5.0) as i32) % 4 {
            0 => [40, 60, 130],
            1 => [190, 60, 40],
            2 => [215, 212, 205],
            _ => [60, 110, 70],
        }
    }

    #[test]
    fn a_painting_on_a_wall() {
        let framed = |u, v| {
            let edge = NormRect {
                x: CANVAS.x + 0.012,
                y: CANVAS.y + 0.016,
                w: CANVAS.w - 0.024,
                h: CANVAS.h - 0.032,
            };
            inside(u, v, CANVAS).then(|| {
                if inside(u, v, edge) {
                    painting(u, v)
                } else {
                    [70, 50, 30]
                }
            })
        };
        close(find(&room(900, 600, framed)), CANVAS, 0.01);
        close(find(&room(480, 640, framed)), CANVAS, 0.01);
    }

    #[test]
    fn a_label_a_wire_and_a_shadow_are_not_the_piece() {
        let photo = room(900, 600, |u, v| {
            if inside(u, v, CANVAS) {
                return Some(painting(u + 0.05, v + 0.03).map(|c| c * 3 / 4));
            }
            let label = (0.78..0.84).contains(&u) && (0.5..0.55).contains(&v);
            let wire = (u - 0.48).abs() < 0.002 && v < CANVAS.y as f32;
            let shadow = (0.3..0.5).contains(&u) && (0.72..0.75).contains(&v);
            if label {
                Some([250, 250, 250])
            } else if wire || shadow {
                Some([90, 88, 84])
            } else {
                None
            }
        });
        close(find(&photo), CANVAS, 0.015);
    }

    #[test]
    fn a_sculpture_keeps_some_air() {
        let photo = room(600, 800, |u, v| {
            let body = ((u - 0.5) / 0.14).powi(2) + ((v - 0.42) / 0.25).powi(2) < 1.0;
            let foot = (0.42..0.58).contains(&u) && (0.6..0.8).contains(&v);
            (body || foot).then_some([70, 66, 60])
        });
        let f = find(&photo).expect("a piece");
        assert!(f.x < 0.36 && f.x > 0.28, "{f:?}");
        assert!(f.y < 0.17 && f.y > 0.1, "{f:?}");
        assert!(f.y + f.h > 0.8 && f.y + f.h < 0.87, "{f:?}");
    }

    /// The photos browser mode shows, with the frame they were drawn with. Their pictures cast a
    /// hard shadow down and to the right, which counts as part of the picture.
    #[test]
    fn the_demo_photos() {
        let at = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../public/fixtures");
        let open = |n: u32| image::open(at.join(format!("art-0{n}.png"))).unwrap();
        let r = |x, y, w, h| NormRect { x, y, w, h };
        close(find(&open(1)), r(0.27, 0.14, 0.46, 0.58), 0.03);
        close(find(&open(2)), r(0.2, 0.16, 0.6, 0.56), 0.03);
        close(find(&open(3)), r(0.27, 0.14, 0.46, 0.58), 0.03);
        assert_eq!(find(&open(4)), None, "no wall in this one");
        // Its plinth is as white as the wall, so only the figure stands clear.
        close(find(&open(5)), r(0.39, 0.1, 0.27, 0.58), 0.03);
        close(find(&open(8)), r(0.2, 0.16, 0.6, 0.56), 0.03);
    }

    #[test]
    fn says_nothing_when_it_is_not_clear() {
        let only_the_piece = room(800, 600, |u, v| Some(painting(u, v)));
        assert_eq!(find(&only_the_piece), None);

        let two = room(900, 500, |u, v| {
            let on = |from: f32| (from..from + 0.25).contains(&u) && (0.2..0.7).contains(&v);
            (on(0.15) || on(0.6)).then(|| painting(u, v))
        });
        assert_eq!(find(&two), None);

        let cut_off = room(800, 600, |u, v| {
            (u < 0.6 && v < 0.7).then(|| painting(u, v))
        });
        assert_eq!(find(&cut_off), None);

        let only_wall = room(800, 600, |_, _| None);
        assert_eq!(find(&only_wall), None);

        // A colour field seen without a wall: its own ground is not a wall.
        let field = DynamicImage::ImageRgb8(RgbImage::from_fn(600, 800, |x, y| {
            let on = (80..520).contains(&x) && (90..380).contains(&y);
            shade(
                if on { [230, 140, 40] } else { [190, 40, 30] },
                grain(x, y, 4),
            )
        }));
        assert_eq!(find(&field), None);

        assert_eq!(find(&DynamicImage::new_rgb8(20, 10)), None);
    }
}
