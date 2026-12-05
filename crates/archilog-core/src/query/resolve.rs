//! Resolver: [`RawQuery`] to typed [`Query`]. Maps field names and their aliases to predicates,
//! parses years, decades and keywords, and rejects unknown fields and values with a span.
//!
//! Values keep their original case; the store folds case and accents when it matches.

use super::ast::{
    Clause, EntityField, FacetLookup, HasWhat, IsWhat, Orientation, Predicate, Query, QueryError,
    RawClause, RawClauseKind, RawQuery, RawValue, Span,
};
use crate::model::ProjectStatus;

/// Field names suggested when the user types an unknown one.
const FIELD_HINT: &str =
    "element, material, type, architect, building, year, decade, folder, tag, is or has";

const ORIENTATIONS: &[(&str, Orientation)] = &[
    ("landscape", Orientation::Landscape),
    ("portrait", Orientation::Portrait),
    ("square", Orientation::Square),
    ("panorama", Orientation::Panorama),
    ("pano", Orientation::Panorama),
];

const HAS: &[(&str, HasWhat)] = &[
    ("snips", HasWhat::Boxes),
    ("snip", HasWhat::Boxes),
    // The feature's earlier name: saved searches and old habits keep working.
    ("boxes", HasWhat::Boxes),
    ("box", HasWhat::Boxes),
    ("building", HasWhat::Building),
    ("tags", HasWhat::Tags),
    ("tag", HasWhat::Tags),
    ("note", HasWhat::Note),
    ("gps", HasWhat::Gps),
    ("location", HasWhat::Gps),
];

const IS: &[(&str, IsWhat)] = &[
    ("favorite", IsWhat::Favorite),
    ("favourite", IsWhat::Favorite),
    ("fav", IsWhat::Favorite),
    ("untagged", IsWhat::Untagged),
    ("missing", IsWhat::Missing),
    ("cloud", IsWhat::Cloud),
    ("duplicate", IsWhat::Duplicate),
    ("dupe", IsWhat::Duplicate),
    ("offline", IsWhat::Offline),
];

const NEEDS: &[(&str, ())] = &[("review", ())];

const STATUSES: &[(&str, ProjectStatus)] = &[
    ("built", ProjectStatus::Built),
    ("unbuilt", ProjectStatus::Unbuilt),
    ("competition", ProjectStatus::Competition),
    ("under_construction", ProjectStatus::UnderConstruction),
    ("under-construction", ProjectStatus::UnderConstruction),
    ("demolished", ProjectStatus::Demolished),
    ("renovated", ProjectStatus::Renovated),
];

/// Resolve every clause of a parsed query. `facets` maps custom field names to tag facets.
pub fn resolve(raw: &RawQuery, facets: &dyn FacetLookup) -> Result<Query, QueryError> {
    let clauses = raw
        .clauses
        .iter()
        .map(|clause| resolve_clause(clause, facets))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Query { clauses })
}

fn resolve_clause(clause: &RawClause, facets: &dyn FacetLookup) -> Result<Clause, QueryError> {
    let predicate = match &clause.kind {
        RawClauseKind::Text { text, quoted } => Predicate::Text {
            text: text.clone(),
            prefix: !quoted,
        },
        RawClauseKind::Field {
            name,
            name_span,
            values,
        } => resolve_field(name, *name_span, values, facets)?,
    };
    Ok(Clause {
        negated: clause.negated,
        predicate,
        span: clause.span,
    })
}

