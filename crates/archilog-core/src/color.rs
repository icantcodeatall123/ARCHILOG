//! Plain words for an image's colors (D-141): each dominant color named as a person would say it
//! (`red`, `gray`), and the image as a whole given a tone (`dark`, `warm`). They are what
//! `color:` and `tone:` search, and what the viewer shows beside the palette.

/// The way dominant colors are picked (`archilog_media`). An image whose palette was made by an
/// earlier way is given a new one from its cached thumbnail (D-144).
pub const PALETTE_VERSION: i64 = 2;

/// The colors one can search by, in the order they are offered.
pub const COLORS: &[&str] = &[
    "red", "orange", "yellow", "green", "blue", "purple", "pink", "brown", "black", "gray", "white",
];

/// The tones one can search by, in the order they are offered.
pub const TONES: &[&str] = &["light", "dark", "warm", "cool", "mono"];

/// Other spellings of a color.
pub const COLOR_ALIASES: &[(&str, &str)] = &[("grey", "gray"), ("violet", "purple")];

/// Hue in degrees, saturation and lightness from 0 to 1.
#[derive(Debug, Clone, Copy)]
struct Hsl {
    h: f64,
    s: f64,
    l: f64,
}

fn hsl(hex: &str) -> Option<Hsl> {
    let digits = hex.strip_prefix('#')?;
    if digits.len() != 6 {
        return None;
    }
    let v = u32::from_str_radix(digits, 16).ok()?;
    let [r, g, b] = [(v >> 16) & 255, (v >> 8) & 255, v & 255].map(|c| f64::from(c) / 255.0);
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    let d = max - min;
    if d < 1e-9 {
        return Some(Hsl { h: 0.0, s: 0.0, l });
    }
    let s = d / (1.0 - (2.0 * l - 1.0).abs());
    let h = if max == r {
        60.0 * ((g - b) / d).rem_euclid(6.0)
    } else if max == g {
        60.0 * ((b - r) / d + 2.0)
    } else {
        60.0 * ((r - g) / d + 4.0)
    };
    Some(Hsl { h, s, l })
}

/// Too dark, too light, or too gray to call by a hue.
fn neutral(c: Hsl) -> Option<&'static str> {
    if c.l < 0.14 {
        return Some("black");
    }
    // Cream, ivory and pale stone read as white.
    if c.l > 0.9 || (c.l > 0.8 && c.s < 0.45) {
        return Some("white");
    }
    if c.s < 0.16 || (c.s < 0.25 && !(0.25..=0.8).contains(&c.l)) {
        return Some(if c.l < 0.22 {
            "black"
        } else if c.l > 0.82 {
            "white"
        } else {
            "gray"
        });
    }
    None
}

/// The plain name of a `#rrggbb` color, or `None` when it is not one.
pub fn name(hex: &str) -> Option<&'static str> {
    let c = hsl(hex)?;
    if let Some(n) = neutral(c) {
        return Some(n);
    }
    Some(match c.h {
        // Red, with its light (pink) and dull dark (brown) ends. Brick is red.
        h if !(18.0..345.0).contains(&h) => {
            if c.l > 0.75 {
                "pink"
            } else if c.l < 0.3 && c.s < 0.5 {
                "brown"
            } else {
                "red"
            }
        }
        // Orange only when it is bright; wood, tan and rust are brown.
        h if h < 42.0 => {
            if c.s >= 0.6 && (0.35..0.85).contains(&c.l) {
                "orange"
            } else {
                "brown"
            }
        }
        // Yellow, with its dark end (olive) green and its dull end (khaki) brown.
        h if h < 70.0 => {
            if c.l < 0.3 {
                "green"
            } else if c.s < 0.4 && c.l < 0.6 {
                "brown"
            } else {
                "yellow"
            }
        }
        h if h < 165.0 => "green",
        // Teal and sky are blue.
        h if h < 255.0 => "blue",
        h if h < 290.0 => "purple",
        _ => "pink",
    })
}

/// The color words of an image's dominant colors (most common first), each once, in that
/// order.
pub fn names(hexes: &[String]) -> Vec<&'static str> {
    let mut out: Vec<&'static str> = Vec::new();
    for n in hexes.iter().filter_map(|h| name(h)) {
        if !out.contains(&n) {
            out.push(n);
        }
    }
    out
}

