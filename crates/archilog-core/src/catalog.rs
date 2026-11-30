//! Starter catalog of architects, buildings, and photographers (seed/catalog.toml).
//! Facts are filled only where verified; missing fields were not verified.

use serde::Deserialize;

use crate::model::{CreditRole, PersonKind, Profession, ProjectStatus};

/// The starter catalog embedded at build time.
pub const CATALOG_TOML: &str = include_str!("../../../seed/catalog.toml");

pub fn default_catalog() -> Catalog {
    parse_catalog(CATALOG_TOML).expect("embedded catalog.toml is valid")
}

#[derive(Debug, Clone, Deserialize)]
pub struct Catalog {
    pub version: u32,
    #[serde(default, rename = "person")]
    pub people: Vec<CatalogPerson>,
    #[serde(default, rename = "building")]
    pub buildings: Vec<CatalogBuilding>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CatalogPerson {
    pub key: String,
    pub name: String,
    pub sort_name: Option<String>,
    pub kind: PersonKind,
    #[serde(default)]
    pub professions: Vec<Profession>,
    pub birth_year: Option<i32>,
    pub death_year: Option<i32>,
    pub country: Option<String>,
    pub website: Option<String>,
    #[serde(default)]
    pub aliases: Vec<String>,
    #[serde(default)]
    pub members: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CatalogBuilding {
    pub key: String,
    pub name: String,
    #[serde(default)]
    pub aliases: Vec<String>,
    pub year_start: Option<i32>,
    pub year_end: Option<i32>,
    pub status: Option<ProjectStatus>,
    pub city: Option<String>,
    pub region: Option<String>,
    pub country: Option<String>,
    #[serde(default)]
    pub credits: Vec<CatalogCredit>,
    #[serde(default)]
    pub types: Vec<String>,
    #[serde(default)]
    pub styles: Vec<String>,
    #[serde(default)]
    pub materials: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CatalogCredit {
    pub person: String,
    pub role: CreditRole,
}

#[derive(Debug, thiserror::Error)]
pub enum CatalogError {
    #[error("invalid catalog TOML: {0}")]
    Toml(#[from] toml::de::Error),
    #[error("invalid catalog: {0}")]
    Invalid(String),
}

/// Parse and check references (credits and members point at people in the file; keys unique).
pub fn parse_catalog(src: &str) -> Result<Catalog, CatalogError> {
    let cat: Catalog = toml::from_str(src)?;
    let mut keys = std::collections::HashSet::new();
    for p in &cat.people {
        if !keys.insert(p.key.as_str()) {
            return Err(CatalogError::Invalid(format!("duplicate key {}", p.key)));
        }
    }
    let people: std::collections::HashSet<&str> =
        cat.people.iter().map(|p| p.key.as_str()).collect();
    for p in &cat.people {
        for m in &p.members {
            if !people.contains(m.as_str()) {
                return Err(CatalogError::Invalid(format!(
                    "{}: unknown member {m}",
                    p.key
                )));
            }
        }
    }
    for b in &cat.buildings {
        if !keys.insert(b.key.as_str()) {
            return Err(CatalogError::Invalid(format!("duplicate key {}", b.key)));
        }
        for c in &b.credits {
            if !people.contains(c.person.as_str()) {
                return Err(CatalogError::Invalid(format!(
                    "{}: unknown person {}",
                    b.key, c.person
                )));
            }
        }
    }
    Ok(cat)
}
