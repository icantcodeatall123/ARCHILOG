//! Command execution. Each command runs in one transaction with row capture on; the captured
//! rows are its inverse (undo) and its replay (redo). FTS rows and the tag closure are derived
//! and refreshed in the same transaction.

use archilog_core::command::{
    ChangeSet, Command, CreditInput, DeleteTagMode, EntityKind, ItemRef, PersonInput, ProjectInput,
    Target,
};
use archilog_core::geometry::NormRect;
use archilog_core::identify::{FoundWork, Identification, is_whole_photo, useful_piece};
use archilog_core::ids::{new_id, now_iso};
use archilog_core::model::{
    AppliesTo, CollectionKind, CreditRole, Domain, PersonKind, Profession, work_kind, work_kind_in,
};
use archilog_core::text::{fold, person_sort_name, slug};
use sqlx::SqliteConnection;

use crate::capture::{self, Direction, RowChanges};
use crate::util::{aliases_fold, json_list, placeholders};
use crate::{Store, StoreError, StoreResult, closure, fts};

/// The result of a command.
#[derive(Debug, Clone)]
pub struct Outcome {
    /// Entities to invalidate in the UI.
    pub changes: ChangeSet,
    /// Row changes: the inverse for undo and the replay for redo.
    pub rows: RowChanges,
    /// Ids of entities the command created, in creation order.
    pub created: Vec<String>,
}

impl Store {
    pub async fn execute(&self, cmd: &Command) -> StoreResult<Outcome> {
        let mut tx = self.write().await?;
        capture::begin_capture(&mut tx).await?;
        let mut created = Vec::new();
        if let Err(e) = run(&mut tx, cmd, &mut created).await {
            // Dropping the transaction rolls it back, capture state included.
            drop(tx);
            return Err(e);
        }
        let rows = capture::end_capture(&mut tx).await?;
        refresh_derived(&mut tx, &rows).await?;
        tx.commit().await?;
        Ok(Outcome {
            changes: entity_changes(&rows),
            rows,
            created,
        })
    }

    /// Undo a command by applying its row changes backward.
    pub async fn undo(&self, rows: &RowChanges) -> StoreResult<ChangeSet> {
        self.replay(rows, Direction::Backward).await
    }

    /// Redo a command by applying its row changes forward.
    pub async fn redo(&self, rows: &RowChanges) -> StoreResult<ChangeSet> {
        self.replay(rows, Direction::Forward).await
    }

    async fn replay(&self, rows: &RowChanges, dir: Direction) -> StoreResult<ChangeSet> {
        let mut tx = self.write().await?;
        capture::apply(&mut tx, rows, dir).await?;
        refresh_derived(&mut tx, rows).await?;
        tx.commit().await?;
        Ok(entity_changes(rows))
    }
}

async fn refresh_derived(conn: &mut SqliteConnection, rows: &RowChanges) -> StoreResult<()> {
    if rows.touches("tags") {
        closure::rebuild(conn).await?;
    }
    let affected = fts::affected_assets(conn, rows).await?;
    fts::reindex(conn, &affected).await?;
    Ok(())
}

/// Map row changes to the entity kinds and ids the UI caches.
pub fn entity_changes(rows: &RowChanges) -> ChangeSet {
    let mut cs = ChangeSet::default();
    let map: &[(&str, &str, EntityKind)] = &[
        ("assets", "id", EntityKind::Asset),
        ("files", "id", EntityKind::File),
        ("files", "asset_id", EntityKind::Asset),
        ("people", "id", EntityKind::Person),
        ("firm_members", "firm_id", EntityKind::Person),
        ("firm_members", "person_id", EntityKind::Person),
        ("projects", "id", EntityKind::Project),
        ("project_credits", "project_id", EntityKind::Project),
        ("project_credits", "person_id", EntityKind::Person),
        ("project_tags", "project_id", EntityKind::Project),
        ("project_tags", "tag_id", EntityKind::Tag),
        ("asset_projects", "asset_id", EntityKind::Asset),
        ("asset_projects", "project_id", EntityKind::Project),
        ("asset_credits", "asset_id", EntityKind::Asset),
        ("asset_credits", "person_id", EntityKind::Person),
        ("facets", "id", EntityKind::Facet),
        ("tags", "id", EntityKind::Tag),
        ("asset_tags", "asset_id", EntityKind::Asset),
        ("asset_tags", "tag_id", EntityKind::Tag),
        ("regions", "id", EntityKind::Region),
        ("regions", "asset_id", EntityKind::Asset),
        ("region_tags", "region_id", EntityKind::Region),
        ("region_tags", "tag_id", EntityKind::Tag),
        ("collections", "id", EntityKind::Collection),
        ("collection_items", "collection_id", EntityKind::Collection),
        ("folder_rules", "id", EntityKind::FolderRule),
        ("exclusions", "root_id", EntityKind::Root),
        ("keyword_mappings", "id", EntityKind::Setting),
    ];
    for (table, col, kind) in map {
        for id in rows.values(table, col) {
            cs.add(*kind, id);
        }
    }
    cs
}

// ---------------------------------------------------------------------------------------------

fn invalid(msg: impl Into<String>) -> StoreError {
    StoreError::Invalid(msg.into())
}

fn clean_name(name: &str) -> StoreResult<String> {
    let n = name.trim();
    if n.is_empty() {
        return Err(invalid("Name can't be empty"));
    }
    Ok(n.to_string())
}

async fn exists(conn: &mut SqliteConnection, table: &str, id: &str) -> StoreResult<bool> {
    let n: i64 = sqlx::query_scalar(sqlf!("SELECT COUNT(*) FROM {table} WHERE id = ?"))
        .bind(id)
        .fetch_one(&mut *conn)
        .await?;
    Ok(n > 0)
}

async fn require(
    conn: &mut SqliteConnection,
    table: &str,
    entity: &'static str,
    id: &str,
) -> StoreResult<()> {
    if exists(conn, table, id).await? {
        Ok(())
    } else {
        Err(StoreError::not_found(entity, id))
    }
}

struct TagInfo {
    facet_id: String,
    parent_id: Option<String>,
    seed_key: Option<String>,
    applies_to: AppliesTo,
}

async fn tag_info(conn: &mut SqliteConnection, tag_id: &str) -> StoreResult<TagInfo> {
    let row: Option<(String, Option<String>, Option<String>, String)> = sqlx::query_as(
        "SELECT t.facet_id, t.parent_id, t.seed_key, f.applies_to FROM tags t JOIN facets f ON f.id = t.facet_id WHERE t.id = ?",
    )
    .bind(tag_id)
    .fetch_optional(&mut *conn)
    .await?;
    let (facet_id, parent_id, seed_key, applies) =
        row.ok_or_else(|| StoreError::not_found("tag", tag_id))?;
    Ok(TagInfo {
        facet_id,
        parent_id,
        seed_key,
        applies_to: AppliesTo::parse(&applies).unwrap_or(AppliesTo::Any),
    })
}

fn applies(target: &Target, to: AppliesTo) -> bool {
    match (target, to) {
        (_, AppliesTo::Any) => true,
        (Target::Asset(_), AppliesTo::Asset) => true,
        (Target::Region(_), AppliesTo::Region) => true,
        (Target::Project(_), AppliesTo::Project) => true,
        // Image-level facets (media) can't go on boxes; box-only facets can go on images.
        (Target::Asset(_), AppliesTo::Region) => true,
        _ => false,
    }
}