/// The tones of an image from its dominant colors, most common first: weighted 5, 4, 3, 2, 1
/// by rank, since only their order is kept.
pub fn tones(hexes: &[String]) -> Vec<&'static str> {
    let colors: Vec<(f64, Hsl)> = hexes
        .iter()
        .filter_map(|h| hsl(h))
        .enumerate()
        .map(|(i, c)| ((5usize.saturating_sub(i)).max(1) as f64, c))
        .collect();
    let total: f64 = colors.iter().map(|(w, _)| w).sum();
    if total == 0.0 {
        return vec![];
    }
    let mut out = Vec::new();
    let lightness = colors.iter().map(|(w, c)| w * c.l).sum::<f64>() / total;
    if lightness > 0.68 {
        out.push("light");
    } else if lightness < 0.32 {
        out.push("dark");
    }
    let hued: Vec<&(f64, Hsl)> = colors
        .iter()
        .filter(|(_, c)| neutral(*c).is_none())
        .collect();
    if hued.is_empty() {
        out.push("mono");
        return out;
    }
    let share = |range: fn(f64) -> bool| {
        hued.iter()
            .filter(|(_, c)| range(c.h))
            .map(|(w, _)| w)
            .sum::<f64>()
            / total
    };
    let warm = share(|h| !(70.0..330.0).contains(&h));
    let cool = share(|h| (160.0..290.0).contains(&h));
    if warm >= 0.25 && warm > cool * 1.5 {
        out.push("warm");
    } else if cool >= 0.25 && cool > warm * 1.5 {
        out.push("cool");
    }
    out
}

/// What is stored for search: the color words, then the tones, space-separated with a space at
/// each end so `LIKE '% red %'` finds a whole word.
pub fn words(hexes: &[String]) -> String {
    let all: Vec<&str> = names(hexes).into_iter().chain(tones(hexes)).collect();
    if all.is_empty() {
        String::new()
    } else {
        format!(" {} ", all.join(" "))
    }
}

/// A color or tone as written in a query (`grey`, `Warm`), as stored; `None` if unknown.
pub fn word(text: &str) -> Option<&'static str> {
    let t = text.trim().to_ascii_lowercase();
    COLORS
        .iter()
        .chain(TONES)
        .find(|w| **w == t)
        .copied()
        .or_else(|| COLOR_ALIASES.iter().find(|(a, _)| *a == t).map(|(_, w)| *w))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hexes(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| (*s).to_string()).collect()
    }

    #[test]
    fn names_what_people_would_say() {
        for (hex, want) in [
            ("#000000", "black"),
            ("#ffffff", "white"),
            ("#a8a8a0", "gray"), // concrete
            ("#b0a898", "gray"), // warm gray stone
            ("#9c4a2f", "red"),  // brick
            ("#c0392b", "red"),
            ("#a0703f", "brown"), // wood
            ("#d2b48c", "brown"), // tan
            ("#e67e22", "orange"),
            ("#f1c40f", "yellow"),
            ("#808000", "green"), // olive
            ("#27ae60", "green"),
            ("#87ceeb", "blue"), // sky
            ("#1f3a93", "blue"),
            ("#8e44ad", "purple"),
            ("#ff9ec4", "pink"),
            ("#f5f5dc", "white"), // beige paper
            ("#e9e1d1", "white"), // cream render
            ("#e6d2b0", "brown"), // light timber
        ] {
            assert_eq!(name(hex), Some(want), "{hex}");
        }
        assert_eq!(name("red"), None);
        assert_eq!(name("#12345"), None);
    }

    #[test]
    fn tones_of_the_whole() {
        // Concrete under a blue sky: gray first, then sky.
        let t = tones(&hexes(&["#a8a8a0", "#87ceeb", "#5d6d7e"]));
        assert!(t.contains(&"cool"), "{t:?}");
        // A night shot.
        assert!(tones(&hexes(&["#0b0b0f", "#1c1c24", "#3a3020"])).contains(&"dark"));
        // A black and white photo.
        assert_eq!(
            tones(&hexes(&["#202020", "#808080", "#e0e0e0"])),
            vec!["mono"]
        );
        // Brick and timber in sun.
        assert!(tones(&hexes(&["#9c4a2f", "#a0703f", "#f1c40f"])).contains(&"warm"));
        // A bright white gallery.
        assert!(tones(&hexes(&["#f8f8f6", "#ececea", "#d8d8d4"])).contains(&"light"));
        assert!(tones(&[]).is_empty());
    }

    #[test]
    fn stored_words_and_query_words() {
        let w = words(&hexes(&["#a8a8a0", "#9c4a2f", "#a8a8a1"]));
        assert!(w.starts_with(" gray red "), "{w}");
        assert!(w.ends_with(' '));
        assert_eq!(words(&[]), "");
        assert_eq!(word("Grey"), Some("gray"));
        assert_eq!(word("warm"), Some("warm"));
        assert_eq!(word("teal"), None);
    }
}
