//! Read models shaped for screens. The UI never joins data itself.

use std::collections::{HashMap, HashSet};

use archilog_core::geometry::NormRect;
use archilog_core::model::Domain;
use serde::{Deserialize, Serialize};
use specta::Type;
use sqlx::SqliteConnection;

use crate::identify::IdentificationInfo;
use crate::util::{parse_json_list, placeholders};
use crate::{Store, StoreError, StoreResult};

// ---------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FacetInfo {
    pub id: String,
    pub key: String,
    pub name: String,
    pub sort_order: i64,
    pub is_system: bool,
    pub hierarchical: bool,
    pub applies_to: String,
    pub show_in_index: bool,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TagInfo {
    pub id: String,
    pub facet_id: String,
    pub facet_key: String,
    pub parent_id: Option<String>,
    pub name: String,
    pub slug: String,
    pub aliases: Vec<String>,
    pub description: Option<String>,
    /// Own color token, or the color of the nearest ancestor that has one (element groups).
    pub color: Option<String>,
    pub seed_key: Option<String>,
    pub is_system: bool,
    pub hidden: bool,
    pub sort_order: i64,
}

/// A tag as shown on an item, with where it came from.
#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TagRef {
    pub id: String,
    pub name: String,
    pub facet_key: String,
    pub facet_name: String,
    pub color: Option<String>,
    /// For inherited tags: "building" with the building's id and name.
    pub source: Option<TagSourceRef>,
    /// manual, folder_rule, xmp_import (direct tags only).
    pub origin: Option<String>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TagSourceRef {
    pub kind: String,
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NameRef {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PersonInfo {
    pub id: String,
    pub name: String,
    pub sort_name: String,
    pub kind: String,
    pub birth_year: Option<i32>,
    pub death_year: Option<i32>,
    pub country: Option<String>,
    pub website: Option<String>,
    pub note: Option<String>,
    pub aliases: Vec<String>,
    pub professions: Vec<String>,
    pub is_starter: bool,
    pub firms: Vec<NameRef>,
    pub members: Vec<NameRef>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CreditView {
    pub person_id: String,
    pub name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    pub id: String,
    pub name: String,
    pub domain: Domain,
    /// What the work is: building, folly, installation, sculpture, or any other word (lowercase).
    pub kind: String,
    pub aliases: Vec<String>,
    pub year_start: Option<i32>,
    pub year_end: Option<i32>,
    pub status: Option<String>,
    pub city: Option<String>,
    pub region: Option<String>,
    pub country: Option<String>,
    pub address: Option<String>,
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub website: Option<String>,
    pub note: Option<String>,
    pub hero_asset_id: Option<String>,
    /// The full name, when `name` is a nickname (D-153).
    pub official_name: Option<String>,
    /// A work of art's label: what it is made of, how large it is, who holds it (D-169).
    pub medium: Option<String>,
    pub dimensions: Option<String>,
    pub held_at: Option<String>,
    /// Prominent architecture, marked by hand (D-151).
    pub prominent: bool,
    pub is_starter: bool,
    pub credits: Vec<CreditView>,
    pub tags: Vec<TagRef>,
    pub asset_count: u32,
}

/// A grid card: an image or a snip.
#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CardView {
    pub id: String,
    pub kind: String,
    pub asset_id: String,
    pub region_id: Option<String>,
    pub file_name: String,
    pub folder: String,
    pub title: Option<String>,
    pub width: u32,
    pub height: u32,
    pub favorite: bool,
    pub box_count: u32,
    /// ok, missing, cloud_only, offline, error, unsupported, pending
    pub status: String,
    pub building: Option<NameRef>,
    /// The work is prominent architecture (D-151): its title image wears a medal.
    pub prominent: bool,
    /// The image is of no named work (D-154).
    pub anonymous: bool,
    pub architect: Option<NameRef>,
    pub city: Option<String>,
    /// The work's state (in the US) or region, and its country: the caption's second line.
    pub region: Option<String>,
    pub country: Option<String>,
    /// What it shows, for a name that is not the file name: up to two tags of its own (an
    /// image's, or a snip's; a snip without tags gives its label). Empty when nothing is known.
    pub subjects: Vec<String>,
    /// For snips: the element name (first box tag), the rect, the box version. An image set as
    /// an element has the element's name too (D-163).
    pub element: Option<String>,
    pub element_color: Option<String>,
    pub rect: Option<NormRect>,
    pub region_version: Option<i64>,
    pub content_hash: String,
    pub domain: Domain,
    /// The piece in the photo (D-170): an image's card shows only this part of it.
    pub crop: Option<NormRect>,
    /// Names the frame in the address of its picture ([`NormRect::version`]).
    pub crop_version: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileLocation {
    pub file_id: String,
    pub root_id: String,
    pub root_label: String,
    pub root_status: String,
    pub path: String,
    pub rel_path: String,
    pub size: f64,
    pub status: String,
    pub is_primary: bool,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RegionView {
    pub id: String,
    pub rect: NormRect,
    pub label: Option<String>,
    pub note: Option<String>,
    pub z_index: i64,
    pub version: i64,
    pub needs_review: bool,
    pub tags: Vec<TagRef>,
    /// Color token of the element group of the first element tag, for the outline.
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AssetCredit {
    pub person_id: String,
    pub name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ViewerItem {
    pub id: String,
    pub content_hash: String,
    pub width: u32,
    pub height: u32,
    pub orientation: u8,
    pub format: Option<String>,
    pub taken_at: Option<String>,
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub gps_lat: Option<f64>,
    pub gps_lon: Option<f64>,
    pub title: Option<String>,
    pub note: Option<String>,
    pub favorite: bool,
    /// Of no named work (D-154).
    pub anonymous: bool,
    pub source_url: Option<String>,
    pub source_note: Option<String>,
    pub license_note: Option<String>,
    pub needs_review: bool,
    pub added_at: String,
    pub file_name: String,
    pub locations: Vec<FileLocation>,
    pub buildings: Vec<ProjectInfo>,
    pub credits: Vec<AssetCredit>,
    pub direct_tags: Vec<TagRef>,
    pub inherited_tags: Vec<TagRef>,
    pub regions: Vec<RegionView>,
    pub collections: Vec<NameRef>,
    /// The scale lengths are measured with, once set (D-142).
    pub drawing_scale: Option<archilog_core::model::DrawingScale>,
    /// What the image shows, for its name when it has no title (see [`CardView::subjects`]).
    pub subjects: Vec<String>,
    pub domain: Domain,
    /// The piece in the photo (D-170), and whether the user framed it.
    pub crop: Option<NormRect>,
    pub crop_version: Option<u32>,
    pub crop_by_hand: bool,
    /// What the user's Claude made of it (D-171), once it was asked.
    pub identification: Option<IdentificationInfo>,
}

// ---------------------------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------------------------

type TagRow = (
    String,
    String,
    String,
    Option<String>,
    String,
    String,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
    i64,
    i64,
    i64,
);

/// One part of "region, unit separator, country"; empty parts are none.
fn place_part(joined: &Option<String>, i: usize) -> Option<String> {
    joined
        .as_deref()?
        .split('\u{1f}')
        .nth(i)
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .map(str::to_owned)
}

/// Color tokens resolved through ancestors (element group colors).
async fn tag_colors(conn: &mut SqliteConnection) -> StoreResult<HashMap<String, String>> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        "SELECT tc.descendant_id, t.color FROM tag_closure tc JOIN tags t ON t.id = tc.ancestor_id
         WHERE t.color IS NOT NULL ORDER BY tc.depth DESC",
    )
    .fetch_all(&mut *conn)
    .await?;
    // Deepest ancestor first is overwritten by nearer ones: iterate depth DESC, insert last wins.
    let mut map = HashMap::new();
    for (id, color) in rows {
        map.insert(id, color);
    }
    Ok(map)
}

impl Store {
    pub async fn facets(&self) -> StoreResult<Vec<FacetInfo>> {
        let rows: Vec<(String, String, String, i64, i64, i64, String, i64, Option<String>)> = sqlx::query_as(
            "SELECT id, key, name, sort_order, is_system, hierarchical, applies_to, show_in_index, color FROM facets ORDER BY sort_order, name",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| FacetInfo {
                id: r.0,
                key: r.1,
                name: r.2,
                sort_order: r.3,
                is_system: r.4 != 0,
                hierarchical: r.5 != 0,
                applies_to: r.6,
                show_in_index: r.7 != 0,
                color: r.8,
            })
            .collect())
    }

    pub async fn tags(&self, facet_id: Option<&str>) -> StoreResult<Vec<TagInfo>> {
        let mut conn = self.pool.acquire().await?;
        let colors = tag_colors(&mut conn).await?;
        let rows: Vec<TagRow> = sqlx::query_as(
            "SELECT t.id, t.facet_id, f.key, t.parent_id, t.name, t.slug, t.aliases, t.description, t.color, t.seed_key, t.is_system, t.hidden, t.sort_order
             FROM tags t JOIN facets f ON f.id = t.facet_id
             WHERE (?1 IS NULL OR t.facet_id = ?1) ORDER BY f.sort_order, t.sort_order, t.name_fold",
        )
        .bind(facet_id)
        .fetch_all(&mut *conn)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| TagInfo {
                color: r.8.or_else(|| colors.get(&r.0).cloned()),
                id: r.0,
                facet_id: r.1,
                facet_key: r.2,
                parent_id: r.3,
                name: r.4,
                slug: r.5,
                aliases: parse_json_list(&r.6),
                description: r.7,
                seed_key: r.9,
                is_system: r.10 != 0,
                hidden: r.11 != 0,
                sort_order: r.12,
            })
            .collect())
    }

    pub async fn people(&self) -> StoreResult<Vec<PersonInfo>> {
        let mut conn = self.pool.acquire().await?;
        load_people(&mut conn, None).await
    }

    pub async fn person(&self, id: &str) -> StoreResult<PersonInfo> {
        let mut conn = self.pool.acquire().await?;
        load_people(&mut conn, Some(id))
            .await?
            .into_iter()
            .next()
            .ok_or_else(|| StoreError::not_found("person", id))
    }

    pub async fn projects(&self) -> StoreResult<Vec<ProjectInfo>> {
        let mut conn = self.pool.acquire().await?;
        load_projects(&mut conn, None).await
    }

    pub async fn project(&self, id: &str) -> StoreResult<ProjectInfo> {
        let mut conn = self.pool.acquire().await?;
        load_projects(&mut conn, Some(&[id.to_string()]))
            .await?
            .into_iter()
            .next()
            .ok_or_else(|| StoreError::not_found("building", id))
    }

    /// Cards for result items. `kinds[i]` is 'a' or 'r' for `ids[i]`.
    pub async fn cards(&self, kinds: &str, ids: &[String]) -> StoreResult<Vec<CardView>> {
        let mut conn = self.pool.acquire().await?;
        load_cards(&mut conn, kinds, ids).await
    }

    pub async fn viewer_item(&self, asset_id: &str) -> StoreResult<ViewerItem> {
        let mut conn = self.pool.acquire().await?;
        load_viewer_item(&mut conn, asset_id).await
    }
}

async fn load_people(
    conn: &mut SqliteConnection,
    id: Option<&str>,
) -> StoreResult<Vec<PersonInfo>> {
    type Row = (
        String,
        String,
        String,
        String,
        Option<i32>,
        Option<i32>,
        Option<String>,
        Option<String>,
        Option<String>,
        String,
        String,
        i64,
    );
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, name, sort_name, kind, birth_year, death_year, country, website, note, aliases, professions, is_starter
         FROM people WHERE (?1 IS NULL OR id = ?1) ORDER BY lower(sort_name)",
    )
    .bind(id)
    .fetch_all(&mut *conn)
    .await?;
    let links: Vec<(String, String, String, String)> = sqlx::query_as(
        "SELECT fm.firm_id, f.name, fm.person_id, p.name FROM firm_members fm
         JOIN people f ON f.id = fm.firm_id JOIN people p ON p.id = fm.person_id",
    )
    .fetch_all(&mut *conn)
    .await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let firms = links
                .iter()
                .filter(|l| l.2 == r.0)
                .map(|l| NameRef {
                    id: l.0.clone(),
                    name: l.1.clone(),
                })
                .collect();
            let members = links
                .iter()
                .filter(|l| l.0 == r.0)
                .map(|l| NameRef {
                    id: l.2.clone(),
                    name: l.3.clone(),
                })
                .collect();
            PersonInfo {
                id: r.0,
                name: r.1,
                sort_name: r.2,
                kind: r.3,
                birth_year: r.4,
                death_year: r.5,
                country: r.6,
                website: r.7,
                note: r.8,
                aliases: parse_json_list(&r.9),
                professions: parse_json_list(&r.10),
                is_starter: r.11 != 0,
                firms,
                members,
            }
        })
        .collect())
}

