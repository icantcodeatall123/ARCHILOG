//! Names for the files Archilog brought in itself (D-173): a folder for each work and a file name
//! in it, both from a pattern the user writes, like `{artist} - {title} ({year})`.
//!
//! Everything here is text in, text out; `archilog-index::filing` does the moving.

use serde::{Deserialize, Serialize};
use specta::Type;

/// The words a pattern can hold. The makers have three names so a pattern reads right for art and
/// for buildings.
pub const TOKENS: &[&str] = &[
    "artist",
    "architect",
    "by",
    "title",
    "year",
    "kind",
    "medium",
    "museum",
    "city",
    "country",
    "date",
    "original",
    "n",
];

/// Longest folder or file name, in characters. Two of them, the import folder and an extension
/// stay under the 260 that older Windows programs can open.
const MAX_PART: usize = 100;

/// Names Windows keeps for devices, with or without an extension.
const RESERVED: &[&str] = &[
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8",
    "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// Stands for a token with nothing in it until the text around it is tidied.
const EMPTY: char = '\u{0}';

/// What a pattern is filled from.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NameFacts {
    pub title: String,
    /// Who the work is by, in credit order.
    pub makers: Vec<String>,
    pub year: Option<i32>,
    pub kind: Option<String>,
    pub medium: Option<String>,
    pub museum: Option<String>,
    pub city: Option<String>,
    pub country: Option<String>,
    /// The day the photo was taken, `2026-05-14`.
    pub date: Option<String>,
    /// The name the file had on the card, without its extension.
    pub original: String,
}