fn resolve_field(
    name: &str,
    name_span: Span,
    values: &[RawValue],
    facets: &dyn FacetLookup,
) -> Result<Predicate, QueryError> {
    if let Some(facet) = builtin_facet(name) {
        return Ok(Predicate::Tag {
            facet: Some(facet.to_owned()),
            values: texts(values),
        });
    }
    if let Some(entity) = entity_field(name) {
        return Ok(Predicate::Entity {
            entity,
            values: texts(values),
        });
    }

    let predicate = match name {
        "tag" => Predicate::Tag {
            facet: None,
            values: texts(values),
        },
        "area" => {
            let value = single(
                name,
                name_span,
                values,
                "Use one box for `area:`, like `area:\"46.0 8.5 47.0 9.9\"`",
            )?;
            area(value)?
        }
        "year" => {
            let value = single(
                name,
                name_span,
                values,
                "Use one range for `year:`, like `year:1990..2005`",
            )?;
            year(value)?
        }
        "decade" => Predicate::Decade {
            decades: values.iter().map(decade).collect::<Result<_, _>>()?,
        },
        "color" | "colour" => Predicate::Color {
            words: values
                .iter()
                .map(|v| color_word(name, v, crate::color::COLORS))
                .collect::<Result<_, _>>()?,
        },
        "tone" => Predicate::Color {
            words: values
                .iter()
                .map(|v| color_word(name, v, crate::color::TONES))
                .collect::<Result<_, _>>()?,
        },
        "orientation" => Predicate::Orientation {
            values: values
                .iter()
                .map(|value| {
                    keyword(
                        name,
                        value,
                        ORIENTATIONS,
                        "landscape, portrait, square or panorama",
                    )
                })
                .collect::<Result<_, _>>()?,
        },
        "folder" => Predicate::Folder {
            paths: texts(values),
        },
        "collection" => Predicate::Collection {
            names: texts(values),
        },
        "status" => Predicate::Status {
            values: values
                .iter()
                .map(|value| {
                    keyword(
                        name,
                        value,
                        STATUSES,
                        "built, unbuilt, competition, under_construction, demolished or renovated",
                    )
                })
                .collect::<Result<_, _>>()?,
        },
        "has" => {
            let value = single(name, name_span, values, "Use one value for `has:`")?;
            Predicate::Has {
                what: keyword(name, value, HAS, "snips, building, tags, note or gps")?,
            }
        }
        "is" => {
            let value = single(name, name_span, values, "Use one value for `is:`")?;
            Predicate::Is {
                what: keyword(
                    name,
                    value,
                    IS,
                    "favorite, untagged, missing, cloud, duplicate or offline",
                )?,
            }
        }
        "needs" => {
            let value = single(name, name_span, values, "Use one value for `needs:`")?;
            keyword(name, value, NEEDS, "review")?;
            Predicate::NeedsReview
        }
        _ => match facets.tag_facet_key(name) {
            Some(facet) => Predicate::Tag {
                facet: Some(facet),
                values: texts(values),
            },
            None => {
                return Err(error(
                    format!("Unknown field `{name}`. Try {FIELD_HINT}"),
                    name_span,
                ));
            }
        },
    };
    Ok(predicate)
}

/// Built-in tag facets and their aliases, to the facet key.
fn builtin_facet(name: &str) -> Option<&'static str> {
    Some(match name {
        "element" | "elements" => "elements",
        "material" | "materials" | "materiality" => "materiality",
        "type" | "types" => "types",
        "space" | "spaces" => "spaces",
        "media" | "drawing" | "drawings" => "media",
        "style" | "styles" => "styles",
        "idea" | "ideas" => "ideas",
        "location" | "locations" => "locations",
        _ => return None,
    })
}

fn entity_field(name: &str) -> Option<EntityField> {
    Some(match name {
        "architect" | "architects" | "artist" | "artists" | "designer" | "designers" | "by" => {
            EntityField::Architect
        }
        "building" | "buildings" | "project" | "work" | "works" => EntityField::Building,
        "kind" | "kinds" => EntityField::Kind,
        "photographer" | "photographers" => EntityField::Photographer,
        "city" => EntityField::City,
        "state" | "region" => EntityField::State,
        "country" => EntityField::Country,
        _ => return None,
    })
}

fn error(message: impl Into<String>, span: Span) -> QueryError {
    QueryError {
        message: message.into(),
        span,
    }
}

fn texts(values: &[RawValue]) -> Vec<String> {
    values.iter().map(|value| value.text.clone()).collect()
}

/// The only value of a field that takes one. Extra values are the error span.
fn single<'v>(
    field: &str,
    name_span: Span,
    values: &'v [RawValue],
    too_many: &str,
) -> Result<&'v RawValue, QueryError> {
    match values {
        [value] => Ok(value),
        // The parser never produces this, but a hand-built RawQuery could.
        [] => Err(error(format!("Missing value after `{field}:`"), name_span)),
        [_, second, rest @ ..] => {
            let end = rest.last().unwrap_or(second).span.end;
            let span = Span {
                start: second.span.start,
                end,
            };
            Err(error(too_many, span))
        }
    }
}