async fn tag_refs_for(
    conn: &mut SqliteConnection,
    sql: &str,
    ids: &[String],
) -> StoreResult<Vec<(String, TagRef)>> {
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let colors = tag_colors(conn).await?;
    let sql = sql.replace("{}", &placeholders(ids.len()));
    let mut q = sqlx::query_as::<_, (String, String, String, String, String, Option<String>)>(
        ::sqlx::AssertSqlSafe(sql.clone()),
    );
    for id in ids {
        q = q.bind(id);
    }
    let rows = q.fetch_all(&mut *conn).await?;
    Ok(rows
        .into_iter()
        .map(|(owner, id, name, fkey, fname, origin)| {
            let color = colors.get(&id).cloned();
            (
                owner,
                TagRef {
                    id,
                    name,
                    facet_key: fkey,
                    facet_name: fname,
                    color,
                    source: None,
                    origin,
                },
            )
        })
        .collect())
}

async fn load_projects(
    conn: &mut SqliteConnection,
    ids: Option<&[String]>,
) -> StoreResult<Vec<ProjectInfo>> {
    #[derive(sqlx::FromRow)]
    struct Row {
        id: String,
        name: String,
        kind: String,
        aliases: String,
        year_start: Option<i32>,
        year_end: Option<i32>,
        status: Option<String>,
        city: Option<String>,
        region: Option<String>,
        country: Option<String>,
        address: Option<String>,
        lat: Option<f64>,
        lon: Option<f64>,
        website: Option<String>,
        note: Option<String>,
        hero_asset_id: Option<String>,
        official_name: Option<String>,
        domain: String,
        medium: Option<String>,
        dimensions: Option<String>,
        held_at: Option<String>,
        prominent: i64,
        is_starter: i64,
        asset_count: i64,
    }
    let base = "SELECT p.id, p.name, p.kind, p.aliases, p.year_start, p.year_end, p.status, p.city, p.region, p.country, p.address, p.lat, p.lon, p.website, p.note, p.hero_asset_id, p.official_name, p.domain, p.medium, p.dimensions, p.held_at, p.prominent, p.is_starter,
                (SELECT COUNT(*) FROM asset_projects ap WHERE ap.project_id = p.id) AS asset_count FROM projects p";
    let rows: Vec<Row> = match ids {
        Some(ids) if !ids.is_empty() => {
            let sql = format!(
                "{base} WHERE p.id IN ({}) ORDER BY p.name_fold",
                placeholders(ids.len())
            );
            let mut q = sqlx::query_as::<_, Row>(::sqlx::AssertSqlSafe(sql.clone()));
            for id in ids {
                q = q.bind(id);
            }
            q.fetch_all(&mut *conn).await?
        }
        Some(_) => vec![],
        None => {
            sqlx::query_as::<_, Row>(sqlf!("{base} ORDER BY p.name_fold"))
                .fetch_all(&mut *conn)
                .await?
        }
    };
    let pids: Vec<String> = rows.iter().map(|r| r.id.clone()).collect();
    let mut credits: HashMap<String, Vec<CreditView>> = HashMap::new();
    if !pids.is_empty() {
        for chunk in pids.chunks(500) {
            let sql = format!(
                "SELECT pc.project_id, pc.person_id, pe.name, pc.role FROM project_credits pc JOIN people pe ON pe.id = pc.person_id
                 WHERE pc.project_id IN ({}) ORDER BY pc.sort_order",
                placeholders(chunk.len())
            );
            let mut q = sqlx::query_as::<_, (String, String, String, String)>(
                ::sqlx::AssertSqlSafe(sql.clone()),
            );
            for id in chunk {
                q = q.bind(id);
            }
            for (pid, person_id, name, role) in q.fetch_all(&mut *conn).await? {
                credits.entry(pid).or_default().push(CreditView {
                    person_id,
                    name,
                    role,
                });
            }
        }
    }
    let mut tags: HashMap<String, Vec<TagRef>> = HashMap::new();
    for chunk in pids.chunks(500) {
        let refs = tag_refs_for(
            conn,
            "SELECT pt.project_id, t.id, t.name, f.key, f.name, NULL FROM project_tags pt JOIN tags t ON t.id = pt.tag_id JOIN facets f ON f.id = t.facet_id
             WHERE pt.project_id IN ({}) ORDER BY f.sort_order, t.name_fold",
            chunk,
        )
        .await?;
        for (owner, t) in refs {
            tags.entry(owner).or_default().push(t);
        }
    }
    Ok(rows
        .into_iter()
        .map(|r| ProjectInfo {
            credits: credits.remove(&r.id).unwrap_or_default(),
            tags: tags.remove(&r.id).unwrap_or_default(),
            id: r.id,
            name: r.name,
            kind: r.kind,
            aliases: parse_json_list(&r.aliases),
            year_start: r.year_start,
            year_end: r.year_end,
            status: r.status,
            city: r.city,
            region: r.region,
            country: r.country,
            address: r.address,
            lat: r.lat,
            lon: r.lon,
            website: r.website,
            note: r.note,
            hero_asset_id: r.hero_asset_id,
            official_name: r.official_name,
            domain: domain(&r.domain),
            medium: r.medium,
            dimensions: r.dimensions,
            held_at: r.held_at,
            prominent: r.prominent != 0,
            is_starter: r.is_starter != 0,
            asset_count: r.asset_count as u32,
        })
        .collect())
}

