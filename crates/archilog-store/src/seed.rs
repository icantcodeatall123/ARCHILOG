//! Taxonomy seed and upgrade (docs/TAXONOMY.md):
//! new seed tags are added; seed tags the user did not change are updated; tags the user changed
//! are left alone; tags the user deleted (tombstoned) are never re-added.

use std::collections::HashMap;

use archilog_core::ids::{new_id, now_iso};
use archilog_core::model::AppliesTo;
use archilog_core::taxonomy::{SeedRows, default_seed, facet_hash, tag_hash};
use archilog_core::text::{fold, slug};
use sqlx::SqliteConnection;

use crate::util::{aliases_fold, json_list, parse_json_list};
use crate::{Store, StoreResult, closure};

const SEED_VERSION_KEY: &str = "taxonomy_seed_version";

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct SeedReport {
    pub facets_added: usize,
    pub facets_updated: usize,
    pub tags_added: usize,
    pub tags_updated: usize,
    pub tags_kept: usize,
    pub skipped_tombstoned: usize,
}

/// Apply the embedded taxonomy if it is newer than the applied version.
pub async fn apply_default_taxonomy(store: &Store) -> StoreResult<Option<SeedReport>> {
    apply_taxonomy(store, &default_seed()).await
}

pub async fn apply_taxonomy(store: &Store, rows: &SeedRows) -> StoreResult<Option<SeedReport>> {
    let applied: Option<u32> = store
        .get_meta(SEED_VERSION_KEY)
        .await?
        .and_then(|v| v.parse().ok());
    if applied.is_some_and(|v| v >= rows.version) {
        return Ok(None);
    }
    if applied.is_some() {
        // Upgrading an existing library: back up first.
        if let Some(dir) = store.path.parent() {
            let _ = crate::backup::create(store, &dir.join("backups"), "seed-upgrade").await;
        }
    }
    let mut tx = store.write().await?;
    let report = apply_rows(&mut tx, rows).await?;
    sqlx::query("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(SEED_VERSION_KEY)
        .bind(rows.version.to_string())
        .execute(&mut *tx)
        .await?;
    closure::rebuild(&mut tx).await?;
    tx.commit().await?;
    tracing::info!(?report, version = rows.version, "taxonomy seed applied");
    Ok(Some(report))
}

async fn tombstoned(conn: &mut SqliteConnection, key: &str) -> StoreResult<bool> {
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM seed_tombstones WHERE seed_key = ?")
        .bind(key)
        .fetch_one(&mut *conn)
        .await?;
    Ok(n > 0)
}

pub async fn apply_rows(conn: &mut SqliteConnection, rows: &SeedRows) -> StoreResult<SeedReport> {
    let mut report = SeedReport::default();
    let now = now_iso();

    // Facets
    let mut facet_ids: HashMap<String, String> = HashMap::new();
    for f in &rows.facets {
        let existing: Option<(String, String, i64, String, i64, i64, Option<String>)> = sqlx::query_as(
            "SELECT id, name, hierarchical, applies_to, show_in_index, sort_order, seed_hash FROM facets WHERE seed_key = ?",
        )
        .bind(&f.seed_key)
        .fetch_optional(&mut *conn)
        .await?;
        match existing {
            Some((id, name, hier, applies, show, order, stored_hash)) => {
                let current = facet_hash(
                    &name,
                    hier != 0,
                    AppliesTo::parse(&applies).unwrap_or(AppliesTo::Any),
                    show != 0,
                    order,
                );
                if stored_hash.as_deref() == Some(current.as_str()) && current != f.seed_hash {
                    sqlx::query("UPDATE facets SET name = ?, hierarchical = ?, applies_to = ?, show_in_index = ?, sort_order = ?, seed_hash = ?, updated_at = ? WHERE id = ?")
                        .bind(&f.name)
                        .bind(i64::from(f.hierarchical))
                        .bind(f.applies_to.as_str())
                        .bind(i64::from(f.show_in_index))
                        .bind(f.sort_order)
                        .bind(&f.seed_hash)
                        .bind(&now)
                        .bind(&id)
                        .execute(&mut *conn)
                        .await?;
                    report.facets_updated += 1;
                }
                facet_ids.insert(f.key.clone(), id);
            }
            None => {
                if tombstoned(conn, &f.seed_key).await? {
                    continue;
                }
                // A user facet may already use this key; adopt it.
                let by_key: Option<String> =
                    sqlx::query_scalar("SELECT id FROM facets WHERE key = ?")
                        .bind(&f.key)
                        .fetch_optional(&mut *conn)
                        .await?;
                if let Some(id) = by_key {
                    facet_ids.insert(f.key.clone(), id);
                    continue;
                }
                let id = new_id();
                sqlx::query("INSERT INTO facets (id, key, name, sort_order, is_system, hierarchical, applies_to, show_in_index, seed_key, seed_hash, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)")
                    .bind(&id)
                    .bind(&f.key)
                    .bind(&f.name)
                    .bind(f.sort_order)
                    .bind(i64::from(f.hierarchical))
                    .bind(f.applies_to.as_str())
                    .bind(i64::from(f.show_in_index))
                    .bind(&f.seed_key)
                    .bind(&f.seed_hash)
                    .bind(&now)
                    .bind(&now)
                    .execute(&mut *conn)
                    .await?;
                facet_ids.insert(f.key.clone(), id);
                report.facets_added += 1;
            }
        }
    }

    // Tags: parents come first in `rows.tags`.
    let mut tag_ids: HashMap<String, String> = HashMap::new();
    for t in &rows.tags {
        let Some(facet_id) = facet_ids.get(&t.facet_key) else {
            continue;
        };
        let parent_id = match &t.parent_seed_key {
            Some(k) => match tag_ids.get(k) {
                Some(id) => Some(id.clone()),
                None => {
                    // Parent was deleted by the user: skip the child too.
                    report.skipped_tombstoned += 1;
                    continue;
                }
            },
            None => None,
        };
        let existing: Option<(
            String,
            String,
            Option<String>,
            String,
            Option<String>,
            i64,
            Option<String>,
        )> = sqlx::query_as(
            "SELECT t.id, t.name, p.seed_key, t.aliases, t.color, t.sort_order, t.seed_hash
             FROM tags t LEFT JOIN tags p ON p.id = t.parent_id WHERE t.seed_key = ?",
        )
        .bind(&t.seed_key)
        .fetch_optional(&mut *conn)
        .await?;
        match existing {
            Some((id, name, parent_key, aliases, color, order, stored_hash)) => {
                let current = tag_hash(
                    &name,
                    parent_key.as_deref(),
                    &parse_json_list(&aliases),
                    color.as_deref(),
                    order,
                );
                if stored_hash.as_deref() == Some(current.as_str()) {
                    if current != t.seed_hash {
                        sqlx::query("UPDATE tags SET name = ?, name_fold = ?, slug = ?, parent_id = ?, aliases = ?, aliases_fold = ?, color = ?, sort_order = ?, seed_hash = ?, updated_at = ? WHERE id = ?")
                            .bind(&t.name)
                            .bind(fold(&t.name))
                            .bind(slug(&t.name))
                            .bind(&parent_id)
                            .bind(json_list(&t.aliases))
                            .bind(aliases_fold(&t.aliases))
                            .bind(&t.color)
                            .bind(t.sort_order)
                            .bind(&t.seed_hash)
                            .bind(&now)
                            .bind(&id)
                            .execute(&mut *conn)
                            .await?;
                        report.tags_updated += 1;
                    }
                } else {
                    report.tags_kept += 1;
                }
                tag_ids.insert(t.seed_key.clone(), id);
            }
            None => {
                if tombstoned(conn, &t.seed_key).await? {
                    report.skipped_tombstoned += 1;
                    continue;
                }
                let id = new_id();
                sqlx::query("INSERT INTO tags (id, facet_id, parent_id, name, name_fold, slug, aliases, aliases_fold, color, seed_key, seed_hash, is_system, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)")
                    .bind(&id)
                    .bind(facet_id)
                    .bind(&parent_id)
                    .bind(&t.name)
                    .bind(fold(&t.name))
                    .bind(slug(&t.name))
                    .bind(json_list(&t.aliases))
                    .bind(aliases_fold(&t.aliases))
                    .bind(&t.color)
                    .bind(&t.seed_key)
                    .bind(&t.seed_hash)
                    .bind(t.sort_order)
                    .bind(&now)
                    .bind(&now)
                    .execute(&mut *conn)
                    .await?;
                tag_ids.insert(t.seed_key.clone(), id);
                report.tags_added += 1;
            }
        }
    }
    Ok(report)
}
