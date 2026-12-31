//! Query language AST. Two layers:
//! - [`RawQuery`]: what the parser produces from text (fields and free text with spans).
//! - [`Query`]: resolved, typed predicates the store executes.
//!
//! Text syntax (see docs and `parser.rs`):
//! - free text: `zumthor stair` (each word is an FTS prefix term), or `"therme vals"` (phrase)
//! - fields: `element:beam`, `building:"therme vals"`, `year:1990..2005`, `is:favorite`
//! - minus negates a clause: `-media:render`
//! - comma means OR inside one field: `element:beam,column`
//! - plus means AND inside one field: `element:arch+ceiling` (the same as two clauses)
//! - clauses combine with AND

use serde::{Deserialize, Serialize};
use specta::Type;

/// Byte offsets into the original query string, `start..end`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type, Default)]
pub struct Span {
    pub start: u32,
    pub end: u32,
}

impl Span {
    pub fn new(start: usize, end: usize) -> Self {
        Self {
            start: start as u32,
            end: end as u32,
        }
    }
}

/// A parse or resolve error that points at the bad token.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type, thiserror::Error)]
#[error("{message}")]
pub struct QueryError {
    pub message: String,
    pub span: Span,
}

// ---------------------------------------------------------------------------------------------
// Raw layer (parser output)
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RawQuery {
    pub clauses: Vec<RawClause>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RawClause {
    pub negated: bool,
    pub kind: RawClauseKind,
    /// The whole clause including a leading `-`.
    pub span: Span,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub enum RawClauseKind {
    /// Free text. `quoted` is true for `"a phrase"`.
    Text { text: String, quoted: bool },
    /// `name:value[,value...]`. `name` is lowercased.
    Field {
        name: String,
        name_span: Span,
        values: Vec<RawValue>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RawValue {
    /// The value without surrounding quotes.
    pub text: String,
    pub quoted: bool,
    pub span: Span,
}

// ---------------------------------------------------------------------------------------------
// Resolved layer (store input)
// ---------------------------------------------------------------------------------------------

/// A resolved query: every clause must match (AND).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type, Default)]
pub struct Query {
    pub clauses: Vec<Clause>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
pub struct Clause {
    pub negated: bool,
    pub predicate: Predicate,
    pub span: Span,
}

/// One predicate. Lists inside a predicate are OR.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Predicate {
    /// Full-text match. `prefix` is true for bare words (prefix match), false for phrases.
    Text {
        text: String,
        prefix: bool,
    },
    /// Tag facet match. `facet` is a facet key (`elements`, `materiality`, … or a custom facet),
    /// or `None` for `tag:` (any facet). Values are tag names, slugs, or aliases; a tag filter
    /// also matches descendants of the tag.
    Tag {
        facet: Option<String>,
        values: Vec<String>,
    },
    /// Entity match by name, alias, or slug (case and accent insensitive, prefix allowed).
    Entity {
        entity: EntityField,
        values: Vec<String>,
    },
    /// Works placed in a box on the map, in millionths of a degree. West above east crosses the
    /// date line.
    Area {
        south: i64,
        west: i64,
        north: i64,
        east: i64,
    },
    /// Building year range, inclusive. `None` means open-ended.
    Year {
        from: Option<i32>,
        to: Option<i32>,
    },
    /// Building decade, e.g. 1960 for `decade:1960s`. OR across values.
    Decade {
        decades: Vec<i32>,
    },
    Orientation {
        values: Vec<Orientation>,
    },
    /// Folder path prefix (case-insensitive). Matches files under that folder.
    Folder {
        paths: Vec<String>,
    },
    /// Collection by name.
    Collection {
        names: Vec<String>,
    },
    /// Building status (`built`, `unbuilt`, `competition`, `under_construction`, `demolished`,
    /// `renovated`).
    Status {
        values: Vec<crate::model::ProjectStatus>,
    },
    Has {
        what: HasWhat,
    },
    Is {
        what: IsWhat,
    },
    NeedsReview,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum EntityField {
    Architect,
    Building,
    /// The kind of work an image belongs to (`kind:sculpture`).
    Kind,
    Photographer,
    City,
    /// The state or region a work is in (`state:missouri`).
    State,
    Country,
    /// The museum or collection that holds a work of art (`museum:moma`).
    Museum,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum Orientation {
    Landscape,
    Portrait,
    Square,
    Panorama,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum HasWhat {
    Boxes,
    Building,
    Tags,
    Note,
    Gps,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum IsWhat {
    Favorite,
    Untagged,
    Missing,
    Cloud,
    Duplicate,
    Offline,
    /// The image's work is marked prominent architecture (D-151).
    Prominent,
    /// The image is of no named work (D-154).
    Anonymous,
    /// Fine art, or architecture (D-169).
    Art,
    Architecture,
    /// The user's Claude suggested a work that nobody has looked at yet (D-171).
    Suggested,
    /// The image is in the work the user's Claude found.
    Identified,
}

/// What the resolver needs to know about the library's facets.
pub trait FacetLookup {
    /// Map a field name the user typed to a tag facet key, if it names a tag facet.
    /// Built-in aliases (`element` → `elements`, `material` → `materiality`, `type` → `types`,
    /// `space` → `spaces`, `media` → `media`, `style` → `styles`, `idea` → `ideas`,
    /// `location` → `locations`) are handled by the resolver; this is for custom facets
    /// (their key and a normalized form of their name).
    fn tag_facet_key(&self, field: &str) -> Option<String>;
}

/// A lookup with no custom facets.
pub struct BuiltinFacets;

impl FacetLookup for BuiltinFacets {
    fn tag_facet_key(&self, _field: &str) -> Option<String> {
        None
    }
}