/// A stored domain; anything unknown reads as architecture, what everything was before art.
pub(crate) fn domain(v: &str) -> Domain {
    Domain::parse(v).unwrap_or(Domain::Architecture)
}

/// The frame stored for an image.
pub(crate) fn crop_rect(json: Option<&str>) -> Option<NormRect> {
    json.and_then(|j| serde_json::from_str(j).ok())
}

fn split_path(rel: &str) -> (String, String) {
    match rel.rfind(['\\', '/']) {
        Some(i) => (rel[i + 1..].to_string(), rel[..i].to_string()),
        None => (rel.to_string(), String::new()),
    }
}

/// Who a work is by (`CreditRole::AUTHORS`): architects, artists, designers.
pub(crate) const ARCHITECT_ROLES: &str = "('architect','design_architect','associate_architect','project_architect','landscape_architect','interior_designer','artist','designer')";

/// How many tags name an image or a snip.
const SUBJECTS: usize = 2;

/// What each image shows, for its name: up to two of its own tags, taken from the first facet
/// that has any (elements first). A tag is left out when one of its children is on the image
/// too ("Structure" beside "Arch" adds nothing). Colors never name anything (D-146).
async fn asset_subjects(
    conn: &mut SqliteConnection,
    asset_ids: &[String],
) -> StoreResult<HashMap<String, Vec<String>>> {
    let mut out: HashMap<String, Vec<String>> = HashMap::new();
    for chunk in asset_ids.chunks(400) {
        let sql = format!(
            "SELECT x.asset_id, t.id, t.parent_id, t.name, f.id
             FROM asset_tags x JOIN tags t ON t.id = x.tag_id JOIN facets f ON f.id = t.facet_id
             WHERE x.asset_id IN ({}) AND f.key <> 'colors'
             ORDER BY x.asset_id, f.key <> 'elements', f.sort_order, t.name_fold",
            placeholders(chunk.len())
        );
        type R = (String, String, Option<String>, String, String);
        let mut q = sqlx::query_as::<_, R>(::sqlx::AssertSqlSafe(sql.clone()));
        for id in chunk {
            q = q.bind(id);
        }
        let rows = q.fetch_all(&mut *conn).await?;
        let mut by_asset: Vec<(String, Vec<R>)> = Vec::new();
        for r in rows {
            match by_asset.last_mut() {
                Some((id, list)) if *id == r.0 => list.push(r),
                _ => by_asset.push((r.0.clone(), vec![r])),
            }
        }
        for (asset, tags) in by_asset {
            let parents: std::collections::HashSet<&str> =
                tags.iter().filter_map(|t| t.2.as_deref()).collect();
            let mut leaves = tags.iter().filter(|t| !parents.contains(t.1.as_str()));
            let Some(first) = leaves.next() else {
                continue;
            };
            let mut names = vec![first.3.clone()];
            names.extend(
                leaves
                    .filter(|t| t.4 == first.4)
                    .take(SUBJECTS - 1)
                    .map(|t| t.3.clone()),
            );
            out.insert(asset, names);
        }
    }
    Ok(out)
}

