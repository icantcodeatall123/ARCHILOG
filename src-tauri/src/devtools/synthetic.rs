//! Synthetic demo library generator (developer tool). Writes N JPEG files into a temp folder
//! that is never one of your roots, with random aspect ratios (panoramas included), gradients
//! with a large number label, and some EXIF orientations. Allowlisted writer: it writes only
//! into its own demo folder (docs/DATA_SAFETY.md).

use std::path::{Path, PathBuf};

use image::{Rgb, RgbImage};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Profile {
    Small,
    Medium,
    Stress,
}

impl Profile {
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "small" => Some(Self::Small),
            "medium" => Some(Self::Medium),
            "stress" => Some(Self::Stress),
            _ => None,
        }
    }
    pub fn count(self) -> usize {
        match self {
            Self::Small => 200,
            Self::Medium => 5_000,
            Self::Stress => 100_000,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::Small => "small",
            Self::Medium => "medium",
            Self::Stress => "stress",
        }
    }
    /// Long edge of generated images: smaller for the stress profile to keep disk use sane.
    pub fn long_edge(self) -> u32 {
        match self {
            Self::Small | Self::Medium => 900,
            Self::Stress => 420,
        }
    }
}

/// Root of all demo data for a profile: `%TEMP%\archilog-demo\<profile>`.
pub fn demo_dir(profile: Profile) -> PathBuf {
    std::env::temp_dir()
        .join("archilog-demo")
        .join(profile.name())
}

/// Deterministic xorshift PRNG (no dependency, same library every run).
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }
    pub fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    pub fn below(&mut self, n: u64) -> u64 {
        self.next_u64() % n.max(1)
    }
    pub fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }
}

const ASPECTS: &[(u32, u32)] = &[
    (3, 2),
    (2, 3),
    (4, 3),
    (3, 4),
    (1, 1),
    (16, 9),
    (9, 16),
    (5, 4),
    (3, 1),
    (4, 1),
    (1, 3),
    (21, 9),
];

