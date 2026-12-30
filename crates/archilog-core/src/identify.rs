//! What an image was found to show (D-170): the answer of the user's own Claude, through their
//! API key or through their Claude app. Pure data; the store applies it.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::geometry::NormRect;
use crate::model::{CreditRole, Domain};

/// How sure an identification is. Only `Sure` is filed without asking.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, Type, Default,
)]
#[serde(rename_all = "camelCase")]
pub enum Confidence {
    #[default]
    Unsure,
    Likely,
    Sure,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Creator {
    pub name: String,
    pub role: CreditRole,
}

/// A work as it was recognized. Names, not ids: the store finds the people, the work and the tags
/// it already has before it adds any.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FoundWork {
    pub domain: Domain,
    pub title: String,
    #[serde(default)]
    pub creators: Vec<Creator>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub year_start: Option<i32>,
    #[serde(default)]
    pub year_end: Option<i32>,
    #[serde(default)]
    pub medium: Option<String>,
    #[serde(default)]
    pub dimensions: Option<String>,
    #[serde(default)]
    pub held_at: Option<String>,
    #[serde(default)]
    pub city: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub country: Option<String>,
    /// Names of tags the library has. A name it does not have is left out, never created.
    #[serde(default)]
    pub tags: Vec<String>,
}

/// Everything one look at an image gave.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Type, Default)]
#[serde(rename_all = "camelCase")]
pub struct Identification {
    /// None when the work was not recognized.
    pub work: Option<FoundWork>,
    /// Where the piece is in the photo. A frame around everything says the photo is the piece;
    /// None says nothing about it.
    pub piece: Option<NormRect>,
    #[serde(default)]
    pub confidence: Confidence,
    /// One line on how it was recognized, shown with the suggestion.
    #[serde(default)]
    pub reason: Option<String>,
}

fn tidy(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn clean(v: Option<String>) -> Option<String> {
    let v = tidy(&v?);
    // Words a model writes instead of leaving a field empty.
    const NOTHING: &[&str] = &["", "unknown", "n/a", "none", "null", "not known", "?"];
    (!NOTHING.contains(&v.to_lowercase().as_str())).then_some(v)
}

impl FoundWork {
    /// Trimmed, with empty and made-up fields dropped. None when no title is left.
    pub fn cleaned(self) -> Option<Self> {
        let title = clean(Some(self.title))?;
        let year = |y: Option<i32>| y.filter(|y| (-4000..=2200).contains(y) && *y != 0);
        let (mut start, mut end) = (year(self.year_start), year(self.year_end));
        if end.is_none() {
            (start, end) = (None, start);
        }
        if let (Some(s), Some(e)) = (start, end) {
            if s > e {
                (start, end) = (Some(e), Some(s));
            } else if s == e {
                start = None;
            }
        }
        let mut creators: Vec<Creator> = Vec::new();
        for c in self.creators {
            if let Some(name) = clean(Some(c.name))
                && !creators
                    .iter()
                    .any(|x| x.role == c.role && x.name.eq_ignore_ascii_case(&name))
            {
                creators.push(Creator { name, role: c.role });
            }
        }
        Some(Self {
            domain: self.domain,
            title,
            creators,
            kind: clean(self.kind),
            year_start: start,
            year_end: end,
            medium: clean(self.medium),
            dimensions: clean(self.dimensions),
            held_at: clean(self.held_at),
            city: clean(self.city),
            region: clean(self.region),
            country: clean(self.country),
            tags: self
                .tags
                .into_iter()
                .filter_map(|t| clean(Some(t)))
                .collect(),
        })
    }
}

/// True for a frame around the whole photo: there is nothing but the piece in it.
pub fn is_whole_photo(rect: NormRect) -> bool {
    rect.w * rect.h > 0.96
}

/// A frame worth keeping: a real part of the photo, and not nearly all of it.
pub fn useful_piece(rect: NormRect) -> Option<NormRect> {
    // The part inside the photo: a box that runs past an edge is cut there, not moved.
    let (x, y) = (rect.x.max(0.0), rect.y.max(0.0));
    let r = NormRect {
        x,
        y,
        w: (rect.x + rect.w).min(1.0) - x,
        h: (rect.y + rect.h).min(1.0) - y,
    };
    let area = r.w * r.h;
    // Under 1% of the photo the box is a mistake; over 96% the crop would only shave the edges.
    (r.w > 0.02 && r.h > 0.02 && (0.01..=0.96).contains(&area)).then_some(r)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn work(title: &str) -> FoundWork {
        FoundWork {
            domain: Domain::Art,
            title: title.into(),
            creators: vec![],
            kind: None,
            year_start: None,
            year_end: None,
            medium: None,
            dimensions: None,
            held_at: None,
            city: None,
            region: None,
            country: None,
            tags: vec![],
        }
    }

    #[test]
    fn cleaning_drops_empty_and_placeholder_fields() {
        let w = FoundWork {
            medium: Some("  Oil   on canvas ".into()),
            held_at: Some("Unknown".into()),
            creators: vec![
                Creator {
                    name: "Vincent van Gogh".into(),
                    role: CreditRole::Artist,
                },
                Creator {
                    name: "vincent van gogh".into(),
                    role: CreditRole::Artist,
                },
                Creator {
                    name: " ".into(),
                    role: CreditRole::Artist,
                },
            ],
            ..work(" The  Starry Night ")
        }
        .cleaned()
        .unwrap();
        assert_eq!(w.title, "The Starry Night");
        assert_eq!(w.medium.as_deref(), Some("Oil on canvas"));
        assert_eq!(w.held_at, None);
        assert_eq!(w.creators.len(), 1);
        assert!(work("unknown").cleaned().is_none());
    }

    #[test]
    fn one_year_is_the_end_year_and_ranges_run_forward() {
        let years = |s, e| {
            let w = FoundWork {
                year_start: s,
                year_end: e,
                ..work("x")
            }
            .cleaned()
            .unwrap();
            (w.year_start, w.year_end)
        };
        assert_eq!(years(Some(1889), None), (None, Some(1889)));
        assert_eq!(years(Some(1889), Some(1889)), (None, Some(1889)));
        assert_eq!(years(Some(1906), Some(1901)), (Some(1901), Some(1906)));
        assert_eq!(years(Some(0), Some(99999)), (None, None));
    }

    #[test]
    fn a_frame_must_be_a_real_part_of_the_photo() {
        let r = |x, y, w, h| useful_piece(NormRect { x, y, w, h });
        assert!(r(0.1, 0.1, 0.6, 0.7).is_some());
        assert!(r(0.0, 0.0, 1.0, 1.0).is_none());
        assert!(r(0.5, 0.5, 0.01, 0.3).is_none());
        assert_eq!(
            r(-0.2, 0.1, 0.8, 0.5).map(|r| (r.x, (r.w * 10.0).round())),
            Some((0.0, 6.0))
        );
    }
}