/// What each snip shows: up to two of its own tags, elements first.
async fn region_subjects(
    conn: &mut SqliteConnection,
    region_ids: &[String],
) -> StoreResult<HashMap<String, Vec<String>>> {
    let mut out: HashMap<String, Vec<String>> = HashMap::new();
    for chunk in region_ids.chunks(400) {
        let sql = format!(
            "SELECT rt.region_id, t.name FROM region_tags rt JOIN tags t ON t.id = rt.tag_id JOIN facets f ON f.id = t.facet_id
             WHERE rt.region_id IN ({}) AND f.key <> 'colors'
             ORDER BY rt.region_id, f.key <> 'elements', f.sort_order, t.name_fold",
            placeholders(chunk.len())
        );
        let mut q = sqlx::query_as::<_, (String, String)>(::sqlx::AssertSqlSafe(sql.clone()));
        for id in chunk {
            q = q.bind(id);
        }
        for (region, name) in q.fetch_all(&mut *conn).await? {
            let list = out.entry(region).or_default();
            if list.len() < SUBJECTS {
                list.push(name);
            }
        }
    }
    Ok(out)
}

/// The element each image set as one shows: its first element tag, the one picked when it was set.
async fn element_names(
    conn: &mut SqliteConnection,
    asset_ids: &[String],
) -> StoreResult<HashMap<String, String>> {
    let mut out = HashMap::new();
    for chunk in asset_ids.chunks(400) {
        let sql = format!(
            "SELECT x.asset_id, t.name FROM asset_tags x JOIN tags t ON t.id = x.tag_id JOIN facets f ON f.id = t.facet_id
             WHERE x.asset_id IN ({}) AND f.key = 'elements' ORDER BY x.created_at, t.name_fold",
            placeholders(chunk.len())
        );
        let mut q = sqlx::query_as::<_, (String, String)>(::sqlx::AssertSqlSafe(sql.clone()));
        for id in chunk {
            q = q.bind(id);
        }
        for (id, name) in q.fetch_all(&mut *conn).await? {
            out.entry(id).or_insert(name);
        }
    }
    Ok(out)
}

