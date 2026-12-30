//! What the user's Claude is asked about a photo, and the form its answer has (D-170). Shared by
//! the two ways to reach it: with an API key (`claude.rs`) and from the Claude app (`link.rs`).

use std::fmt::Write as _;

use archilog_core::geometry::NormRect;
use archilog_core::identify::{Confidence, Creator, FoundWork, Identification};
use archilog_core::model::{CreditRole, Domain};
use archilog_store::read::{TagInfo, ViewerItem};
use schemars::JsonSchema;
use serde::Deserialize;

/// What to do with the photo. The box is asked for in pixels because Claude places those well and
/// shares of the photo badly.
pub const INSTRUCTIONS: &str = "\
You are looking at one photo from a person's own library of art and architecture. Most were taken \
in museums, in cities and on trips. Say which work the photo shows, so it can be filed under its \
name.

Name a work only when you recognize that very work: by its composition or its form, by a \
signature, or by a label, plaque or sign you can read in the photo. A label beside the work \
counts for more than memory. When only the style points to an artist or a period, leave the title \
empty. A wrong name is worse than none, because the photo is then filed where nobody looks for it.

Set confidence to \"sure\" only when the work is unmistakable or a label names it: such an answer \
is filed without anyone checking it. Use \"likely\" when you would name it but someone should \
look, and \"unsure\" otherwise.