/// Look a value up in a keyword table, case-insensitively.
fn keyword<T: Copy>(
    field: &str,
    value: &RawValue,
    table: &[(&str, T)],
    allowed: &str,
) -> Result<T, QueryError> {
    let key = value.text.trim().to_ascii_lowercase();
    table
        .iter()
        .find(|(name, _)| *name == key)
        .map(|&(_, what)| what)
        .ok_or_else(|| {
            error(
                format!(
                    "Unknown value `{}` for `{field}:`. Use {allowed}",
                    value.text
                ),
                value.span,
            )
        })
}

/// A color for `color:`, or a tone for `tone:`, as stored.
fn color_word(field: &str, value: &RawValue, allowed: &[&str]) -> Result<String, QueryError> {
    crate::color::word(&value.text)
        .filter(|w| allowed.contains(w))
        .map(str::to_string)
        .ok_or_else(|| {
            error(
                format!(
                    "Unknown value `{}` for `{field}:`. Use {}",
                    value.text,
                    allowed.join(", ")
                ),
                value.span,
            )
        })
}

/// `area:"south west north east"` in degrees, as the map writes it.
fn area(value: &RawValue) -> Result<Predicate, QueryError> {
    let invalid = || {
        error(
            format!(
                "Invalid area `{}`. Use four numbers, south west north east, like `area:\"46.0 8.5 47.0 9.9\"`",
                value.text
            ),
            value.span,
        )
    };
    let n: Vec<f64> = value
        .text
        .split_whitespace()
        .map(|p| p.parse::<f64>())
        .collect::<Result<_, _>>()
        .map_err(|_| invalid())?;
    let [south, west, north, east] = n.as_slice() else {
        return Err(invalid());
    };
    let lat = |v: f64| (-90.0..=90.0).contains(&v);
    let lon = |v: f64| (-180.0..=180.0).contains(&v);
    if !(lat(*south) && lat(*north) && lon(*west) && lon(*east)) || south > north {
        return Err(invalid());
    }
    let micro = |v: f64| (v * 1_000_000.0).round() as i64;
    Ok(Predicate::Area {
        south: micro(*south),
        west: micro(*west),
        north: micro(*north),
        east: micro(*east),
    })
}

/// `YYYY`, `YYYY..YYYY`, `YYYY..` or `..YYYY`, inclusive.
fn year(value: &RawValue) -> Result<Predicate, QueryError> {
    let invalid = || {
        error(
            format!(
                "Invalid year `{}`. Use a year like `1990` or a range like `1990..2005`",
                value.text
            ),
            value.span,
        )
    };
    let text = value.text.trim();
    let (from, to) = match text.split_once("..") {
        Some(("", "")) => return Err(invalid()),
        Some((from, to)) => (
            optional_year(from).ok_or_else(invalid)?,
            optional_year(to).ok_or_else(invalid)?,
        ),
        None => {
            let year = parse_year(text).ok_or_else(invalid)?;
            (Some(year), Some(year))
        }
    };
    if let (Some(from), Some(to)) = (from, to)
        && from > to
    {
        return Err(error(
            format!("Year range `{}` starts after it ends", value.text),
            value.span,
        ));
    }
    Ok(Predicate::Year { from, to })
}

/// An open end (`""`) is `Some(None)`; a valid year is `Some(Some(year))`; anything else `None`.
fn optional_year(text: &str) -> Option<Option<i32>> {
    if text.is_empty() {
        Some(None)
    } else {
        parse_year(text).map(Some)
    }
}

/// One to four ASCII digits.
fn parse_year(text: &str) -> Option<i32> {
    let digits = (1..=4).contains(&text.len()) && text.bytes().all(|b| b.is_ascii_digit());
    if digits { text.parse().ok() } else { None }
}

/// `1960s`, `1960` or `60s` (two digits mean the 1900s). Must be a multiple of ten.
fn decade(value: &RawValue) -> Result<i32, QueryError> {
    let invalid = || {
        error(
            format!(
                "Invalid decade `{}`. Use a decade like `1960s` or `60s`",
                value.text
            ),
            value.span,
        )
    };
    let text = value.text.trim();
    let digits = text.strip_suffix(['s', 'S']).unwrap_or(text);
    if !(2..=4).contains(&digits.len()) || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid());
    }
    let number: i32 = digits.parse().map_err(|_| invalid())?;
    let decade = if digits.len() == 2 {
        1900 + number
    } else {
        number
    };
    if decade % 10 == 0 {
        Ok(decade)
    } else {
        Err(invalid())
    }
}