pub async fn load_cards(
    conn: &mut SqliteConnection,
    kinds: &str,
    ids: &[String],
) -> StoreResult<Vec<CardView>> {
    let kinds: Vec<char> = kinds.chars().collect();
    let region_ids: Vec<String> = ids
        .iter()
        .enumerate()
        .filter(|(i, _)| kinds.get(*i) == Some(&'r'))
        .map(|(_, id)| id.clone())
        .collect();
    // Region → (asset id, rect, version, first tag name, tag id)
    let mut regions: HashMap<String, (String, NormRect, i64, Option<String>, Option<String>)> =
        HashMap::new();
    for chunk in region_ids.chunks(500) {
        let sql = format!(
            "SELECT r.id, r.asset_id, r.x, r.y, r.w, r.h, r.version, r.label,
               (SELECT t.name FROM region_tags rt JOIN tags t ON t.id = rt.tag_id JOIN facets f ON f.id = t.facet_id WHERE rt.region_id = r.id AND f.key <> 'colors' ORDER BY f.key <> 'elements', f.sort_order, t.name_fold LIMIT 1),
               (SELECT t.id FROM region_tags rt JOIN tags t ON t.id = rt.tag_id JOIN facets f ON f.id = t.facet_id WHERE rt.region_id = r.id AND f.key <> 'colors' ORDER BY f.key <> 'elements', f.sort_order, t.name_fold LIMIT 1)
             FROM regions r WHERE r.id IN ({})",
            placeholders(chunk.len())
        );
        type R = (
            String,
            String,
            f64,
            f64,
            f64,
            f64,
            i64,
            Option<String>,
            Option<String>,
            Option<String>,
        );
        let mut q = sqlx::query_as::<_, R>(::sqlx::AssertSqlSafe(sql.clone()));
        for id in chunk {
            q = q.bind(id);
        }
        for r in q.fetch_all(&mut *conn).await? {
            regions.insert(
                r.0,
                (
                    r.1,
                    NormRect {
                        x: r.2,
                        y: r.3,
                        w: r.4,
                        h: r.5,
                    },
                    r.6,
                    r.8.or(r.7),
                    r.9,
                ),
            );
        }
    }
    let mut asset_ids: Vec<String> = Vec::new();
    for (i, id) in ids.iter().enumerate() {
        let a = if kinds.get(i) == Some(&'r') {
            regions.get(id).map(|r| r.0.clone())
        } else {
            Some(id.clone())
        };
        if let Some(a) = a
            && !asset_ids.contains(&a)
        {
            asset_ids.push(a);
        }
    }
    type A = (
        String,
        String,
        i64,
        i64,
        i64,
        String,
        String,
        i64,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    );
    let mut assets: HashMap<String, A> = HashMap::new();
    // Apart from the rest, which already has the 16 columns a row can hold.
    let mut art: HashMap<String, (Domain, Option<NormRect>)> = HashMap::new();
    for chunk in asset_ids.chunks(400) {
        let sql = format!(
            "SELECT a.id, a.content_hash, a.width, a.height, a.favorite + 2 * a.anonymous, a.sort_file_name, a.sort_folder,
               (SELECT COUNT(*) FROM regions r WHERE r.asset_id = a.id),
               (SELECT CASE WHEN EXISTS (SELECT 1 FROM files f JOIN roots ro ON ro.id = f.root_id WHERE f.asset_id = a.id AND f.status = 'ok' AND ro.status = 'online') THEN 'ok'
                            WHEN EXISTS (SELECT 1 FROM files f JOIN roots ro ON ro.id = f.root_id WHERE f.asset_id = a.id AND ro.status = 'offline') THEN 'offline'
                            ELSE (SELECT f.status FROM files f WHERE f.asset_id = a.id ORDER BY f.is_primary DESC LIMIT 1) END),
               a.title,
               (SELECT p.id FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id ORDER BY ap.is_primary DESC LIMIT 1),
               (SELECT p.name FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id ORDER BY ap.is_primary DESC LIMIT 1),
               (SELECT p.city FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id ORDER BY ap.is_primary DESC LIMIT 1),
               (SELECT pe.id FROM asset_projects ap JOIN project_credits pc ON pc.project_id = ap.project_id JOIN people pe ON pe.id = pc.person_id WHERE ap.asset_id = a.id AND pc.role IN {ARCHITECT_ROLES} ORDER BY ap.is_primary DESC, pc.sort_order LIMIT 1),
               (SELECT pe.name FROM asset_projects ap JOIN project_credits pc ON pc.project_id = ap.project_id JOIN people pe ON pe.id = pc.person_id WHERE ap.asset_id = a.id AND pc.role IN {ARCHITECT_ROLES} ORDER BY ap.is_primary DESC, pc.sort_order LIMIT 1),
               (SELECT coalesce(p.region, '') || char(31) || coalesce(p.country, '') || char(31) || p.prominent FROM asset_projects ap JOIN projects p ON p.id = ap.project_id WHERE ap.asset_id = a.id ORDER BY ap.is_primary DESC LIMIT 1)
             FROM assets a WHERE a.id IN ({})",
            placeholders(chunk.len())
        );
        let mut q = sqlx::query_as::<_, A>(::sqlx::AssertSqlSafe(sql.clone()));
        for id in chunk {
            q = q.bind(id);
        }
        for r in q.fetch_all(&mut *conn).await? {
            assets.insert(r.0.clone(), r);
        }
        let sql = format!(
            "SELECT id, domain, crop FROM assets WHERE id IN ({})",
            placeholders(chunk.len())
        );
        let mut q =
            sqlx::query_as::<_, (String, String, Option<String>)>(::sqlx::AssertSqlSafe(sql));
        for id in chunk {
            q = q.bind(id);
        }
        for (id, d, crop) in q.fetch_all(&mut *conn).await? {
            art.insert(id, (domain(&d), crop_rect(crop.as_deref())));
        }
    }
    let colors = if regions.is_empty() {
        HashMap::new()
    } else {
        tag_colors(conn).await?
    };
    let image_subjects = asset_subjects(conn, &asset_ids).await?;
    let snip_subjects = region_subjects(conn, &region_ids).await?;
    let set_as_element: Vec<String> = assets
        .values()
        .filter(|a| a.4 & 2 != 0)
        .map(|a| a.0.clone())
        .collect();
    let elements = element_names(conn, &set_as_element).await?;
    let mut out = Vec::with_capacity(ids.len());
    for (i, id) in ids.iter().enumerate() {
        let is_region = kinds.get(i) == Some(&'r');
        let region = if is_region { regions.get(id) } else { None };
        let asset_id = match region {
            Some(r) => r.0.clone(),
            None if is_region => continue,
            None => id.clone(),
        };
        let Some(a) = assets.get(&asset_id) else {
            continue;
        };
        let (domain, crop) = art
            .get(&asset_id)
            .copied()
            .unwrap_or((Domain::Architecture, None));
        out.push(CardView {
            domain,
            crop,
            crop_version: crop.map(NormRect::version),
            id: id.clone(),
            kind: if is_region { "r".into() } else { "a".into() },
            asset_id: asset_id.clone(),
            region_id: region.map(|_| id.clone()),
            file_name: a.5.clone(),
            folder: a.6.clone(),
            title: a.9.clone(),
            width: a.2.max(0) as u32,
            height: a.3.max(0) as u32,
            // Favorite and anonymous come as one value, bit by bit (a row holds at most 16 columns).
            favorite: a.4 & 1 != 0,
            anonymous: a.4 & 2 != 0,
            box_count: a.7 as u32,
            status: a.8.clone().unwrap_or_else(|| "pending".into()),
            building: a
                .10
                .clone()
                .zip(a.11.clone())
                .map(|(id, name)| NameRef { id, name }),
            architect: a
                .13
                .clone()
                .zip(a.14.clone())
                .map(|(id, name)| NameRef { id, name }),
            city: a.12.clone(),
            // State, country and whether the work is prominent come as one value (a row holds
            // at most 16 columns).
            region: place_part(&a.15, 0),
            country: place_part(&a.15, 1),
            prominent: place_part(&a.15, 2).as_deref() == Some("1"),
            subjects: match region {
                // A snip: its own tags, else its label (already folded into the element name).
                Some(r) => snip_subjects
                    .get(id)
                    .cloned()
                    .or_else(|| r.3.clone().map(|label| vec![label]))
                    .unwrap_or_default(),
                None => image_subjects.get(&asset_id).cloned().unwrap_or_default(),
            },
            element: match region {
                Some(r) => r.3.clone(),
                None => elements.get(&asset_id).cloned(),
            },
            element_color: region
                .and_then(|r| r.4.as_ref())
                .and_then(|t| colors.get(t).cloned()),
            rect: region.map(|r| r.1),
            region_version: region.map(|r| r.2),
            content_hash: a.1.clone(),
        });
    }
    Ok(out)
}