Give the title the work is usually known by in English, without the artist or the year. Give the \
facts you know and leave the rest empty (\"\" for text, 0 for a year). Years before the common \
era are negative.

For art, piece is the box around the work itself, in pixels of the photo as you see it, measured \
from its top left corner. Leave out the frame, the mat, the wall, the label and the plinth, and \
leave a little air around a sculpture. If the photo shows nothing but the work, give the whole \
photo. If the photo is of several works at once, name none and set every side to 0. For \
architecture set every side to 0.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum What {
    /// A work of art: a painting, a sculpture, a mosaic, a photograph on a wall.
    Art,
    /// A building, its interior, a bridge, a garden, or a detail of one.
    Architecture,
    /// Neither, or not clear.
    #[default]
    Neither,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum HowSure {
    Sure,
    Likely,
    #[default]
    Unsure,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Artist,
    Architect,
    LandscapeArchitect,
    InteriorDesigner,
    Designer,
    StructuralEngineer,
}

#[derive(Debug, Clone, PartialEq, Deserialize, JsonSchema)]
pub struct By {
    /// The full name, as the person or the office is usually called.
    pub name: String,
    pub role: Role,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Deserialize, JsonSchema)]
#[serde(default)]
#[schemars(!default)]
pub struct PixelBox {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
}

/// Claude's answer about one photo. Plain text and numbers with an empty value for "not known":
/// every field is then always there, which structured output does best with. Reading forgives a
/// missing field, since the Claude app fills this in as a tool call that nothing enforces.
#[derive(Debug, Clone, Default, PartialEq, Deserialize, JsonSchema)]
#[serde(default)]
#[schemars(!default)]
pub struct Answer {
    pub what: What,
    /// The work's usual English title, or the building's name. Empty when not recognized.
    pub title: String,
    pub creators: Vec<By>,
    /// One or two lowercase words, such as painting, drawing, print, photograph, sculpture,
    /// installation, building, interior, landscape, pavilion or bridge.
    pub kind: String,
    /// The year the work was begun, when it took several; else 0.
    pub year_start: i32,
    /// The year the work was finished, or its only year.
    pub year_end: i32,
    /// For art, as on a museum label: "Oil on canvas".
    pub medium: String,
    /// For art, as on a museum label: "73.7 x 92.1 cm".
    pub dimensions: String,
    /// For art, the museum or collection that holds it.
    pub held_at: String,
    /// Where the building is, or the museum.
    pub city: String,
    /// The state or province, where addresses there name one.
    pub region: String,
    pub country: String,
    /// Up to six names from the list of tags you were given, spelled as they are there.
    pub tags: Vec<String>,
    pub piece: PixelBox,
    pub confidence: HowSure,
    /// One short sentence for the person: what you recognized the work by.
    pub reason: String,
}

impl Answer {
    /// The answer in the library's own terms. `width` and `height` are those of the photo Claude
    /// was shown, which the box is measured in.
    pub fn read(self, width: u32, height: u32) -> Identification {
        let domain = match self.what {
            What::Art => Some(Domain::Art),
            What::Architecture => Some(Domain::Architecture),
            What::Neither => None,
        };
        let (w, h) = (f64::from(width.max(1)), f64::from(height.max(1)));
        let b = self.piece;
        // Buildings are not cropped: the street around one is part of the photo.
        let piece =
            (domain == Some(Domain::Art) && b.right > b.left && b.bottom > b.top).then(|| {
                NormRect {
                    x: b.left / w,
                    y: b.top / h,
                    w: (b.right - b.left) / w,
                    h: (b.bottom - b.top) / h,
                }
            });
        let work = domain.and_then(|domain| {
            FoundWork {
                domain,
                title: self.title,
                creators: self
                    .creators
                    .into_iter()
                    .map(|c| Creator {
                        name: c.name,
                        role: match c.role {
                            Role::Artist => CreditRole::Artist,
                            Role::Architect => CreditRole::Architect,
                            Role::LandscapeArchitect => CreditRole::LandscapeArchitect,
                            Role::InteriorDesigner => CreditRole::InteriorDesigner,
                            Role::Designer => CreditRole::Designer,
                            Role::StructuralEngineer => CreditRole::StructuralEngineer,
                        },
                    })
                    .collect(),
                kind: Some(self.kind),
                year_start: Some(self.year_start),
                year_end: Some(self.year_end),
                medium: Some(self.medium),
                dimensions: Some(self.dimensions),
                held_at: Some(self.held_at),
                city: Some(self.city),
                region: Some(self.region),
                country: Some(self.country),
                tags: self.tags,
            }
            .cleaned()
        });
        let reason = self.reason.trim();
        Identification {
            confidence: match self.confidence {
                _ if work.is_none() => Confidence::Unsure,
                HowSure::Sure => Confidence::Sure,
                HowSure::Likely => Confidence::Likely,
                HowSure::Unsure => Confidence::Unsure,
            },
            work,
            piece,
            reason: (!reason.is_empty()).then(|| reason.to_owned()),
        }
    }
}

/// The tags Claude may pick from: the ones that say something about a work, not about a photo.
pub fn tag_list(tags: &[TagInfo]) -> String {
    let mut out = String::from("The tags the library has.\n");
    for (title, facets) in [
        ("Art", &["medium", "subjects", "movements"][..]),
        ("Architecture", &["types", "styles"][..]),
    ] {
        let mut names: Vec<&str> = tags
            .iter()
            .filter(|t| !t.hidden && facets.contains(&t.facet_key.as_str()))
            .map(|t| t.name.as_str())
            .collect();
        names.sort_unstable();
        names.dedup();
        let _ = writeln!(out, "{title}: {}", names.join("; "));
    }
    out
}

/// What the library knows about the photo itself, in the words of the question.
pub fn facts(item: &ViewerItem, width: u32, height: u32) -> String {
    let mut out = format!("The photo is {width} x {height} pixels.");
    let _ = write!(out, " File name: {}.", item.file_name);
    if let Some(taken) = &item.taken_at {
        let _ = write!(out, " Taken: {taken}.");
    }
    if let (Some(lat), Some(lon)) = (item.gps_lat, item.gps_lon) {
        let _ = write!(out, " Taken at latitude {lat:.5}, longitude {lon:.5}.");
    }
    let _ = write!(
        out,
        " It is filed under {}, which may be wrong.",
        item.domain
    );
    out
}

/// Images are counted in squares of this many pixels.
const PATCH: u32 = 28;
const MAX_EDGE: u32 = 2576;
/// Twice what the smallest models take: enough to read a wall label a few meters away, at two
/// thirds of the price of the largest size.
pub const TOKENS_API: u32 = 3136;
/// The size every model takes as it is. The Claude app does not say which model it runs, and a
/// photo that is scaled down on the way would shift the box.
pub const TOKENS_ANY: u32 = 1568;

/// The longest edge to send a photo at, so that Claude sees it at exactly the size it was sent
/// and the pixels of its box need no conversion.
pub fn long_edge(width: u32, height: u32, max_tokens: u32) -> u32 {
    let (long, short) = (width.max(height).max(1), width.min(height).max(1));
    let edge = if max_tokens <= TOKENS_ANY {
        1568
    } else {
        MAX_EDGE
    };
    (1..=long.min(edge))
        .rev()
        .find(|l| {
            let s = (f64::from(*l) * f64::from(short) / f64::from(long)).ceil() as u32;
            l.div_ceil(PATCH) * PATCH <= edge && l.div_ceil(PATCH) * s.div_ceil(PATCH) <= max_tokens
        })
        .unwrap_or(1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn answer(json: serde_json::Value) -> Answer {
        serde_json::from_value(json).unwrap()
    }

    #[test]
    fn an_answer_becomes_a_work_and_a_frame() {
        let a = answer(serde_json::json!({
            "what": "art", "title": "The Starry Night",
            "creators": [{ "name": "Vincent van Gogh", "role": "artist" }],
            "kind": "painting", "year_start": 0, "year_end": 1889, "medium": "Oil on canvas",
            "dimensions": "", "held_at": "Museum of Modern Art", "city": "New York", "region": "",
            "country": "United States", "tags": ["Oil"], "confidence": "sure",
            "piece": { "left": 200, "top": 100, "right": 600, "bottom": 400 },
            "reason": " The label beside it names it. "
        }));
        let found = a.read(1000, 500);
        let work = found.work.unwrap();
        assert_eq!((work.year_start, work.year_end), (None, Some(1889)));
        assert_eq!(work.dimensions, None);
        assert_eq!(work.creators[0].role, CreditRole::Artist);
        assert_eq!(found.confidence, Confidence::Sure);
        assert_eq!(
            found.reason.as_deref(),
            Some("The label beside it names it.")
        );
        let p = found.piece.unwrap();
        assert_eq!((p.x, p.y), (0.2, 0.2));
        assert!((p.w - 0.4).abs() < 1e-9 && (p.h - 0.6).abs() < 1e-9);
    }

    #[test]
    fn no_title_is_never_sure_and_keeps_the_frame() {
        let found = answer(serde_json::json!({
            "what": "art", "confidence": "sure",
            "piece": { "left": 0, "top": 0, "right": 10, "bottom": 10 }
        }))
        .read(20, 20);
        assert!(found.work.is_none() && found.piece.is_some());
        assert_eq!(found.confidence, Confidence::Unsure);
    }

    #[test]
    fn a_building_is_not_framed() {
        let found = answer(serde_json::json!({
            "what": "architecture", "title": "Kolumba", "confidence": "likely",
            "piece": { "left": 1, "top": 1, "right": 9, "bottom": 9 }
        }))
        .read(10, 10);
        assert_eq!(found.work.unwrap().domain, Domain::Architecture);
        assert!(found.piece.is_none());
    }

    #[test]
    fn photos_are_sent_at_a_size_claude_does_not_change() {
        let fits = |w: u32, h: u32, max: u32, edge: u32| {
            w.div_ceil(28) * 28 <= edge && w.div_ceil(28) * h.div_ceil(28) <= max
        };
        for (w, h) in [(6000, 4000), (4000, 6000), (9000, 1200), (3000, 3000)] {
            for (max, edge) in [(TOKENS_ANY, 1568), (TOKENS_API, MAX_EDGE)] {
                let l = long_edge(w, h, max);
                let s = (l * w.min(h)).div_ceil(w.max(h));
                assert!(fits(l, s, max, edge), "{w}x{h} at {l}");
                assert!(l > 1000, "{w}x{h} shrank to {l}");
            }
        }
        // A small photo is not blown up.
        assert_eq!(long_edge(800, 600, TOKENS_API), 800);
    }

    #[test]
    fn every_field_is_asked_for() {
        let schema = serde_json::to_value(schemars::schema_for!(Answer)).unwrap();
        let fields = schema["properties"].as_object().unwrap().len();
        assert_eq!(schema["required"].as_array().unwrap().len(), fields);
    }
}
