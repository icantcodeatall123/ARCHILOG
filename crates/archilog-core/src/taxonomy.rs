//! The default taxonomy seed: parsing, flattening to rows with stable seed keys, and the
//! per-tag seed hash used by the upgrade rules (docs/TAXONOMY.md).

use serde::Deserialize;

use crate::model::AppliesTo;
use crate::text::slug;

/// The taxonomy seed embedded at build time.
pub const TAXONOMY_TOML: &str = include_str!("../../../seed/taxonomy.toml");

#[derive(Debug, thiserror::Error)]
pub enum SeedError {
    #[error("invalid seed TOML: {0}")]
    Toml(#[from] toml::de::Error),
    #[error("invalid seed: {0}")]
    Invalid(String),
}

#[derive(Debug, Clone, Deserialize)]
pub struct TaxonomySeed {
    pub version: u32,
    #[serde(rename = "facet")]
    pub facets: Vec<SeedFacet>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SeedFacet {
    pub key: String,
    pub name: String,
    pub hierarchical: bool,
    pub applies_to: String,
    pub show_in_index: bool,
    pub sort_order: i64,
    #[serde(default, rename = "group")]
    pub groups: Vec<SeedGroup>,
    #[serde(default)]
    pub tags: Vec<SeedTagSpec>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SeedGroup {
    pub name: String,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub tags: Vec<SeedTagSpec>,
}

/// A tag in the seed: either a plain name or `{ name, key, seed_key, aliases }`.
///
/// `seed_key` is for a tag moved from another group: it keeps the whole key it had there, so an
/// upgrade moves the tag (and everything tagged with it) instead of adding a second one.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum SeedTagSpec {
    Name(String),
    Full {
        name: String,
        #[serde(default)]
        key: Option<String>,
        #[serde(default)]
        seed_key: Option<String>,
        #[serde(default)]
        aliases: Vec<String>,
    },
}

impl SeedTagSpec {
    fn name(&self) -> &str {
        match self {
            Self::Name(n) => n,
            Self::Full { name, .. } => name,
        }
    }
    fn key_part(&self) -> String {
        match self {
            Self::Full { key: Some(k), .. } => k.clone(),
            _ => slug(self.name()),
        }
    }
    /// The tag's seed key under `parent`: its own whole key if it kept one when it moved.
    fn seed_key(&self, parent: &str) -> String {
        match self {
            Self::Full {
                seed_key: Some(k), ..
            } => k.clone(),
            _ => format!("{parent}.{}", self.key_part()),
        }
    }
    fn aliases(&self) -> Vec<String> {
        match self {
            Self::Name(_) => vec![],
            Self::Full { aliases, .. } => aliases.clone(),
        }
    }
}

/// A facet row to seed.
#[derive(Debug, Clone, PartialEq)]
pub struct FacetRow {
    pub seed_key: String,
    pub key: String,
    pub name: String,
    pub hierarchical: bool,
    pub applies_to: AppliesTo,
    pub show_in_index: bool,
    pub sort_order: i64,
    pub seed_hash: String,
}

/// A tag row to seed. Groups are tags too (parent of their children).
#[derive(Debug, Clone, PartialEq)]
pub struct TagRow {
    pub seed_key: String,
    pub facet_key: String,
    pub parent_seed_key: Option<String>,
    pub name: String,
    pub aliases: Vec<String>,
    pub color: Option<String>,
    pub sort_order: i64,
    pub seed_hash: String,
}

#[derive(Debug, Clone)]
pub struct SeedRows {
    pub version: u32,
    pub facets: Vec<FacetRow>,
    /// Parents always come before their children.
    pub tags: Vec<TagRow>,
}

pub fn parse_taxonomy(toml_src: &str) -> Result<TaxonomySeed, SeedError> {
    Ok(toml::from_str(toml_src)?)
}

/// The embedded default taxonomy, flattened.
pub fn default_seed() -> SeedRows {
    flatten(&parse_taxonomy(TAXONOMY_TOML).expect("embedded taxonomy.toml is valid"))
        .expect("embedded taxonomy.toml is consistent")
}

/// Stable hash of the seeded fields of a facet. Changes when the seed changes these fields.
pub fn facet_hash(
    name: &str,
    hierarchical: bool,
    applies_to: AppliesTo,
    show: bool,
    order: i64,
) -> String {
    hash_parts(&[
        name,
        if hierarchical { "1" } else { "0" },
        applies_to.as_str(),
        if show { "1" } else { "0" },
        &order.to_string(),
    ])
}

/// Stable hash of the seeded fields of a tag. Compared with the same hash of the row's current
/// fields: equal means "the user has not changed this tag".
pub fn tag_hash(
    name: &str,
    parent_seed_key: Option<&str>,
    aliases: &[String],
    color: Option<&str>,
    sort_order: i64,
) -> String {
    let aliases = aliases.join("\u{1f}");
    hash_parts(&[
        name,
        parent_seed_key.unwrap_or(""),
        &aliases,
        color.unwrap_or(""),
        &sort_order.to_string(),
    ])
}

/// FNV-1a 64 over the parts, hex. Not cryptographic; it only detects edits.
fn hash_parts(parts: &[&str]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for p in parts {
        for b in p.as_bytes().iter().chain(std::iter::once(&0x1e)) {
            h ^= u64::from(*b);
            h = h.wrapping_mul(0x100000001b3);
        }
    }
    format!("{h:016x}")
}

pub fn flatten(seed: &TaxonomySeed) -> Result<SeedRows, SeedError> {
    let mut facets = Vec::new();
    let mut tags = Vec::new();
    let mut seen = std::collections::HashSet::new();

    for f in &seed.facets {
        let applies_to = AppliesTo::parse(&f.applies_to)
            .ok_or_else(|| SeedError::Invalid(format!("facet {}: bad applies_to", f.key)))?;
        facets.push(FacetRow {
            seed_key: format!("facet.{}", f.key),
            key: f.key.clone(),
            name: f.name.clone(),
            hierarchical: f.hierarchical,
            applies_to,
            show_in_index: f.show_in_index,
            sort_order: f.sort_order,
            seed_hash: facet_hash(
                &f.name,
                f.hierarchical,
                applies_to,
                f.show_in_index,
                f.sort_order,
            ),
        });

        let mut push = |row: TagRow| -> Result<(), SeedError> {
            if !seen.insert(row.seed_key.clone()) {
                return Err(SeedError::Invalid(format!(
                    "duplicate seed key {}",
                    row.seed_key
                )));
            }
            tags.push(row);
            Ok(())
        };

        for (gi, g) in f.groups.iter().enumerate() {
            let gkey = format!(
                "{}.{}",
                f.key,
                g.key.clone().unwrap_or_else(|| slug(&g.name))
            );
            let gorder = (gi as i64 + 1) * 1000;
            push(TagRow {
                seed_hash: tag_hash(&g.name, None, &[], g.color.as_deref(), gorder),
                seed_key: gkey.clone(),
                facet_key: f.key.clone(),
                parent_seed_key: None,
                name: g.name.clone(),
                aliases: vec![],
                color: g.color.clone(),
                sort_order: gorder,
            })?;
            for (ti, t) in g.tags.iter().enumerate() {
                let order = ti as i64 + 1;
                let aliases = t.aliases();
                push(TagRow {
                    seed_hash: tag_hash(t.name(), Some(&gkey), &aliases, None, order),
                    seed_key: t.seed_key(&gkey),
                    facet_key: f.key.clone(),
                    parent_seed_key: Some(gkey.clone()),
                    name: t.name().to_string(),
                    aliases,
                    color: None,
                    sort_order: order,
                })?;
            }
        }
        for (ti, t) in f.tags.iter().enumerate() {
            let order = ti as i64 + 1;
            let aliases = t.aliases();
            push(TagRow {
                seed_hash: tag_hash(t.name(), None, &aliases, None, order),
                seed_key: t.seed_key(&f.key),
                facet_key: f.key.clone(),
                parent_seed_key: None,
                name: t.name().to_string(),
                aliases,
                color: None,
                sort_order: order,
            })?;
        }
    }
    Ok(SeedRows {
        version: seed.version,
        facets,
        tags,
    })
}

/// Index menu facet keys of the tag facets, mapped from the query field aliases.
pub fn builtin_tag_facet(field: &str) -> Option<&'static str> {
    Some(match field {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_seed_flattens() {
        let rows = default_seed();
        assert_eq!(rows.version, 2);
        assert_eq!(rows.facets.len(), 8);
        let beam = rows
            .tags
            .iter()
            .find(|t| t.seed_key == "elements.structure.beam")
            .expect("beam");
        assert_eq!(beam.parent_seed_key.as_deref(), Some("elements.structure"));
        assert!(
            rows.tags
                .iter()
                .any(|t| t.seed_key == "materiality.glass-and-plastics.etfe")
        );
        assert!(rows.tags.iter().any(|t| t.seed_key == "styles.brutalism"));
        assert!(
            rows.tags
                .iter()
                .any(|t| t.seed_key == "types.health-and-sport.bath-and-spa")
        );
        let structure = rows
            .tags
            .iter()
            .find(|t| t.seed_key == "elements.structure")
            .unwrap();
        assert_eq!(structure.color.as_deref(), Some("structure"));
        // Parents precede children.
        let pos = |k: &str| rows.tags.iter().position(|t| t.seed_key == k).unwrap();
        assert!(pos("elements.structure") < pos("elements.structure.beam"));
        assert!(rows.tags.len() > 400, "got {}", rows.tags.len());
    }

    #[test]
    fn hash_detects_edits() {
        let a = tag_hash("Beam", Some("elements.structure"), &[], None, 1);
        let b = tag_hash("Beams", Some("elements.structure"), &[], None, 1);
        assert_ne!(a, b);
        assert_eq!(
            a,
            tag_hash("Beam", Some("elements.structure"), &[], None, 1)
        );
    }

    #[test]
    fn duplicate_keys_are_rejected() {
        let seed = parse_taxonomy(
            r#"version = 1
[[facet]]
key = "x"
name = "X"
hierarchical = false
applies_to = "any"
show_in_index = true
sort_order = 1
tags = ["A b", "a-b"]
"#,
        )
        .unwrap();
        assert!(flatten(&seed).is_err());
    }
}