pub async fn load_viewer_item(
    conn: &mut SqliteConnection,
    asset_id: &str,
) -> StoreResult<ViewerItem> {
    #[derive(sqlx::FromRow)]
    struct Row {
        id: String,
        content_hash: String,
        width: i64,
        height: i64,
        orientation: i64,
        format: Option<String>,
        taken_at: Option<String>,
        camera: Option<String>,
        lens: Option<String>,
        gps_lat: Option<f64>,
        gps_lon: Option<f64>,
        title: Option<String>,
        note: Option<String>,
        favorite: i64,
        anonymous: i64,
        source_url: Option<String>,
        source_note: Option<String>,
        license_note: Option<String>,
        needs_review: i64,
        added_at: String,
        sort_file_name: String,
        drawing_scale: Option<String>,
        domain: String,
        crop: Option<String>,
        crop_by_hand: i64,
    }
    let r: Row = sqlx::query_as(
        "SELECT id, content_hash, width, height, orientation, format, taken_at, camera, lens, gps_lat, gps_lon, title, note, favorite, anonymous, source_url, source_note, license_note, needs_review, added_at, sort_file_name, drawing_scale, domain, crop, crop_by_hand FROM assets WHERE id = ?",
    )
    .bind(asset_id)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or_else(|| StoreError::not_found("image", asset_id))?;

    type L = (
        String,
        String,
        String,
        String,
        String,
        String,
        i64,
        String,
        i64,
    );
    let locs: Vec<L> = sqlx::query_as(
        "SELECT f.id, ro.id, ro.label, ro.status, ro.path, f.rel_path, f.size, f.status, f.is_primary
         FROM files f JOIN roots ro ON ro.id = f.root_id WHERE f.asset_id = ? ORDER BY f.is_primary DESC, f.rel_path_lower",
    )
    .bind(asset_id)
    .fetch_all(&mut *conn)
    .await?;
    let locations = locs
        .into_iter()
        .map(|l| FileLocation {
            path: join_path(&l.4, &l.5),
            file_id: l.0,
            root_id: l.1,
            root_label: l.2,
            root_status: l.3,
            rel_path: l.5,
            size: l.6 as f64,
            status: l.7,
            is_primary: l.8 != 0,
        })
        .collect();

    let project_ids: Vec<String> = sqlx::query_scalar(
        "SELECT project_id FROM asset_projects WHERE asset_id = ? ORDER BY is_primary DESC",
    )
    .bind(asset_id)
    .fetch_all(&mut *conn)
    .await?;
    let buildings = load_projects(conn, Some(&project_ids)).await?;

    let credits: Vec<(String, String, String)> = sqlx::query_as(
        "SELECT ac.person_id, pe.name, ac.role FROM asset_credits ac JOIN people pe ON pe.id = ac.person_id WHERE ac.asset_id = ? ORDER BY ac.role, pe.sort_name",
    )
    .bind(asset_id)
    .fetch_all(&mut *conn)
    .await?;

    let ids = vec![asset_id.to_string()];
    let direct_tags: Vec<TagRef> = tag_refs_for(
        conn,
        "SELECT x.asset_id, t.id, t.name, f.key, f.name, x.source FROM asset_tags x JOIN tags t ON t.id = x.tag_id JOIN facets f ON f.id = t.facet_id
         WHERE x.asset_id IN ({}) ORDER BY f.sort_order, t.name_fold",
        &ids,
    )
    .await?
    .into_iter()
    .map(|(_, t)| t)
    .collect();
    let mut inherited_tags = Vec::new();
    for b in &buildings {
        for t in &b.tags {
            if direct_tags.iter().any(|d| d.id == t.id) {
                continue;
            }
            let mut t = t.clone();
            t.source = Some(TagSourceRef {
                kind: "building".into(),
                id: b.id.clone(),
                name: b.name.clone(),
            });
            inherited_tags.push(t);
        }
    }

    type RR = (
        String,
        f64,
        f64,
        f64,
        f64,
        Option<String>,
        Option<String>,
        i64,
        i64,
        i64,
    );
    let rrows: Vec<RR> = sqlx::query_as(
        "SELECT id, x, y, w, h, label, note, z_index, version, needs_review FROM regions WHERE asset_id = ? ORDER BY z_index, created_at",
    )
    .bind(asset_id)
    .fetch_all(&mut *conn)
    .await?;
    let rids: Vec<String> = rrows.iter().map(|r| r.0.clone()).collect();
    let mut rtags: HashMap<String, Vec<TagRef>> = HashMap::new();
    for (owner, t) in tag_refs_for(
        conn,
        "SELECT rt.region_id, t.id, t.name, f.key, f.name, NULL FROM region_tags rt JOIN tags t ON t.id = rt.tag_id JOIN facets f ON f.id = t.facet_id
         WHERE rt.region_id IN ({}) ORDER BY f.key <> 'elements', f.sort_order, t.name_fold",
        &rids,
    )
    .await?
    {
        rtags.entry(owner).or_default().push(t);
    }
    let regions = rrows
        .into_iter()
        .map(|r| {
            let tags = rtags.remove(&r.0).unwrap_or_default();
            let color = tags
                .iter()
                .find(|t| t.facet_key == "elements")
                .and_then(|t| t.color.clone());
            RegionView {
                id: r.0,
                rect: NormRect {
                    x: r.1,
                    y: r.2,
                    w: r.3,
                    h: r.4,
                },
                label: r.5,
                note: r.6,
                z_index: r.7,
                version: r.8,
                needs_review: r.9 != 0,
                tags,
                color,
            }
        })
        .collect();

    let collections: Vec<(String, String)> = sqlx::query_as(
        "SELECT DISTINCT c.id, c.name FROM collections c JOIN collection_items ci ON ci.collection_id = c.id
         LEFT JOIN regions r ON r.id = ci.region_id WHERE ci.asset_id = ?1 OR r.asset_id = ?1 ORDER BY c.name_fold",
    )
    .bind(asset_id)
    .fetch_all(&mut *conn)
    .await?;

    let subjects = asset_subjects(conn, &ids)
        .await?
        .remove(asset_id)
        .unwrap_or_default();
    let crop = crop_rect(r.crop.as_deref());
    Ok(ViewerItem {
        subjects,
        domain: domain(&r.domain),
        crop,
        crop_version: crop.map(NormRect::version),
        crop_by_hand: r.crop_by_hand != 0,
        identification: crate::identify::load(conn, asset_id).await?,
        id: r.id,
        content_hash: r.content_hash,
        width: r.width.max(0) as u32,
        height: r.height.max(0) as u32,
        orientation: r.orientation.clamp(1, 8) as u8,
        format: r.format,
        taken_at: r.taken_at,
        camera: r.camera,
        lens: r.lens,
        gps_lat: r.gps_lat,
        gps_lon: r.gps_lon,
        title: r.title,
        note: r.note,
        favorite: r.favorite != 0,
        anonymous: r.anonymous != 0,
        source_url: r.source_url,
        source_note: r.source_note,
        license_note: r.license_note,
        needs_review: r.needs_review != 0,
        added_at: r.added_at,
        file_name: r.sort_file_name,
        drawing_scale: r
            .drawing_scale
            .as_deref()
            .and_then(|j| serde_json::from_str(j).ok()),
        locations,
        buildings,
        credits: credits
            .into_iter()
            .map(|(person_id, name, role)| AssetCredit {
                person_id,
                name,
                role,
            })
            .collect(),
        direct_tags,
        inherited_tags,
        regions,
        collections: collections
            .into_iter()
            .map(|(id, name)| NameRef { id, name })
            .collect(),
    })
}

