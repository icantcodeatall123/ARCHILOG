//! Facet catalog: tag facets come from the database; entity and derived facets are fixed.

use serde::{Deserialize, Serialize};
use specta::Type;

use crate::model::Domain;

/// A facet that is not backed by tags.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum FixedFacet {
    Architects,
    Photographers,
    Buildings,
    /// What the works are: building, folly, installation, sculpture.
    Kinds,
    Cities,
    Countries,
    /// Every place as one tree: country, then state or region, then city.
    Places,
    Collections,
    /// The museums and collections that hold the works of art.
    Museums,
    Decade,
    Orientation,
    HasBoxes,
    Status,
}

impl FixedFacet {
    pub fn key(self) -> &'static str {
        match self {
            Self::Architects => "architects",
            Self::Photographers => "photographers",
            Self::Buildings => "buildings",
            Self::Kinds => "kinds",
            Self::Cities => "cities",
            Self::Countries => "countries",
            Self::Places => "places",
            Self::Collections => "collections",
            Self::Museums => "museums",
            Self::Decade => "decade",
            Self::Orientation => "orientation",
            Self::HasBoxes => "has-boxes",
            Self::Status => "status",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Architects => "Architects and artists",
            Self::Photographers => "Photographers",
            Self::Buildings => "Works",
            Self::Kinds => "Kind of work",
            Self::Cities => "Cities",
            Self::Countries => "Countries",
            Self::Places => "Places",
            Self::Collections => "Collections",
            Self::Museums => "Museums",
            Self::Decade => "Decade",
            Self::Orientation => "Orientation",
            Self::HasBoxes => "Snips",
            Self::Status => "Status",
        }
    }

    /// The query field for a value of this facet.
    pub fn field(self) -> &'static str {
        match self {
            Self::Architects => "architect",
            Self::Photographers => "photographer",
            Self::Buildings => "building",
            Self::Kinds => "kind",
            Self::Cities => "city",
            Self::Countries => "country",
            Self::Places => "country",
            Self::Collections => "collection",
            Self::Museums => "museum",
            Self::Decade => "decade",
            Self::Orientation => "orientation",
            Self::HasBoxes => "has",
            Self::Status => "status",
        }
    }
}

/// The index menu order. Tag facets are referenced by key; the rest are fixed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(tag = "type", content = "key", rename_all = "camelCase")]
pub enum IndexEntry {
    Tags(String),
    Fixed(FixedFacet),
}

pub fn default_index_order() -> Vec<IndexEntry> {
    vec![
        IndexEntry::Tags("elements".into()),
        IndexEntry::Fixed(FixedFacet::Architects),
        IndexEntry::Fixed(FixedFacet::Buildings),
        IndexEntry::Fixed(FixedFacet::Cities),
        IndexEntry::Tags("materiality".into()),
        IndexEntry::Tags("types".into()),
        IndexEntry::Tags("spaces".into()),
        IndexEntry::Tags("media".into()),
        IndexEntry::Tags("styles".into()),
        IndexEntry::Tags("ideas".into()),
        IndexEntry::Tags("medium".into()),
        IndexEntry::Tags("subjects".into()),
        IndexEntry::Tags("movements".into()),
        IndexEntry::Fixed(FixedFacet::Museums),
        IndexEntry::Fixed(FixedFacet::Collections),
    ]
}

/// The domain a facet belongs to, for facets that only make sense in one (D-169). The index of
/// the other domain leaves such a facet out unless an image there uses it.
pub fn facet_domain(key: &str) -> Option<Domain> {
    match key {
        "elements" | "materiality" | "types" | "spaces" | "media" => Some(Domain::Architecture),
        "medium" | "subjects" | "movements" | "museums" => Some(Domain::Art),
        _ => None,
    }
}

/// `decade:1960s` and friends: the decade start for a year.
pub fn decade_of(year: i32) -> i32 {
    year.div_euclid(10) * 10
}

/// Quote a value for the query language when needed.
pub fn quote_value(v: &str) -> String {
    if v.is_empty()
        || v.chars()
            .any(|c| c.is_whitespace() || c == ',' || c == '+' || c == '"' || c == ':')
    {
        format!("\"{}\"", v.replace('"', ""))
    } else {
        v.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decades() {
        assert_eq!(decade_of(1969), 1960);
        assert_eq!(decade_of(2000), 2000);
    }

    #[test]
    fn quoting() {
        assert_eq!(quote_value("beam"), "beam");
        assert_eq!(quote_value("therme vals"), "\"therme vals\"");
        assert_eq!(quote_value("D:\\Refs"), "\"D:\\Refs\"");
    }
}