impl NameFacts {
    fn value(&self, token: &str, n: u32) -> String {
        let opt = |v: &Option<String>| v.clone().unwrap_or_default();
        match token {
            "artist" | "architect" | "by" => match self.makers.as_slice() {
                [] => String::new(),
                [a] => a.clone(),
                [a, b] => format!("{a} and {b}"),
                [a, ..] => format!("{a} and others"),
            },
            "title" => self.title.clone(),
            "year" => self
                .year
                .map(|y| {
                    if y < 0 {
                        format!("{} BC", -y)
                    } else {
                        y.to_string()
                    }
                })
                .unwrap_or_default(),
            "kind" => {
                let k = opt(&self.kind);
                let mut c = k.chars();
                c.next()
                    .map(|f| f.to_uppercase().chain(c).collect())
                    .unwrap_or_default()
            }
            "medium" => opt(&self.medium),
            "museum" => opt(&self.museum),
            "city" => opt(&self.city),
            "country" => opt(&self.country),
            "date" => opt(&self.date),
            "original" => self.original.clone(),
            "n" => format!("{n:02}"),
            _ => String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Piece {
    Text(String),
    Token(String),
}

fn pieces(pattern: &str) -> Result<Vec<Piece>, String> {
    let mut out = Vec::new();
    let mut text = String::new();
    let mut rest = pattern;
    while let Some(open) = rest.find(['{', '}']) {
        text.push_str(&rest[..open]);
        if rest[open..].starts_with('}') {
            return Err("A } has no { before it".into());
        }
        let after = &rest[open + 1..];
        let close = after.find(['{', '}']);
        let Some(close) = close.filter(|&c| after[c..].starts_with('}')) else {
            return Err("A { has no } after it".into());
        };
        let name = after[..close].trim().to_lowercase();
        if !TOKENS.contains(&name.as_str()) {
            return Err(format!("There is no {{{name}}}"));
        }
        if !text.is_empty() {
            out.push(Piece::Text(std::mem::take(&mut text)));
        }
        out.push(Piece::Token(name));
        rest = &after[close + 1..];
    }
    text.push_str(rest);
    if !text.is_empty() {
        out.push(Piece::Text(text));
    }
    Ok(out)
}

/// Why a pattern can't be used, in words for the user; `Ok` when it can. A folder pattern may hold
/// `\` or `/` for folders inside folders, and may be empty (no folders).
pub fn check_pattern(pattern: &str, folder: bool) -> Result<(), String> {
    let parts = pieces(pattern)?;
    for p in &parts {
        if let Piece::Text(t) = p
            && let Some(c) = t.chars().find(|c| {
                c.is_control()
                    || matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*')
                    || (!folder && matches!(c, '/' | '\\'))
            })
        {
            return Err(format!("Windows doesn't allow {c} in a name"));
        }
    }
    let has = |names: &[&str]| {
        parts
            .iter()
            .any(|p| matches!(p, Piece::Token(t) if names.contains(&t.as_str())))
    };
    if folder {
        if has(&["n", "original"]) {
            return Err("A folder is for a whole work, so it can't use {n} or {original}".into());
        }
    } else if !has(&["title", "original", "n"]) {
        return Err("A file name needs {title}, {original} or {n}".into());
    }
    Ok(())
}

/// A value made safe inside a file name: what Windows forbids is swapped for the nearest thing
/// people write instead.
fn safe_value(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    for c in v.chars() {
        match c {
            ':' => out.push_str(" -"),
            '/' | '\\' | '|' => out.push('-'),
            '"' => out.push('\''),
            '<' | '>' | '?' | '*' => {}
            c if c.is_control() => out.push(' '),
            c => out.push(c),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn is_joiner(c: char) -> bool {
    c.is_whitespace() || matches!(c, '-' | '_' | ',' | ';' | '.' | '–' | '·' | '+')
}

/// Drop what an empty token leaves behind: brackets around nothing, and one of the two joiners
/// beside it (`A -  - B` becomes `A - B`).
fn close_gaps(s: &str) -> String {
    let mut s = s.to_owned();
    for (open, close) in [('(', ')'), ('[', ']')] {
        let mut from = 0;
        while let Some(o) = s[from..].find(open).map(|i| i + from) {
            let Some(c) = s[o..].find(close).map(|i| i + o) else {
                break;
            };
            let inner = &s[o + open.len_utf8()..c];
            if inner.contains(EMPTY) && inner.chars().all(|x| x == EMPTY || is_joiner(x)) {
                s.replace_range(o..c + close.len_utf8(), &EMPTY.to_string());
                from = o;
            } else {
                from = c;
            }
        }
    }
    let mut out = String::new();
    for (i, part) in s.split(EMPTY).enumerate() {
        if i == 0 {
            out.push_str(part);
        } else if out.trim().is_empty() {
            // Nothing before the gap: its joiner goes too.
            out = part.trim_start_matches(is_joiner).to_owned();
        } else {
            let bare = part.trim_start_matches(is_joiner);
            if bare.is_empty() {
                // Keep a joiner only if something may still follow it.
                if out.ends_with(|c: char| !is_joiner(c)) && i + 1 < s.split(EMPTY).count() {
                    out.push_str(part);
                }
            } else if out.ends_with(is_joiner) {
                out.push_str(bare);
            } else {
                out.push_str(part);
            }
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// One folder or file name: gaps closed, nothing Windows would refuse or silently change.
fn finish(raw: &str) -> String {
    let s = close_gaps(raw);
    let s: String = s.chars().take(MAX_PART).collect();
    // Windows drops dots and spaces from the end of a name, so two names could become one.
    let s = s
        .trim_matches(|c: char| c.is_whitespace() || matches!(c, '-' | '_' | ',' | ';'))
        .trim_end_matches(['.', ' '])
        .to_owned();
    if s.is_empty() {
        return "Untitled".into();
    }
    let stem = s.split('.').next().unwrap_or_default().to_lowercase();
    if RESERVED.contains(&stem.trim()) {
        format!("_{s}")
    } else {
        s
    }
}

fn fill(parts: &[Piece], facts: &NameFacts, n: u32) -> String {
    let mut out = String::new();
    for p in parts {
        match p {
            Piece::Text(t) => out.push_str(t),
            Piece::Token(t) => {
                let v = safe_value(&facts.value(t, n));
                if v.is_empty() {
                    out.push(EMPTY);
                } else {
                    out.push_str(&v);
                }
            }
        }
    }
    out
}

/// The folder for a work, relative to the import folder, with `\` between levels. Empty when the
/// pattern is empty.
pub fn folder_for(pattern: &str, facts: &NameFacts) -> Result<String, String> {
    check_pattern(pattern, true)?;
    // Split on the pattern's own slashes, before values are filled in.
    let mut levels = Vec::new();
    for level in pattern.split(['\\', '/']) {
        if level.trim().is_empty() {
            continue;
        }
        levels.push(finish(&fill(&pieces(level)?, facts, 1)));
    }
    Ok(levels.join("\\"))
}

/// The name of a work's `n`th file, without its extension. A pattern with no `{n}` leaves the
/// first file bare and numbers the rest, so a work with one photo has a clean name.
pub fn stem_for(pattern: &str, facts: &NameFacts, n: u32) -> Result<String, String> {
    check_pattern(pattern, false)?;
    let parts = pieces(pattern)?;
    let named = |n| finish(&fill(&parts, facts, n));
    let stem = named(n);
    // A very long title can push the number past the end of the name, where it is cut off.
    let numbered = stem != named(n + 1);
    Ok(if numbered || n <= 1 {
        stem
    } else {
        format!("{stem} {n}")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn starry() -> NameFacts {
        NameFacts {
            title: "The Starry Night".into(),
            makers: vec!["Vincent van Gogh".into()],
            year: Some(1889),
            kind: Some("painting".into()),
            medium: Some("Oil on canvas".into()),
            museum: Some("Museum of Modern Art".into()),
            city: Some("New York".into()),
            country: None,
            date: Some("2026-05-14".into()),
            original: "DSCF0231".into(),
        }
    }

    const USUAL: &str = "{artist} - {title} ({year})";

    #[test]
    fn the_usual_pattern() {
        let f = starry();
        assert_eq!(
            stem_for(USUAL, &f, 1).unwrap(),
            "Vincent van Gogh - The Starry Night (1889)"
        );
        assert_eq!(
            stem_for(USUAL, &f, 3).unwrap(),
            "Vincent van Gogh - The Starry Night (1889) 3"
        );
        assert_eq!(
            folder_for("{museum}\\{artist}/{title}", &f).unwrap(),
            "Museum of Modern Art\\Vincent van Gogh\\The Starry Night"
        );
        assert_eq!(
            stem_for("{date} {kind} {n}", &f, 7).unwrap(),
            "2026-05-14 Painting 07"
        );
    }

    #[test]
    fn missing_facts_leave_no_gaps() {
        let f = NameFacts {
            makers: vec![],
            year: None,
            ..starry()
        };
        assert_eq!(stem_for(USUAL, &f, 1).unwrap(), "The Starry Night");
        assert_eq!(
            stem_for("{title} - {country} - {city}", &f, 1).unwrap(),
            "The Starry Night - New York"
        );
        assert_eq!(
            stem_for("{title}, {country}", &f, 1).unwrap(),
            "The Starry Night"
        );
        assert_eq!(
            stem_for("{title} [{year}, {country}] x", &f, 1).unwrap(),
            "The Starry Night x"
        );
        assert_eq!(
            folder_for("{country}\\{title}", &f).unwrap(),
            "Untitled\\The Starry Night"
        );
    }

    #[test]
    fn names_windows_refuses_are_made_safe() {
        let named = |title: &str| {
            stem_for(
                "{title}",
                &NameFacts {
                    title: title.into(),
                    ..Default::default()
                },
                1,
            )
            .unwrap()
        };
        assert_eq!(named("Composition VII: Study"), "Composition VII - Study");
        assert_eq!(named("Who's Afraid? <1/2>"), "Who's Afraid 1-2");
        assert_eq!(named("..\\..\\evil"), "..-..-evil");
        assert_eq!(named("Untitled..."), "Untitled");
        assert_eq!(named("CON"), "_CON");
        assert_eq!(named("nul.thing"), "_nul.thing");
        assert_eq!(named("???"), "Untitled");
        assert!(named(&"é".repeat(400)).chars().count() <= MAX_PART);
    }

    #[test]
    fn several_makers() {
        let with = |names: &[&str]| {
            stem_for(
                "{by} - {title}",
                &NameFacts {
                    title: "T".into(),
                    makers: names.iter().map(|s| s.to_string()).collect(),
                    ..Default::default()
                },
                1,
            )
            .unwrap()
        };
        assert_eq!(
            with(&["Christo", "Jeanne-Claude"]),
            "Christo and Jeanne-Claude - T"
        );
        assert_eq!(with(&["A", "B", "C"]), "A and others - T");
    }

    #[test]
    fn bad_patterns_say_why() {
        assert!(check_pattern(USUAL, false).is_ok());
        assert!(check_pattern("", true).is_ok(), "no folders");
        assert!(check_pattern("", false).is_err());
        assert!(
            check_pattern("{artist}", false).is_err(),
            "names would clash"
        );
        assert!(check_pattern("{tite}", false).unwrap_err().contains("tite"));
        assert!(check_pattern("{title", false).is_err());
        assert!(check_pattern("title}", false).is_err());
        assert!(check_pattern("{title}?", false).unwrap_err().contains('?'));
        assert!(check_pattern("{artist}\\{title}", false).is_err());
        assert!(check_pattern("{artist}\\{title}", true).is_ok());
        assert!(check_pattern("{title} {n}", true).is_err());
    }

    #[test]
    fn a_long_title_never_hides_the_number() {
        let f = NameFacts {
            title: "a".repeat(400),
            ..Default::default()
        };
        for pattern in ["{title}", "{title} {n}"] {
            let names: std::collections::HashSet<_> = (1..=12)
                .map(|n| stem_for(pattern, &f, n).unwrap())
                .collect();
            assert_eq!(names.len(), 12, "{pattern}");
        }
    }

    #[test]
    fn a_folder_never_leaves_the_import_folder() {
        let f = NameFacts {
            title: "..".into(),
            ..Default::default()
        };
        assert_eq!(
            folder_for("..\\{title}\\x", &f).unwrap(),
            "Untitled\\Untitled\\x"
        );
    }
}