/// Join a root path and a relative path with a single backslash.
pub fn join_path(root: &str, rel: &str) -> String {
    let root = root.trim_end_matches(['\\', '/']);
    if rel.is_empty() {
        root.to_string()
    } else {
        format!("{root}\\{rel}")
    }
}

pub fn file_and_folder(rel: &str) -> (String, String) {
    split_path(rel)
}

// ---------------------------------------------------------------------------------------------
// The edit panel: what one image, or a selection, carries
// ---------------------------------------------------------------------------------------------

/// What a set of images carries, with how many of them carry each thing. One image gives
/// counts of 1; a selection shows what is on all of it and what is on only part.
#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EditState {
    /// How many of the given images are in the library.
    pub total: u32,
    /// How many of them are of no named work (D-154).
    pub anonymous: u32,
    /// How many of them are art (D-169).
    pub art: u32,
    pub works: Vec<EditWork>,
    /// Tags the images carry themselves (not the ones they get from their work).
    pub tags: Vec<EditTag>,
    pub credits: Vec<EditCredit>,
    pub collections: Vec<EditCollection>,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EditWork {
    pub work: ProjectInfo,
    pub count: u32,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EditTag {
    pub tag: TagRef,
    pub count: u32,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EditCredit {
    pub person_id: String,
    pub name: String,
    pub role: String,
    pub count: u32,
}

#[derive(Debug, Clone, Serialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EditCollection {
    pub id: String,
    pub name: String,
    pub count: u32,
    /// The collection's entries for these images (what "remove" takes out).
    pub item_ids: Vec<String>,
}

impl Store {
    pub async fn edit_state(&self, asset_ids: &[String]) -> StoreResult<EditState> {
        let mut seen = HashSet::new();
        let ids: Vec<String> = asset_ids
            .iter()
            .filter(|id| seen.insert(id.as_str()))
            .cloned()
            .collect();
        let mut conn = self.pool.acquire().await?;
        let mut total = 0u32;
        let mut anonymous = 0u32;
        let mut art = 0u32;
        let mut work_counts: HashMap<String, u32> = HashMap::new();
        let mut tags: Vec<EditTag> = Vec::new();
        let mut tag_at: HashMap<String, usize> = HashMap::new();
        let mut credits: Vec<EditCredit> = Vec::new();
        let mut collections: Vec<EditCollection> = Vec::new();

        for chunk in ids.chunks(500) {
            let ph = placeholders(chunk.len());

            let sql = format!("SELECT COUNT(*) FROM assets WHERE id IN ({ph})");
            let mut q = sqlx::query_scalar::<_, i64>(::sqlx::AssertSqlSafe(sql));
            for id in chunk {
                q = q.bind(id);
            }
            total += q.fetch_one(&mut *conn).await? as u32;

            let sql = format!("SELECT COUNT(*) FROM assets WHERE anonymous = 1 AND id IN ({ph})");
            let mut q = sqlx::query_scalar::<_, i64>(::sqlx::AssertSqlSafe(sql));
            for id in chunk {
                q = q.bind(id);
            }
            anonymous += q.fetch_one(&mut *conn).await? as u32;

            let sql = format!("SELECT COUNT(*) FROM assets WHERE domain = 'art' AND id IN ({ph})");
            let mut q = sqlx::query_scalar::<_, i64>(::sqlx::AssertSqlSafe(sql));
            for id in chunk {
                q = q.bind(id);
            }
            art += q.fetch_one(&mut *conn).await? as u32;

            let sql = format!(
                "SELECT project_id, COUNT(DISTINCT asset_id) FROM asset_projects WHERE asset_id IN ({ph}) GROUP BY project_id"
            );
            let mut q = sqlx::query_as::<_, (String, i64)>(::sqlx::AssertSqlSafe(sql));
            for id in chunk {
                q = q.bind(id);
            }
            for (project, n) in q.fetch_all(&mut *conn).await? {
                *work_counts.entry(project).or_default() += n as u32;
            }

            for (_, tag) in tag_refs_for(
                &mut conn,
                "SELECT x.asset_id, t.id, t.name, f.key, f.name, x.source FROM asset_tags x JOIN tags t ON t.id = x.tag_id JOIN facets f ON f.id = t.facet_id
                 WHERE x.asset_id IN ({}) ORDER BY f.sort_order, t.name_fold",
                chunk,
            )
            .await?
            {
                match tag_at.get(&tag.id) {
                    Some(&i) => tags[i].count += 1,
                    None => {
                        tag_at.insert(tag.id.clone(), tags.len());
                        tags.push(EditTag { tag, count: 1 });
                    }
                }
            }

            let sql = format!(
                "SELECT ac.person_id, pe.name, ac.role, COUNT(DISTINCT ac.asset_id) FROM asset_credits ac JOIN people pe ON pe.id = ac.person_id
                 WHERE ac.asset_id IN ({ph}) GROUP BY ac.person_id, ac.role ORDER BY ac.role, pe.sort_name"
            );
            let mut q =
                sqlx::query_as::<_, (String, String, String, i64)>(::sqlx::AssertSqlSafe(sql));
            for id in chunk {
                q = q.bind(id);
            }
            for (person_id, name, role, n) in q.fetch_all(&mut *conn).await? {
                match credits
                    .iter_mut()
                    .find(|c| c.person_id == person_id && c.role == role)
                {
                    Some(c) => c.count += n as u32,
                    None => credits.push(EditCredit {
                        person_id,
                        name,
                        role,
                        count: n as u32,
                    }),
                }
            }

            let sql = format!(
                "SELECT c.id, c.name, ci.id FROM collection_items ci JOIN collections c ON c.id = ci.collection_id
                 WHERE ci.asset_id IN ({ph}) ORDER BY c.name_fold"
            );
            let mut q = sqlx::query_as::<_, (String, String, String)>(::sqlx::AssertSqlSafe(sql));
            for id in chunk {
                q = q.bind(id);
            }
            for (id, name, item) in q.fetch_all(&mut *conn).await? {
                match collections.iter_mut().find(|c| c.id == id) {
                    Some(c) => {
                        c.count += 1;
                        c.item_ids.push(item);
                    }
                    None => collections.push(EditCollection {
                        id,
                        name,
                        count: 1,
                        item_ids: vec![item],
                    }),
                }
            }
        }

        let work_ids: Vec<String> = work_counts.keys().cloned().collect();
        let mut works: Vec<EditWork> = load_projects(&mut conn, Some(&work_ids))
            .await?
            .into_iter()
            .map(|work| EditWork {
                count: work_counts.get(&work.id).copied().unwrap_or(0),
                work,
            })
            .collect();
        // What most of the selection has comes first.
        works.sort_by_key(|w| std::cmp::Reverse(w.count));
        Ok(EditState {
            total,
            anonymous,
            art,
            works,
            tags,
            credits,
            collections,
        })
    }
}