/// 5×7 bitmap digits.
const DIGITS: [[u8; 7]; 10] = [
    [0x0E, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0E],
    [0x04, 0x0C, 0x04, 0x04, 0x04, 0x04, 0x0E],
    [0x0E, 0x11, 0x01, 0x02, 0x04, 0x08, 0x1F],
    [0x1F, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0E],
    [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
    [0x1F, 0x10, 0x1E, 0x01, 0x01, 0x11, 0x0E],
    [0x06, 0x08, 0x10, 0x1E, 0x11, 0x11, 0x0E],
    [0x1F, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
    [0x0E, 0x11, 0x11, 0x0E, 0x11, 0x11, 0x0E],
    [0x0E, 0x11, 0x11, 0x0F, 0x01, 0x02, 0x0C],
];

fn draw_label(img: &mut RgbImage, text: &str, scale: u32, color: Rgb<u8>) {
    let (w, h) = img.dimensions();
    let glyph_w = 6 * scale;
    let total = glyph_w * text.len() as u32;
    let x0 = w.saturating_sub(total) / 2;
    let y0 = h.saturating_sub(7 * scale) / 2;
    for (i, ch) in text.chars().enumerate() {
        let Some(d) = ch.to_digit(10) else { continue };
        let rows = DIGITS[d as usize];
        for (ry, bits) in rows.iter().enumerate() {
            for rx in 0..5u32 {
                if bits & (0x10 >> rx) != 0 {
                    for dy in 0..scale {
                        for dx in 0..scale {
                            let x = x0 + i as u32 * glyph_w + rx * scale + dx;
                            let y = y0 + ry as u32 * scale + dy;
                            if x < w && y < h {
                                img.put_pixel(x, y, color);
                            }
                        }
                    }
                }
            }
        }
    }
}

/// Insert a minimal EXIF APP1 segment with an Orientation tag right after SOI.
pub fn with_orientation(jpeg: &[u8], orientation: u16) -> Vec<u8> {
    let mut app1 = vec![0xFF, 0xE1, 0x00, 0x22];
    app1.extend_from_slice(b"Exif\0\0");
    app1.extend_from_slice(b"II*\0");
    app1.extend_from_slice(&8u32.to_le_bytes());
    app1.extend_from_slice(&1u16.to_le_bytes());
    app1.extend_from_slice(&0x0112u16.to_le_bytes());
    app1.extend_from_slice(&3u16.to_le_bytes());
    app1.extend_from_slice(&1u32.to_le_bytes());
    app1.extend_from_slice(&orientation.to_le_bytes());
    app1.extend_from_slice(&[0, 0]);
    app1.extend_from_slice(&0u32.to_le_bytes());
    let mut out = Vec::with_capacity(jpeg.len() + app1.len());
    out.extend_from_slice(&jpeg[..2]);
    out.extend_from_slice(&app1);
    out.extend_from_slice(&jpeg[2..]);
    out
}

/// Render one synthetic image as JPEG bytes.
pub fn render(index: usize, long_edge: u32, rng: &mut Rng) -> Vec<u8> {
    let (aw, ah) = ASPECTS[rng.below(ASPECTS.len() as u64) as usize];
    let (w, h) = if aw >= ah {
        (long_edge, (long_edge * ah / aw).max(16))
    } else {
        ((long_edge * aw / ah).max(16), long_edge)
    };
    let c1 = [
        rng.below(200) as u8 + 30,
        rng.below(200) as u8 + 30,
        rng.below(200) as u8 + 30,
    ];
    let c2 = [
        rng.below(200) as u8 + 30,
        rng.below(200) as u8 + 30,
        rng.below(200) as u8 + 30,
    ];
    let mut img = RgbImage::from_fn(w, h, |x, y| {
        let t = (x as f32 / w as f32 + y as f32 / h as f32) / 2.0;
        Rgb([
            (c1[0] as f32 * (1.0 - t) + c2[0] as f32 * t) as u8,
            (c1[1] as f32 * (1.0 - t) + c2[1] as f32 * t) as u8,
            (c1[2] as f32 * (1.0 - t) + c2[2] as f32 * t) as u8,
        ])
    });
    let label = format!("{index:06}");
    let scale = (w.min(h) / 14).clamp(2, 40);
    draw_label(&mut img, &label, scale, Rgb([255, 255, 255]));
    let mut buf = Vec::new();
    let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, 72);
    enc.encode_image(&img).expect("encode synthetic jpeg");
    // About one in eight images carries an EXIF orientation.
    if rng.below(8) == 0 {
        let o = [3u16, 6, 8, 2][rng.below(4) as usize];
        with_orientation(&buf, o)
    } else {
        buf
    }
}

/// Create a folder inside the demo directory (never a root).
pub fn ensure_dir(p: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(p)
}

/// Write the image files for a profile into `<demo_dir>/images`, in folders of 250.
/// Existing files are kept, so running twice is cheap.
pub fn write_images(profile: Profile, dir: &Path) -> std::io::Result<usize> {
    let images = dir.join("images");
    let mut rng = Rng::new(0x5EED_0000 + profile.count() as u64);
    let mut written = 0;
    for i in 0..profile.count() {
        let folder = images.join(format!("set-{:03}", i / 250));
        let path = folder.join(format!("img-{i:06}.jpg"));
        // Draw the bytes even for existing files so the RNG sequence stays the same.
        let bytes = render(i, profile.long_edge(), &mut rng);
        if path.exists() {
            continue;
        }
        std::fs::create_dir_all(&folder)?;
        std::fs::write(&path, bytes)?;
        written += 1;
    }
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_decodable_jpegs_with_orientation() {
        let mut rng = Rng::new(1);
        for i in 0..40 {
            let b = render(i, 200, &mut rng);
            assert!(image::load_from_memory(&b).is_ok());
        }
        let b = render(1, 100, &mut Rng::new(2));
        let o = with_orientation(&b, 6);
        assert_eq!(&o[2..6], &[0xFF, 0xE1, 0x00, 0x22]);
        assert!(image::load_from_memory(&o).is_ok());
    }
}