async fn tombstone_seed(conn: &mut SqliteConnection, seed_key: &Option<String>) -> StoreResult<()> {
    if let Some(k) = seed_key {
        sqlx::query("INSERT OR REPLACE INTO seed_tombstones (seed_key, deleted_at) VALUES (?, ?)")
            .bind(k)
            .bind(now_iso())
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// Re-point every use of tag `from` to tag `into`, then delete `from`.
async fn retarget_tag(conn: &mut SqliteConnection, from: &str, into: &str) -> StoreResult<()> {
    let now = now_iso();
    for (table, owner) in [
        ("asset_tags", "asset_id"),
        ("project_tags", "project_id"),
        ("region_tags", "region_id"),
    ] {
        let extra = if table == "asset_tags" {
            ", source"
        } else {
            ""
        };
        sqlx::query(sqlf!(
            "INSERT OR IGNORE INTO {table} ({owner}, tag_id, created_at{extra}) SELECT {owner}, ?, ?{extra} FROM {table} WHERE tag_id = ?"
        ))
        .bind(into)
        .bind(&now)
        .bind(from)
        .execute(&mut *conn)
        .await?;
    }
    sqlx::query("UPDATE keyword_mappings SET tag_id = ? WHERE tag_id = ?")
        .bind(into)
        .bind(from)
        .execute(&mut *conn)
        .await?;
    // Children of `from` move under `into` (unless that would be `into` itself).
    sqlx::query("UPDATE tags SET parent_id = ?, updated_at = ? WHERE parent_id = ? AND id <> ?")
        .bind(into)
        .bind(&now)
        .bind(from)
        .bind(into)
        .execute(&mut *conn)
        .await?;
    let info = tag_info(conn, from).await?;
    tombstone_seed(conn, &info.seed_key).await?;
    sqlx::query("DELETE FROM tags WHERE id = ?")
        .bind(from)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

async fn insert_person(conn: &mut SqliteConnection, input: &PersonInput) -> StoreResult<String> {
    let id = new_id();
    let now = now_iso();
    let name = clean_name(&input.name)?;
    let kind = input.kind.unwrap_or(PersonKind::Person);
    let sort_name = input.sort_name.clone().unwrap_or_else(|| match kind {
        PersonKind::Person => person_sort_name(&name),
        PersonKind::Firm => name.clone(),
    });
    let aliases = input.aliases.clone().unwrap_or_default();
    let professions: Vec<String> = input
        .professions
        .clone()
        .unwrap_or_else(|| vec![Profession::Architect])
        .iter()
        .map(|p| p.as_str().to_string())
        .collect();
    sqlx::query("INSERT INTO people (id, name, name_fold, sort_name, kind, birth_year, death_year, country, website, note, aliases, aliases_fold, professions, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(&name)
        .bind(fold(&name))
        .bind(&sort_name)
        .bind(kind.as_str())
        .bind(input.birth_year)
        .bind(input.death_year)
        .bind(&input.country)
        .bind(&input.website)
        .bind(&input.note)
        .bind(json_list(&aliases))
        .bind(aliases_fold(&aliases))
        .bind(json_list(&professions))
        .bind(&now)
        .bind(&now)
        .execute(&mut *conn)
        .await?;
    Ok(id)
}

async fn insert_project(conn: &mut SqliteConnection, input: &ProjectInput) -> StoreResult<String> {
    let id = new_id();
    let now = now_iso();
    let (name, official) = work_names(input)?;
    let aliases = input.aliases.clone().unwrap_or_default();
    let domain = input.domain.unwrap_or(Domain::Architecture);
    let (medium, dimensions, held_at) = (
        label_text(&input.medium),
        label_text(&input.dimensions),
        label_text(&input.held_at),
    );
    sqlx::query("INSERT INTO projects (id, name, name_fold, domain, kind, aliases, aliases_fold, year_start, year_end, status, city, city_fold, region, country, country_fold, address, lat, lon, website, note, official_name, medium, dimensions, held_at, held_at_fold, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(&name)
        .bind(fold(&name))
        .bind(domain.as_str())
        .bind(work_kind_in(domain, input.kind.as_deref()))
        .bind(json_list(&aliases))
        .bind(names_fold(&aliases, official.as_deref()))
        .bind(input.year_start)
        .bind(input.year_end)
        .bind(input.status.map(|s| s.as_str()))
        .bind(&input.city)
        .bind(input.city.as_deref().map(fold))
        .bind(&input.region)
        .bind(&input.country)
        .bind(input.country.as_deref().map(fold))
        .bind(&input.address)
        .bind(input.lat)
        .bind(input.lon)
        .bind(&input.website)
        .bind(&input.note)
        .bind(&official)
        .bind(&medium)
        .bind(&dimensions)
        .bind(&held_at)
        .bind(held_at.as_deref().map(fold))
        .bind(&now)
        .bind(&now)
        .execute(&mut *conn)
        .await?;
    Ok(id)
}

/// A line of a museum label: trimmed, and None when there is nothing in it.
fn label_text(v: &Option<String>) -> Option<String> {
    v.as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

/// A work's shown name and its official name (D-153): with a nickname, the nickname is shown and
/// the name given is kept as the official one; without, the name given is shown.
fn work_names(input: &ProjectInput) -> StoreResult<(String, Option<String>)> {
    let official = clean_name(&input.name)?;
    match input
        .nickname
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty())
    {
        Some(nick) if nick != official => Ok((clean_name(nick)?, Some(official))),
        _ => Ok((official, None)),
    }
}

/// What search matches besides the shown name: the aliases and the official name.
fn names_fold(aliases: &[String], official: Option<&str>) -> String {
    let mut all = aliases.to_vec();
    all.extend(official.map(str::to_string));
    aliases_fold(&all)
}

async fn set_credits(
    conn: &mut SqliteConnection,
    project_id: &str,
    credits: &[CreditInput],
) -> StoreResult<()> {
    sqlx::query("DELETE FROM project_credits WHERE project_id = ?")
        .bind(project_id)
        .execute(&mut *conn)
        .await?;
    let now = now_iso();
    for (i, c) in credits.iter().enumerate() {
        require(conn, "people", "person", &c.person_id).await?;
        sqlx::query("INSERT OR IGNORE INTO project_credits (id, project_id, person_id, role, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .bind(new_id())
            .bind(project_id)
            .bind(&c.person_id)
            .bind(c.role.as_str())
            .bind(i as i64)
            .bind(&now)
            .bind(&now)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

async fn asset_dims(conn: &mut SqliteConnection, asset_id: &str) -> StoreResult<(u32, u32)> {
    let row: Option<(i64, i64)> = sqlx::query_as("SELECT width, height FROM assets WHERE id = ?")
        .bind(asset_id)
        .fetch_optional(&mut *conn)
        .await?;
    let (w, h) = row.ok_or_else(|| StoreError::not_found("asset", asset_id))?;
    Ok((w.max(1) as u32, h.max(1) as u32))
}

async fn insert_region(
    conn: &mut SqliteConnection,
    asset_id: &str,
    rect: NormRect,
    label: Option<&str>,
    note: Option<&str>,
    tag_ids: &[String],
) -> StoreResult<String> {
    let (w, h) = asset_dims(conn, asset_id).await?;
    let r = rect.clamped(w, h);
    let z: i64 =
        sqlx::query_scalar("SELECT coalesce(max(z_index), 0) + 1 FROM regions WHERE asset_id = ?")
            .bind(asset_id)
            .fetch_one(&mut *conn)
            .await?;
    let id = new_id();
    let now = now_iso();
    sqlx::query("INSERT INTO regions (id, asset_id, shape, x, y, w, h, label, note, z_index, version, created_at, updated_at) VALUES (?, ?, 'rect', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)")
        .bind(&id)
        .bind(asset_id)
        .bind(r.x)
        .bind(r.y)
        .bind(r.w)
        .bind(r.h)
        .bind(label)
        .bind(note)
        .bind(z)
        .bind(&now)
        .bind(&now)
        .execute(&mut *conn)
        .await?;
    for t in tag_ids {
        add_tag(conn, &Target::Region(id.clone()), t).await?;
    }
    Ok(id)
}

async fn add_tag(conn: &mut SqliteConnection, target: &Target, tag_id: &str) -> StoreResult<()> {
    let info = tag_info(conn, tag_id).await?;
    if !applies(target, info.applies_to) {
        return Err(invalid("This tag's facet does not apply here"));
    }
    let now = now_iso();
    let (sql, id) = match target {
        Target::Asset(id) => (
            "INSERT OR IGNORE INTO asset_tags (asset_id, tag_id, source, created_at) VALUES (?, ?, 'manual', ?)",
            id,
        ),
        Target::Region(id) => (
            "INSERT OR IGNORE INTO region_tags (region_id, tag_id, created_at) VALUES (?, ?, ?)",
            id,
        ),
        Target::Project(id) => (
            "INSERT OR IGNORE INTO project_tags (project_id, tag_id, created_at) VALUES (?, ?, ?)",
            id,
        ),
    };
    sqlx::query(sql)
        .bind(id)
        .bind(tag_id)
        .bind(&now)
        .execute(&mut *conn)
        .await?;
    Ok(())
}

/// Put an image in a work, or in none.
pub(crate) async fn set_work(
    conn: &mut SqliteConnection,
    asset_id: &str,
    project_id: Option<&str>,
) -> StoreResult<()> {
    let now = now_iso();
    sqlx::query("DELETE FROM asset_projects WHERE asset_id = ? AND project_id IS NOT ?")
        .bind(asset_id)
        .bind(project_id)
        .execute(&mut *conn)
        .await?;
    let Some(p) = project_id else { return Ok(()) };
    sqlx::query("INSERT OR IGNORE INTO asset_projects (asset_id, project_id, is_primary, created_at) VALUES (?, ?, 1, ?)")
        .bind(asset_id)
        .bind(p)
        .bind(&now)
        .execute(&mut *conn)
        .await?;
    // A named work replaces "no named work" (D-154).
    sqlx::query("UPDATE assets SET anonymous = 0, updated_at = ? WHERE id = ? AND anonymous <> 0")
        .bind(&now)
        .bind(asset_id)
        .execute(&mut *conn)
        .await?;
    // The image is where its work is (D-168).
    sqlx::query(
        "UPDATE assets SET domain = p.domain, updated_at = ?1 FROM projects p
         WHERE assets.id = ?2 AND p.id = ?3 AND assets.domain <> p.domain",
    )
    .bind(&now)
    .bind(asset_id)
    .bind(p)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Move a work to a domain, and every image in it.
async fn set_work_domain(
    conn: &mut SqliteConnection,
    project_id: &str,
    domain: Domain,
) -> StoreResult<()> {
    let now = now_iso();
    // A kind nobody chose follows the work: a building is an artwork once it is art.
    let (from, to) = match domain {
        Domain::Art => (work_kind(None), work_kind_in(domain, None)),
        Domain::Architecture => (work_kind_in(Domain::Art, None), work_kind(None)),
    };
    sqlx::query(
        "UPDATE projects SET domain = ?1, kind = CASE kind WHEN ?2 THEN ?3 ELSE kind END, updated_at = ?4
         WHERE id = ?5 AND domain <> ?1",
    )
    .bind(domain.as_str())
    .bind(from)
    .bind(to)
    .bind(&now)
    .bind(project_id)
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "UPDATE assets SET domain = ?1, updated_at = ?2
         WHERE domain <> ?1 AND id IN (SELECT asset_id FROM asset_projects WHERE project_id = ?3)",
    )
    .bind(domain.as_str())
    .bind(&now)
    .bind(project_id)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Frame an image to its piece. A frame that is not by hand gives way to one that is.
async fn set_crop(
    conn: &mut SqliteConnection,
    asset_id: &str,
    rect: Option<NormRect>,
    by_hand: bool,
) -> StoreResult<()> {
    let (w, h) = asset_dims(conn, asset_id).await?;
    let json = rect
        .map(|r| serde_json::to_string(&r.clamped(w, h)))
        .transpose()?;
    sqlx::query(
        "UPDATE assets SET crop = ?1, crop_by_hand = ?2, updated_at = ?3
         WHERE id = ?4 AND (?2 = 1 OR crop_by_hand = 0)",
    )
    .bind(json)
    .bind(i64::from(by_hand))
    .bind(now_iso())
    .bind(asset_id)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// A name as it is compared: no case, no accents, no article in front ("The Kiss" is "Kiss").
fn name_key(name: &str) -> String {
    let f = fold(name);
    for article in [
        "the ", "a ", "an ", "la ", "le ", "les ", "el ", "il ", "der ", "die ", "das ",
    ] {
        if let Some(rest) = f.strip_prefix(article).filter(|r| !r.is_empty()) {
            return rest.to_owned();
        }
    }
    f
}

/// The work in the library that a found work is: the same title, and a maker in common when both
/// have makers (there is more than one "The Kiss").
async fn known_work(conn: &mut SqliteConnection, work: &FoundWork) -> StoreResult<Option<String>> {
    let title = name_key(&work.title);
    let rows: Vec<(String, String, String, String)> = sqlx::query_as(
        "SELECT id, name_fold, aliases_fold, domain FROM projects ORDER BY created_at",
    )
    .fetch_all(&mut *conn)
    .await?;
    let makers: Vec<String> = work.creators.iter().map(|c| fold(&c.name)).collect();
    let mut without_makers = None;
    for (id, name, aliases, domain) in rows {
        if name_key(&name) != title && !aliases.split(" | ").any(|a| name_key(a) == title) {
            continue;
        }
        let credited: Vec<(String, String)> = sqlx::query_as(
            "SELECT pe.name_fold, pe.aliases_fold FROM project_credits pc JOIN people pe ON pe.id = pc.person_id WHERE pc.project_id = ?",
        )
        .bind(&id)
        .fetch_all(&mut *conn)
        .await?;
        if credited.iter().any(|(n, al)| {
            makers.contains(n) || al.split(" | ").any(|a| makers.iter().any(|m| m == a))
        }) {
            return Ok(Some(id));
        }
        if (credited.is_empty() || makers.is_empty())
            && domain == work.domain.as_str()
            && without_makers.is_none()
        {
            without_makers = Some(id);
        }
    }
    Ok(without_makers)
}

async fn person_named(
    conn: &mut SqliteConnection,
    name: &str,
    role: CreditRole,
    created: &mut Vec<String>,
) -> StoreResult<String> {
    let f = fold(name);
    let known: Option<String> = sqlx::query_scalar(
        "SELECT id FROM people WHERE name_fold = ?1 OR (' | ' || aliases_fold || ' | ') LIKE '% | ' || ?2 || ' | %' ESCAPE '\\'
         ORDER BY name_fold = ?1 DESC, created_at LIMIT 1",
    )
    .bind(&f)
    .bind(crate::util::like_escape(&f))
    .fetch_optional(&mut *conn)
    .await?;
    if let Some(id) = known {
        return Ok(id);
    }
    // Artists are listed by the works they made; "architect" is the only profession a maker has.
    let professions = match role {
        CreditRole::Artist | CreditRole::Designer => vec![],
        _ => vec![Profession::Architect],
    };
    let id = insert_person(
        conn,
        &PersonInput {
            name: name.to_owned(),
            professions: Some(professions),
            ..Default::default()
        },
    )
    .await?;
    created.push(id.clone());
    Ok(id)
}

/// Facets that describe the work, so every photo of it has them, and not one photo.
const WORK_FACETS: &[&str] = &["types", "styles", "medium", "subjects", "movements"];

async fn apply_identification(
    conn: &mut SqliteConnection,
    asset_id: &str,
    found: &Identification,
    created: &mut Vec<String>,
) -> StoreResult<()> {
    if let Some(work) = found.work.clone().and_then(FoundWork::cleaned) {
        let project = match known_work(conn, &work).await? {
            Some(id) => id,
            None => {
                let mut credits = Vec::new();
                for c in &work.creators {
                    credits.push(CreditInput {
                        person_id: person_named(conn, &c.name, c.role, created).await?,
                        role: c.role,
                    });
                }
                let id = insert_project(
                    conn,
                    &ProjectInput {
                        name: work.title.clone(),
                        domain: Some(work.domain),
                        kind: work.kind.clone(),
                        year_start: work.year_start,
                        year_end: work.year_end,
                        city: work.city.clone(),
                        region: work.region.clone(),
                        country: work.country.clone(),
                        medium: work.medium.clone(),
                        dimensions: work.dimensions.clone(),
                        held_at: work.held_at.clone(),
                        ..Default::default()
                    },
                )
                .await?;
                set_credits(conn, &id, &credits).await?;
                created.push(id.clone());
                id
            }
        };
        set_work(conn, asset_id, Some(&project)).await?;
        for name in &work.tags {
            let tags: Vec<(String, String)> = sqlx::query_as(
                "SELECT t.id, f.key FROM tags t JOIN facets f ON f.id = t.facet_id
                 WHERE t.name_fold = ? AND t.hidden = 0 ORDER BY f.sort_order, t.sort_order LIMIT 1",
            )
            .bind(fold(name))
            .fetch_all(&mut *conn)
            .await?;
            for (tag, facet) in tags {
                let target = if WORK_FACETS.contains(&facet.as_str()) {
                    Target::Project(project.clone())
                } else {
                    Target::Asset(asset_id.to_owned())
                };
                if applies(&target, tag_info(conn, &tag).await?.applies_to) {
                    add_tag(conn, &target, &tag).await?;
                }
            }
        }
    }
    if let Some(piece) = found.piece {
        let frame = useful_piece(piece);
        if frame.is_some() || is_whole_photo(piece) {
            set_crop(conn, asset_id, frame, false).await?;
        }
    }
    Ok(())
}

async fn reject_identification(conn: &mut SqliteConnection, asset_id: &str) -> StoreResult<()> {
    let asked: Option<String> =
        sqlx::query_scalar("SELECT requested_at FROM identifications WHERE asset_id = ?")
            .bind(asset_id)
            .fetch_optional(&mut *conn)
            .await?;
    let works: Vec<String> =
        sqlx::query_scalar("SELECT project_id FROM asset_projects WHERE asset_id = ?")
            .bind(asset_id)
            .fetch_all(&mut *conn)
            .await?;
    set_work(conn, asset_id, None).await?;
    // Only what came after the question can have come from the answer. A work or a person that
    // was there before is the user's, even with nothing left in it.
    let Some(asked) = asked else { return Ok(()) };
    for work in works {
        let makers: Vec<String> =
            sqlx::query_scalar("SELECT person_id FROM project_credits WHERE project_id = ?")
                .bind(&work)
                .fetch_all(&mut *conn)
                .await?;
        let gone = sqlx::query(
            "DELETE FROM projects WHERE id = ?1 AND created_at >= ?2
             AND NOT EXISTS (SELECT 1 FROM asset_projects WHERE project_id = ?1)",
        )
        .bind(&work)
        .bind(&asked)
        .execute(&mut *conn)
        .await?
        .rows_affected();
        if gone == 0 {
            continue;
        }
        for person in makers {
            sqlx::query(
                "DELETE FROM people WHERE id = ?1 AND created_at >= ?2
                 AND NOT EXISTS (SELECT 1 FROM project_credits WHERE person_id = ?1)
                 AND NOT EXISTS (SELECT 1 FROM asset_credits WHERE person_id = ?1)
                 AND NOT EXISTS (SELECT 1 FROM firm_members WHERE person_id = ?1 OR firm_id = ?1)",
            )
            .bind(&person)
            .bind(&asked)
            .execute(&mut *conn)
            .await?;
        }
    }
    Ok(())
}

async fn next_position(conn: &mut SqliteConnection, collection_id: &str) -> StoreResult<f64> {
    Ok(sqlx::query_scalar(
        "SELECT coalesce(max(position), 0.0) + 1.0 FROM collection_items WHERE collection_id = ?",
    )
    .bind(collection_id)
    .fetch_one(&mut *conn)
    .await?)
}

async fn run(
    conn: &mut SqliteConnection,
    cmd: &Command,
    created: &mut Vec<String>,
) -> StoreResult<()> {
    let now = now_iso();
    match cmd {
        Command::AddTags { targets, tag_ids } => {
            for t in targets {
                for tag in tag_ids {
                    add_tag(conn, t, tag).await?;
                }
            }
        }
        Command::RemoveTags { targets, tag_ids } => {
            for t in targets {
                let (table, col, id) = match t {
                    Target::Asset(id) => ("asset_tags", "asset_id", id),
                    Target::Region(id) => ("region_tags", "region_id", id),
                    Target::Project(id) => ("project_tags", "project_id", id),
                };
                for tag in tag_ids {
                    sqlx::query(sqlf!("DELETE FROM {table} WHERE {col} = ? AND tag_id = ?"))
                        .bind(id)
                        .bind(tag)
                        .execute(&mut *conn)
                        .await?;
                }
            }
        }

        Command::CreateTag {
            facet_id,
            parent_id,
            name,
        } => {
            let name = clean_name(name)?;
            require(conn, "facets", "facet", facet_id).await?;
            if let Some(p) = parent_id {
                let pi = tag_info(conn, p).await?;
                if &pi.facet_id != facet_id {
                    return Err(invalid("The parent tag is in another facet"));
                }
            }
            let dup: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM tags WHERE facet_id = ? AND coalesce(parent_id, '') = coalesce(?, '') AND name_fold = ?")
                .bind(facet_id)
                .bind(parent_id)
                .bind(fold(&name))
                .fetch_one(&mut *conn)
                .await?;
            if dup > 0 {
                return Err(invalid(format!(
                    "A tag named \"{name}\" already exists here"
                )));
            }
            let order: i64 = sqlx::query_scalar("SELECT coalesce(max(sort_order), 0) + 1 FROM tags WHERE facet_id = ? AND coalesce(parent_id, '') = coalesce(?, '')")
                .bind(facet_id)
                .bind(parent_id)
                .fetch_one(&mut *conn)
                .await?;
            let id = new_id();
            sqlx::query("INSERT INTO tags (id, facet_id, parent_id, name, name_fold, slug, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
                .bind(&id)
                .bind(facet_id)
                .bind(parent_id)
                .bind(&name)
                .bind(fold(&name))
                .bind(slug(&name))
                .bind(order)
                .bind(&now)
                .bind(&now)
                .execute(&mut *conn)
                .await?;
            created.push(id);
        }
        Command::UpdateTag { tag_id, patch } => {
            tag_info(conn, tag_id).await?;
            if let Some(name) = &patch.name {
                let name = clean_name(name)?;
                sqlx::query("UPDATE tags SET name = ?, name_fold = ?, slug = ?, updated_at = ? WHERE id = ?")
                    .bind(&name)
                    .bind(fold(&name))
                    .bind(slug(&name))
                    .bind(&now)
                    .bind(tag_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(aliases) = &patch.aliases {
                let aliases: Vec<String> = aliases
                    .iter()
                    .map(|a| a.trim().to_string())
                    .filter(|a| !a.is_empty())
                    .collect();
                sqlx::query(
                    "UPDATE tags SET aliases = ?, aliases_fold = ?, updated_at = ? WHERE id = ?",
                )
                .bind(json_list(&aliases))
                .bind(aliases_fold(&aliases))
                .bind(&now)
                .bind(tag_id)
                .execute(&mut *conn)
                .await?;
            }
            if let Some(desc) = &patch.description {
                sqlx::query("UPDATE tags SET description = ?, updated_at = ? WHERE id = ?")
                    .bind(desc)
                    .bind(&now)
                    .bind(tag_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(color) = &patch.color {
                sqlx::query("UPDATE tags SET color = ?, updated_at = ? WHERE id = ?")
                    .bind(color)
                    .bind(&now)
                    .bind(tag_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(hidden) = patch.hidden {
                sqlx::query("UPDATE tags SET hidden = ?, updated_at = ? WHERE id = ?")
                    .bind(i64::from(hidden))
                    .bind(&now)
                    .bind(tag_id)
                    .execute(&mut *conn)
                    .await?;
            }
        }
        Command::MoveTag { tag_id, parent_id } => {
            let info = tag_info(conn, tag_id).await?;
            if let Some(p) = parent_id {
                let pi = tag_info(conn, p).await?;
                if pi.facet_id != info.facet_id {
                    return Err(invalid("Tags can only move inside their facet"));
                }
                if closure::is_self_or_descendant(conn, tag_id, p).await? {
                    return Err(invalid("A tag can't move under itself or its children"));
                }
            }
            sqlx::query("UPDATE tags SET parent_id = ?, updated_at = ? WHERE id = ?")
                .bind(parent_id)
                .bind(&now)
                .bind(tag_id)
                .execute(&mut *conn)
                .await?;
        }
        Command::MergeTags { from_ids, into_id } => {
            tag_info(conn, into_id).await?;
            for from in from_ids.iter().filter(|f| *f != into_id) {
                if closure::is_self_or_descendant(conn, from, into_id).await? {
                    return Err(invalid("Can't merge a tag into one of its own children"));
                }
                retarget_tag(conn, from, into_id).await?;
            }
        }
        Command::DeleteTag { tag_id, mode } => {
            let info = tag_info(conn, tag_id).await?;
            match mode {
                DeleteTagMode::Untag => {
                    sqlx::query(
                        "UPDATE tags SET parent_id = ?, updated_at = ? WHERE parent_id = ?",
                    )
                    .bind(&info.parent_id)
                    .bind(&now)
                    .bind(tag_id)
                    .execute(&mut *conn)
                    .await?;
                    tombstone_seed(conn, &info.seed_key).await?;
                    sqlx::query("DELETE FROM tags WHERE id = ?")
                        .bind(tag_id)
                        .execute(&mut *conn)
                        .await?;
                }
                DeleteTagMode::ReplaceWith { tag_id: into } => {
                    if into == tag_id {
                        return Err(invalid("Pick a different tag"));
                    }
                    tag_info(conn, into).await?;
                    retarget_tag(conn, tag_id, into).await?;
                }
            }
        }

        Command::CreateFacet {
            name,
            hierarchical,
            applies_to,
        } => {
            let name = clean_name(name)?;
            let base = slug(&name);
            if base.is_empty() {
                return Err(invalid("Use letters or numbers in the facet name"));
            }
            let mut key = base.clone();
            let mut n = 2;
            while sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM facets WHERE key = ?")
                .bind(&key)
                .fetch_one(&mut *conn)
                .await?
                > 0
            {
                key = format!("{base}-{n}");
                n += 1;
            }
            let order: i64 =
                sqlx::query_scalar("SELECT coalesce(max(sort_order), 0) + 10 FROM facets")
                    .fetch_one(&mut *conn)
                    .await?;
            let id = new_id();
            sqlx::query("INSERT INTO facets (id, key, name, sort_order, is_system, hierarchical, applies_to, show_in_index, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, 1, ?, ?)")
                .bind(&id)
                .bind(&key)
                .bind(&name)
                .bind(order)
                .bind(i64::from(*hierarchical))
                .bind(applies_to.as_str())
                .bind(&now)
                .bind(&now)
                .execute(&mut *conn)
                .await?;
            created.push(id);
        }
        Command::UpdateFacet { facet_id, patch } => {
            require(conn, "facets", "facet", facet_id).await?;
            if let Some(name) = &patch.name {
                sqlx::query("UPDATE facets SET name = ?, updated_at = ? WHERE id = ?")
                    .bind(clean_name(name)?)
                    .bind(&now)
                    .bind(facet_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(show) = patch.show_in_index {
                sqlx::query("UPDATE facets SET show_in_index = ?, updated_at = ? WHERE id = ?")
                    .bind(i64::from(show))
                    .bind(&now)
                    .bind(facet_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(a) = patch.applies_to {
                sqlx::query("UPDATE facets SET applies_to = ?, updated_at = ? WHERE id = ?")
                    .bind(a.as_str())
                    .bind(&now)
                    .bind(facet_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(c) = &patch.color {
                sqlx::query("UPDATE facets SET color = ?, updated_at = ? WHERE id = ?")
                    .bind(c)
                    .bind(&now)
                    .bind(facet_id)
                    .execute(&mut *conn)
                    .await?;
            }
        }
        Command::ReorderFacets { facet_ids } => {
            for (i, id) in facet_ids.iter().enumerate() {
                sqlx::query("UPDATE facets SET sort_order = ?, updated_at = ? WHERE id = ?")
                    .bind((i as i64 + 1) * 10)
                    .bind(&now)
                    .bind(id)
                    .execute(&mut *conn)
                    .await?;
            }
        }
        Command::DeleteFacet { facet_id } => {
            let system: Option<i64> =
                sqlx::query_scalar("SELECT is_system FROM facets WHERE id = ?")
                    .bind(facet_id)
                    .fetch_optional(&mut *conn)
                    .await?;
            match system {
                None => return Err(StoreError::not_found("facet", facet_id)),
                Some(1) => return Err(invalid("Built-in facets can be hidden, not deleted")),
                _ => {}
            }
            sqlx::query("DELETE FROM facets WHERE id = ?")
                .bind(facet_id)
                .execute(&mut *conn)
                .await?;
        }

        Command::CreatePerson { input } => {
            let id = insert_person(conn, input).await?;
            created.push(id);
        }
        Command::UpdatePerson { person_id, input } => {
            require(conn, "people", "person", person_id).await?;
            let name = clean_name(&input.name)?;
            let kind = input.kind.unwrap_or(PersonKind::Person);
            let sort_name = input.sort_name.clone().unwrap_or_else(|| match kind {
                PersonKind::Person => person_sort_name(&name),
                PersonKind::Firm => name.clone(),
            });
            let aliases = input.aliases.clone().unwrap_or_default();
            let professions: Vec<String> = input
                .professions
                .clone()
                .unwrap_or_default()
                .iter()
                .map(|p| p.as_str().to_string())
                .collect();
            sqlx::query("UPDATE people SET name = ?, name_fold = ?, sort_name = ?, kind = ?, birth_year = ?, death_year = ?, country = ?, website = ?, note = ?, aliases = ?, aliases_fold = ?, professions = ?, updated_at = ? WHERE id = ?")
                .bind(&name)
                .bind(fold(&name))
                .bind(&sort_name)
                .bind(kind.as_str())
                .bind(input.birth_year)
                .bind(input.death_year)
                .bind(&input.country)
                .bind(&input.website)
                .bind(&input.note)
                .bind(json_list(&aliases))
                .bind(aliases_fold(&aliases))
                .bind(json_list(&professions))
                .bind(&now)
                .bind(person_id)
                .execute(&mut *conn)
                .await?;
        }
        Command::DeletePerson { person_id } => {
            require(conn, "people", "person", person_id).await?;
            sqlx::query("DELETE FROM people WHERE id = ?")
                .bind(person_id)
                .execute(&mut *conn)
                .await?;
        }
        Command::SetFirmMembers {
            firm_id,
            person_ids,
        } => {
            require(conn, "people", "firm", firm_id).await?;
            sqlx::query("DELETE FROM firm_members WHERE firm_id = ?")
                .bind(firm_id)
                .execute(&mut *conn)
                .await?;
            for p in person_ids.iter().filter(|p| *p != firm_id) {
                require(conn, "people", "person", p).await?;
                sqlx::query("INSERT OR IGNORE INTO firm_members (id, firm_id, person_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
                    .bind(new_id())
                    .bind(firm_id)
                    .bind(p)
                    .bind(&now)
                    .bind(&now)
                    .execute(&mut *conn)
                    .await?;
            }
        }

        Command::CreateProject { input, credits } => {
            let id = insert_project(conn, input).await?;
            set_credits(conn, &id, credits).await?;
            created.push(id);
        }
        Command::UpdateProject { project_id, input } => {
            require(conn, "projects", "work", project_id).await?;
            let (name, official) = work_names(input)?;
            let aliases = input.aliases.clone().unwrap_or_default();
            sqlx::query("UPDATE projects SET name = ?, name_fold = ?, kind = coalesce(?, kind), aliases = ?, aliases_fold = ?, year_start = ?, year_end = ?, status = ?, city = ?, city_fold = ?, region = ?, country = ?, country_fold = ?, address = ?, lat = ?, lon = ?, website = ?, note = ?, official_name = ?, updated_at = ? WHERE id = ?")
                .bind(&name)
                .bind(fold(&name))
                .bind(input.kind.as_deref().map(|k| work_kind(Some(k))))
                .bind(json_list(&aliases))
                .bind(names_fold(&aliases, official.as_deref()))
                .bind(input.year_start)
                .bind(input.year_end)
                .bind(input.status.map(|s| s.as_str()))
                .bind(&input.city)
                .bind(input.city.as_deref().map(fold))
                .bind(&input.region)
                .bind(&input.country)
                .bind(input.country.as_deref().map(fold))
                .bind(&input.address)
                .bind(input.lat)
                .bind(input.lon)
                .bind(&input.website)
                .bind(&input.note)
                .bind(&official)
                .bind(&now)
                .bind(project_id)
                .execute(&mut *conn)
                .await?;
            for (col, value) in [
                ("medium", &input.medium),
                ("dimensions", &input.dimensions),
                ("held_at", &input.held_at),
            ] {
                if value.is_some() {
                    sqlx::query(sqlf!("UPDATE projects SET {col} = ? WHERE id = ?"))
                        .bind(label_text(value))
                        .bind(project_id)
                        .execute(&mut *conn)
                        .await?;
                }
            }
            if input.held_at.is_some() {
                sqlx::query("UPDATE projects SET held_at_fold = ? WHERE id = ?")
                    .bind(label_text(&input.held_at).as_deref().map(fold))
                    .bind(project_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(domain) = input.domain {
                set_work_domain(conn, project_id, domain).await?;
            }
        }
        Command::SetProjectCredits {
            project_id,
            credits,
        } => {
            require(conn, "projects", "work", project_id).await?;
            set_credits(conn, project_id, credits).await?;
        }
        Command::SetHeroAsset {
            project_id,
            asset_id,
        } => {
            require(conn, "projects", "work", project_id).await?;
            sqlx::query("UPDATE projects SET hero_asset_id = ?, updated_at = ? WHERE id = ?")
                .bind(asset_id)
                .bind(&now)
                .bind(project_id)
                .execute(&mut *conn)
                .await?;
        }
        Command::SetProminent {
            project_ids,
            prominent,
        } => {
            for id in project_ids {
                require(conn, "projects", "work", id).await?;
                sqlx::query("UPDATE projects SET prominent = ?, updated_at = ? WHERE id = ? AND prominent <> ?")
                    .bind(i64::from(*prominent))
                    .bind(&now)
                    .bind(id)
                    .bind(i64::from(*prominent))
                    .execute(&mut *conn)
                    .await?;
            }
        }
        Command::DeleteProject { project_id } => {
            require(conn, "projects", "work", project_id).await?;
            sqlx::query("DELETE FROM projects WHERE id = ?")
                .bind(project_id)
                .execute(&mut *conn)
                .await?;
        }

        Command::SetBuilding {
            asset_ids,
            project_id,
        } => {
            if let Some(p) = project_id {
                require(conn, "projects", "work", p).await?;
            }
            for a in asset_ids {
                set_work(conn, a, project_id.as_deref()).await?;
            }
        }
        Command::SetDomain { asset_ids, domain } => {
            for a in asset_ids {
                require(conn, "assets", "image", a).await?;
                let works: Vec<String> =
                    sqlx::query_scalar("SELECT project_id FROM asset_projects WHERE asset_id = ?")
                        .bind(a)
                        .fetch_all(&mut *conn)
                        .await?;
                for w in works {
                    set_work_domain(conn, &w, *domain).await?;
                }
                sqlx::query(
                    "UPDATE assets SET domain = ?, updated_at = ? WHERE id = ? AND domain <> ?",
                )
                .bind(domain.as_str())
                .bind(&now)
                .bind(a)
                .bind(domain.as_str())
                .execute(&mut *conn)
                .await?;
            }
        }
        Command::SetCrop { frames, by_hand } => {
            for f in frames {
                require(conn, "assets", "image", &f.asset_id).await?;
                set_crop(conn, &f.asset_id, f.rect, *by_hand).await?;
            }
        }
        Command::ApplyIdentification { asset_id, found } => {
            require(conn, "assets", "image", asset_id).await?;
            apply_identification(conn, asset_id, found, created).await?;
        }
        Command::RejectIdentification { asset_id } => {
            require(conn, "assets", "image", asset_id).await?;
            reject_identification(conn, asset_id).await?;
        }
        Command::SetAnonymous {
            asset_ids,
            anonymous,
            tag_id,
        } => {
            for a in asset_ids {
                if let Some(tag) = tag_id {
                    add_tag(conn, &Target::Asset(a.clone()), tag).await?;
                }
                if *anonymous {
                    sqlx::query("DELETE FROM asset_projects WHERE asset_id = ?")
                        .bind(a)
                        .execute(&mut *conn)
                        .await?;
                }
                sqlx::query("UPDATE assets SET anonymous = ?, updated_at = ? WHERE id = ? AND anonymous <> ?")
                    .bind(i64::from(*anonymous))
                    .bind(&now)
                    .bind(a)
                    .bind(i64::from(*anonymous))
                    .execute(&mut *conn)
                    .await?;
            }
        }
        Command::AddAssetCredit {
            asset_ids,
            person_id,
            role,
        } => {
            require(conn, "people", "person", person_id).await?;
            for a in asset_ids {
                sqlx::query("INSERT OR IGNORE INTO asset_credits (asset_id, person_id, role, created_at) VALUES (?, ?, ?, ?)")
                    .bind(a)
                    .bind(person_id)
                    .bind(role.as_str())
                    .bind(&now)
                    .execute(&mut *conn)
                    .await?;
            }
        }
        Command::RemoveAssetCredit {
            asset_ids,
            person_id,
            role,
        } => {
            for a in asset_ids {
                sqlx::query(
                    "DELETE FROM asset_credits WHERE asset_id = ? AND person_id = ? AND role = ?",
                )
                .bind(a)
                .bind(person_id)
                .bind(role.as_str())
                .execute(&mut *conn)
                .await?;
            }
        }
        Command::SetFavorite {
            asset_ids,
            favorite,
        } => {
            for chunk in asset_ids.chunks(500) {
                let sql = format!(
                    "UPDATE assets SET favorite = ?, updated_at = ? WHERE id IN ({}) AND favorite <> ?",
                    placeholders(chunk.len())
                );
                let mut q = sqlx::query(::sqlx::AssertSqlSafe(sql.clone()))
                    .bind(i64::from(*favorite))
                    .bind(&now);
                for id in chunk {
                    q = q.bind(id);
                }
                q.bind(i64::from(*favorite)).execute(&mut *conn).await?;
            }
        }
        Command::UpdateAsset { asset_id, patch } => {
            require(conn, "assets", "image", asset_id).await?;
            let fields: [(&str, &Option<Option<String>>); 5] = [
                ("title", &patch.title),
                ("note", &patch.note),
                ("source_url", &patch.source_url),
                ("source_note", &patch.source_note),
                ("license_note", &patch.license_note),
            ];
            for (col, v) in fields {
                if let Some(v) = v {
                    let v = v
                        .as_ref()
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty());
                    sqlx::query(sqlf!(
                        "UPDATE assets SET {col} = ?, updated_at = ? WHERE id = ?"
                    ))
                    .bind(v)
                    .bind(&now)
                    .bind(asset_id)
                    .execute(&mut *conn)
                    .await?;
                }
            }
        }
        Command::SetDrawingScale { asset_id, scale } => {
            require(conn, "assets", "image", asset_id).await?;
            if scale.is_some_and(|s| !s.is_valid()) {
                return Err(invalid("A scale needs a length above zero"));
            }
            let json = scale.map(|s| serde_json::to_string(&s)).transpose()?;
            sqlx::query("UPDATE assets SET drawing_scale = ?, updated_at = ? WHERE id = ?")
                .bind(json)
                .bind(&now)
                .bind(asset_id)
                .execute(&mut *conn)
                .await?;
        }
        Command::RemoveFromLibrary { asset_ids } => {
            for a in asset_ids {
                let files: Vec<(String, String)> =
                    sqlx::query_as("SELECT root_id, rel_path_lower FROM files WHERE asset_id = ?")
                        .bind(a)
                        .fetch_all(&mut *conn)
                        .await?;
                for (root, rel) in files {
                    sqlx::query("INSERT INTO exclusions (id, root_id, rel_path_lower, reason, created_at) VALUES (?, ?, ?, 'removed_by_user', ?)")
                        .bind(new_id())
                        .bind(&root)
                        .bind(&rel)
                        .bind(&now)
                        .execute(&mut *conn)
                        .await?;
                }
                sqlx::query("DELETE FROM files WHERE asset_id = ?")
                    .bind(a)
                    .execute(&mut *conn)
                    .await?;
                sqlx::query("DELETE FROM assets WHERE id = ?")
                    .bind(a)
                    .execute(&mut *conn)
                    .await?;
            }
        }

        Command::CreateRegion {
            asset_id,
            rect,
            tag_ids,
            label,
        } => {
            let id = insert_region(conn, asset_id, *rect, label.as_deref(), None, tag_ids).await?;
            created.push(id);
        }
        Command::UpdateRegion { region_id, patch } => {
            let asset: Option<String> =
                sqlx::query_scalar("SELECT asset_id FROM regions WHERE id = ?")
                    .bind(region_id)
                    .fetch_optional(&mut *conn)
                    .await?;
            let asset = asset.ok_or_else(|| StoreError::not_found("snip", region_id))?;
            if let Some(rect) = patch.rect {
                let (w, h) = asset_dims(conn, &asset).await?;
                let r = rect.clamped(w, h);
                sqlx::query("UPDATE regions SET x = ?, y = ?, w = ?, h = ?, version = version + 1, needs_review = 0, updated_at = ? WHERE id = ?")
                    .bind(r.x)
                    .bind(r.y)
                    .bind(r.w)
                    .bind(r.h)
                    .bind(&now)
                    .bind(region_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(label) = &patch.label {
                sqlx::query("UPDATE regions SET label = ?, updated_at = ? WHERE id = ?")
                    .bind(label)
                    .bind(&now)
                    .bind(region_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(note) = &patch.note {
                sqlx::query("UPDATE regions SET note = ?, updated_at = ? WHERE id = ?")
                    .bind(note)
                    .bind(&now)
                    .bind(region_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(z) = patch.z_index {
                sqlx::query("UPDATE regions SET z_index = ?, updated_at = ? WHERE id = ?")
                    .bind(z)
                    .bind(&now)
                    .bind(region_id)
                    .execute(&mut *conn)
                    .await?;
            }
        }
        Command::DuplicateRegion { region_id } => {
            let row: Option<(String, f64, f64, f64, f64, Option<String>, Option<String>)> =
                sqlx::query_as(
                    "SELECT asset_id, x, y, w, h, label, note FROM regions WHERE id = ?",
                )
                .bind(region_id)
                .fetch_optional(&mut *conn)
                .await?;
            let (asset, x, y, w, h, label, note) =
                row.ok_or_else(|| StoreError::not_found("snip", region_id))?;
            let tags: Vec<String> =
                sqlx::query_scalar("SELECT tag_id FROM region_tags WHERE region_id = ?")
                    .bind(region_id)
                    .fetch_all(&mut *conn)
                    .await?;
            // Offset the copy so it is visible; toward the image when at the right or bottom edge.
            let shift = |p: f64, size: f64| {
                if p + 0.02 + size <= 1.0 {
                    p + 0.02
                } else {
                    (p - 0.02).max(0.0)
                }
            };
            let rect = NormRect {
                x: shift(x, w),
                y: shift(y, h),
                w,
                h,
            };
            let id =
                insert_region(conn, &asset, rect, label.as_deref(), note.as_deref(), &tags).await?;
            created.push(id);
        }
        Command::DeleteRegions { region_ids } => {
            for r in region_ids {
                sqlx::query("DELETE FROM regions WHERE id = ?")
                    .bind(r)
                    .execute(&mut *conn)
                    .await?;
            }
        }

        Command::CreateCollection { name, kind, query } => {
            let name = clean_name(name)?;
            if *kind == CollectionKind::Smart
                && query.as_deref().is_none_or(|q| q.trim().is_empty())
            {
                return Err(invalid("A smart collection needs a search"));
            }
            // A smart collection must hold a search that runs.
            if let Some(q) = query.as_deref().filter(|q| !q.trim().is_empty()) {
                crate::search::compile_text(conn, q).await?;
            }
            let order: i64 =
                sqlx::query_scalar("SELECT coalesce(max(sort_order), 0) + 1 FROM collections")
                    .fetch_one(&mut *conn)
                    .await?;
            let id = new_id();
            sqlx::query("INSERT INTO collections (id, name, name_fold, kind, query, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
                .bind(&id)
                .bind(&name)
                .bind(fold(&name))
                .bind(kind.as_str())
                .bind(query)
                .bind(order)
                .bind(&now)
                .bind(&now)
                .execute(&mut *conn)
                .await?;
            created.push(id);
        }
        Command::UpdateCollection {
            collection_id,
            name,
            note,
            query,
        } => {
            require(conn, "collections", "collection", collection_id).await?;
            if let Some(Some(q)) = query {
                crate::search::compile_text(conn, q).await?;
            }
            if let Some(name) = name {
                let name = clean_name(name)?;
                sqlx::query(
                    "UPDATE collections SET name = ?, name_fold = ?, updated_at = ? WHERE id = ?",
                )
                .bind(&name)
                .bind(fold(&name))
                .bind(&now)
                .bind(collection_id)
                .execute(&mut *conn)
                .await?;
            }
            if let Some(note) = note {
                sqlx::query("UPDATE collections SET note = ?, updated_at = ? WHERE id = ?")
                    .bind(note)
                    .bind(&now)
                    .bind(collection_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(query) = query {
                sqlx::query("UPDATE collections SET query = ?, updated_at = ? WHERE id = ?")
                    .bind(query)
                    .bind(&now)
                    .bind(collection_id)
                    .execute(&mut *conn)
                    .await?;
            }
        }
        Command::DeleteCollection { collection_id } => {
            require(conn, "collections", "collection", collection_id).await?;
            sqlx::query("DELETE FROM collections WHERE id = ?")
                .bind(collection_id)
                .execute(&mut *conn)
                .await?;
        }
        Command::AddToCollection {
            collection_id,
            items,
        } => {
            require(conn, "collections", "collection", collection_id).await?;
            let mut pos = next_position(conn, collection_id).await?;
            for item in items {
                let (col, id) = match item {
                    ItemRef::Asset(id) => ("asset_id", id),
                    ItemRef::Region(id) => ("region_id", id),
                };
                let dup: i64 = sqlx::query_scalar(sqlf!(
                    "SELECT COUNT(*) FROM collection_items WHERE collection_id = ? AND {col} = ?"
                ))
                .bind(collection_id)
                .bind(id)
                .fetch_one(&mut *conn)
                .await?;
                if dup > 0 {
                    continue;
                }
                let item_id = new_id();
                sqlx::query(sqlf!(
                    "INSERT INTO collection_items (id, collection_id, {col}, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
                ))
                .bind(&item_id)
                .bind(collection_id)
                .bind(id)
                .bind(pos)
                .bind(&now)
                .bind(&now)
                .execute(&mut *conn)
                .await?;
                created.push(item_id);
                pos += 1.0;
            }
        }
        Command::RemoveFromCollection {
            collection_id,
            item_ids,
        } => {
            for id in item_ids {
                sqlx::query("DELETE FROM collection_items WHERE id = ? AND collection_id = ?")
                    .bind(id)
                    .bind(collection_id)
                    .execute(&mut *conn)
                    .await?;
            }
        }
        Command::MoveCollectionItem {
            item_id,
            before_item_id,
        } => {
            let coll: Option<String> =
                sqlx::query_scalar("SELECT collection_id FROM collection_items WHERE id = ?")
                    .bind(item_id)
                    .fetch_optional(&mut *conn)
                    .await?;
            let coll = coll.ok_or_else(|| StoreError::not_found("collection item", item_id))?;
            let pos = match before_item_id {
                None => next_position(conn, &coll).await?,
                Some(before) => {
                    let bpos: f64 = sqlx::query_scalar(
                        "SELECT position FROM collection_items WHERE id = ? AND collection_id = ?",
                    )
                    .bind(before)
                    .bind(&coll)
                    .fetch_optional(&mut *conn)
                    .await?
                    .ok_or_else(|| StoreError::not_found("collection item", before))?;
                    let prev: Option<f64> = sqlx::query_scalar("SELECT max(position) FROM collection_items WHERE collection_id = ? AND position < ? AND id <> ?")
                        .bind(&coll)
                        .bind(bpos)
                        .bind(item_id)
                        .fetch_one(&mut *conn)
                        .await?;
                    match prev {
                        Some(p) => (p + bpos) / 2.0,
                        None => bpos - 1.0,
                    }
                }
            };
            sqlx::query("UPDATE collection_items SET position = ?, updated_at = ? WHERE id = ?")
                .bind(pos)
                .bind(&now)
                .bind(item_id)
                .execute(&mut *conn)
                .await?;
        }
        Command::SetCollectionItemNote { item_id, note } => {
            sqlx::query("UPDATE collection_items SET note = ?, updated_at = ? WHERE id = ?")
                .bind(note)
                .bind(&now)
                .bind(item_id)
                .execute(&mut *conn)
                .await?;
        }

        Command::CreateFolderRule {
            root_id,
            path_glob,
            actions,
        } => {
            require(conn, "roots", "folder", root_id).await?;
            let root_path: String = sqlx::query_scalar("SELECT path FROM roots WHERE id = ?")
                .bind(root_id)
                .fetch_one(&mut *conn)
                .await?;
            let glob = crate::rules::relative_glob(&root_path, path_glob.trim());
            crate::rules::matcher(&glob)?;
            let order: i64 = sqlx::query_scalar(
                "SELECT coalesce(max(sort_order), 0) + 1 FROM folder_rules WHERE root_id = ?",
            )
            .bind(root_id)
            .fetch_one(&mut *conn)
            .await?;
            let id = new_id();
            sqlx::query("INSERT INTO folder_rules (id, root_id, path_glob, actions, enabled, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)")
                .bind(&id)
                .bind(root_id)
                .bind(&glob)
                .bind(serde_json::to_string(actions)?)
                .bind(order)
                .bind(&now)
                .bind(&now)
                .execute(&mut *conn)
                .await?;
            created.push(id);
        }
        Command::UpdateFolderRule {
            rule_id,
            path_glob,
            actions,
            enabled,
        } => {
            require(conn, "folder_rules", "folder rule", rule_id).await?;
            if let Some(g) = path_glob {
                crate::rules::matcher(g)?;
                sqlx::query("UPDATE folder_rules SET path_glob = ?, updated_at = ? WHERE id = ?")
                    .bind(g.trim())
                    .bind(&now)
                    .bind(rule_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(a) = actions {
                sqlx::query("UPDATE folder_rules SET actions = ?, updated_at = ? WHERE id = ?")
                    .bind(serde_json::to_string(a)?)
                    .bind(&now)
                    .bind(rule_id)
                    .execute(&mut *conn)
                    .await?;
            }
            if let Some(e) = enabled {
                sqlx::query("UPDATE folder_rules SET enabled = ?, updated_at = ? WHERE id = ?")
                    .bind(i64::from(*e))
                    .bind(&now)
                    .bind(rule_id)
                    .execute(&mut *conn)
                    .await?;
            }
        }
        Command::DeleteFolderRule { rule_id } => {
            sqlx::query("DELETE FROM folder_rules WHERE id = ?")
                .bind(rule_id)
                .execute(&mut *conn)
                .await?;
        }
        Command::ApplyFolderRule { rule_id } => {
            let rule: Option<(String, String, String)> =
                sqlx::query_as("SELECT root_id, path_glob, actions FROM folder_rules WHERE id = ?")
                    .bind(rule_id)
                    .fetch_optional(&mut *conn)
                    .await?;
            let (root, glob, actions) =
                rule.ok_or_else(|| StoreError::not_found("folder rule", rule_id))?;
            let actions: archilog_core::command::RuleActions = serde_json::from_str(&actions)?;
            let mut assets: Vec<String> = crate::rules::matching(conn, &root, &glob)
                .await?
                .into_iter()
                .map(|(a, _)| a)
                .collect();
            assets.sort();
            assets.dedup();
            crate::rules::apply_actions(conn, &assets, &actions).await?;
        }
        Command::SetKeywordMapping { keyword, tag_id } => {
            let kf = fold(keyword);
            match tag_id {
                Some(t) => {
                    tag_info(conn, t).await?;
                    sqlx::query("INSERT INTO keyword_mappings (id, keyword, keyword_fold, tag_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(keyword_fold) DO UPDATE SET tag_id = excluded.tag_id, keyword = excluded.keyword")
                        .bind(new_id())
                        .bind(keyword.trim())
                        .bind(&kf)
                        .bind(t)
                        .bind(&now)
                        .execute(&mut *conn)
                        .await?;
                    // Apply to images that already carry the keyword.
                    let assets: Vec<(String, String)> = sqlx::query_as(
                        "SELECT id, xmp_keywords FROM assets WHERE xmp_keywords LIKE ?",
                    )
                    .bind(format!("%{}%", keyword.trim()))
                    .fetch_all(&mut *conn)
                    .await?;
                    for (a, kws) in assets {
                        let list: Vec<String> = serde_json::from_str(&kws).unwrap_or_default();
                        if list.iter().any(|k| fold(k) == kf) {
                            sqlx::query("INSERT OR IGNORE INTO asset_tags (asset_id, tag_id, source, created_at) VALUES (?, ?, 'xmp_import', ?)").bind(&a).bind(t).bind(&now).execute(&mut *conn).await?;
                        }
                    }
                }
                None => {
                    sqlx::query("DELETE FROM keyword_mappings WHERE keyword_fold = ?")
                        .bind(&kf)
                        .execute(&mut *conn)
                        .await?;
                }
            }
        }

        Command::RemoveStarterData => {
            sqlx::query("DELETE FROM projects WHERE is_starter = 1")
                .execute(&mut *conn)
                .await?;
            sqlx::query("DELETE FROM people WHERE is_starter = 1")
                .execute(&mut *conn)
                .await?;
        }
    }
    Ok(())
}
