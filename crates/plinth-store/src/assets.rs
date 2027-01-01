//! Asset and file rows written by the scanner (not user commands, so not on the undo stack).

use plinth_core::geometry::NormRect;
use plinth_core::ids::{new_id, now_iso};
use plinth_core::model::Domain;
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;

use crate::read::file_and_folder;
use crate::{StoreResult, fts};

/// Facts about an image read from its file.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct AssetFacts {
    pub content_hash: String,
    /// Oriented width and height.
    pub width: u32,
    pub height: u32,
    pub orientation: u8,
    pub format: Option<String>,
    pub taken_at: Option<String>,
    pub camera: Option<String>,
    pub lens: Option<String>,
    pub gps_lat: Option<f64>,
    pub gps_lon: Option<f64>,
    pub phash: Option<String>,
    pub xmp_keywords: Vec<String>,
    pub title: Option<String>,
    /// Where a new image goes: the half of the library its folder is for (D-169). An image the
    /// library has already stays where it is.
    #[serde(default)]
    pub domain: Option<Domain>,
}

pub async fn count(conn: &mut SqliteConnection) -> StoreResult<i64> {
    Ok(sqlx::query_scalar("SELECT COUNT(*) FROM assets")
        .fetch_one(&mut *conn)
        .await?)
}

/// Find or create the asset for a content hash. Returns (asset id, created).
pub async fn upsert_asset(
    conn: &mut SqliteConnection,
    facts: &AssetFacts,
    rel_path: &str,
) -> StoreResult<(String, bool)> {
    let existing: Option<String> =
        sqlx::query_scalar("SELECT id FROM assets WHERE content_hash = ?")
            .bind(&facts.content_hash)
            .fetch_optional(&mut *conn)
            .await?;
    if let Some(id) = existing {
        return Ok((id, false));
    }
    let id = new_id();
    let now = now_iso();
    let (file_name, folder) = file_and_folder(rel_path);
    sqlx::query(
        "INSERT INTO assets (id, content_hash, width, height, orientation, format, taken_at, camera, lens, gps_lat, gps_lon, phash, xmp_keywords, title, domain, sort_file_name, sort_folder, added_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(&facts.content_hash)
    .bind(i64::from(facts.width))
    .bind(i64::from(facts.height))
    .bind(i64::from(facts.orientation.max(1)))
    .bind(&facts.format)
    .bind(&facts.taken_at)
    .bind(&facts.camera)
    .bind(&facts.lens)
    .bind(facts.gps_lat)
    .bind(facts.gps_lon)
    .bind(&facts.phash)
    .bind(serde_json::to_string(&facts.xmp_keywords)?)
    .bind(&facts.title)
    .bind(facts.domain.unwrap_or(Domain::Architecture).as_str())
    .bind(file_name.to_lowercase())
    .bind(folder.to_lowercase())
    .bind(&now)
    .bind(&now)
    .bind(&now)
    .execute(&mut *conn)
    .await?;
    Ok((id, true))
}

/// Update file-derived facts of an existing asset (after an edit in place).
/// Returns true when the pixel size or aspect ratio changed.
pub async fn update_asset_facts(
    conn: &mut SqliteConnection,
    asset_id: &str,
    facts: &AssetFacts,
) -> StoreResult<bool> {
    let old: Option<(i64, i64)> = sqlx::query_as("SELECT width, height FROM assets WHERE id = ?")
        .bind(asset_id)
        .fetch_optional(&mut *conn)
        .await?;
    sqlx::query(
        "UPDATE assets SET content_hash = ?, width = ?, height = ?, orientation = ?, format = ?, taken_at = coalesce(?, taken_at),
         camera = coalesce(?, camera), lens = coalesce(?, lens), gps_lat = coalesce(?, gps_lat), gps_lon = coalesce(?, gps_lon),
         phash = ?, xmp_keywords = ?, updated_at = ? WHERE id = ?",
    )
    .bind(&facts.content_hash)
    .bind(i64::from(facts.width))
    .bind(i64::from(facts.height))
    .bind(i64::from(facts.orientation.max(1)))
    .bind(&facts.format)
    .bind(&facts.taken_at)
    .bind(&facts.camera)
    .bind(&facts.lens)
    .bind(facts.gps_lat)
    .bind(facts.gps_lon)
    .bind(&facts.phash)
    .bind(serde_json::to_string(&facts.xmp_keywords)?)
    .bind(now_iso())
    .bind(asset_id)
    .execute(&mut *conn)
    .await?;
    let changed = match old {
        Some((w, h)) if w > 0 && h > 0 => {
            let (nw, nh) = (i64::from(facts.width), i64::from(facts.height));
            (w, h) != (nw, nh)
        }
        _ => false,
    };
    if changed {
        // A frame around the piece means nothing on another picture.
        sqlx::query("UPDATE assets SET crop = NULL, crop_by_hand = 0 WHERE id = ?")
            .bind(asset_id)
            .execute(&mut *conn)
            .await?;
        sqlx::query("UPDATE regions SET needs_review = 1 WHERE asset_id = ?")
            .bind(asset_id)
            .execute(&mut *conn)
            .await?;
        sqlx::query("UPDATE assets SET needs_review = 1 WHERE id = ? AND EXISTS (SELECT 1 FROM regions WHERE asset_id = ?)")
            .bind(asset_id)
            .bind(asset_id)
            .execute(&mut *conn)
            .await?;
    }
    fts::reindex(conn, &[asset_id.to_string()]).await?;
    Ok(changed)
}

/// Frame a piece that Plinth found itself, in art that has no frame yet. Not an edit of the
/// user's, so it is not on the undo stack.
pub async fn frame_piece(
    conn: &mut SqliteConnection,
    asset_id: &str,
    rect: NormRect,
) -> StoreResult<()> {
    sqlx::query(
        "UPDATE assets SET crop = ?, updated_at = ?
         WHERE id = ? AND domain = 'art' AND crop IS NULL AND crop_by_hand = 0",
    )
    .bind(serde_json::to_string(&rect)?)
    .bind(now_iso())
    .bind(asset_id)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Keep the asset's sort file name and folder in step with its primary file.
pub async fn refresh_sort_names(conn: &mut SqliteConnection, asset_id: &str) -> StoreResult<()> {
    let rel: Option<String> = sqlx::query_scalar(
        "SELECT rel_path FROM files WHERE asset_id = ? ORDER BY is_primary DESC, status = 'ok' DESC LIMIT 1",
    )
    .bind(asset_id)
    .fetch_optional(&mut *conn)
    .await?;
    if let Some(rel) = rel {
        let (name, folder) = file_and_folder(&rel);
        sqlx::query("UPDATE assets SET sort_file_name = ?, sort_folder = ? WHERE id = ?")
            .bind(name.to_lowercase())
            .bind(folder.to_lowercase())
            .bind(asset_id)
            .execute(&mut *conn)
            .await?;
    }
    Ok(())
}

/// Make exactly one file of the asset primary (the first `ok` one, else any).
pub async fn ensure_primary(conn: &mut SqliteConnection, asset_id: &str) -> StoreResult<()> {
    let has: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM files WHERE asset_id = ? AND is_primary = 1 AND status <> 'missing'",
    )
    .bind(asset_id)
    .fetch_one(&mut *conn)
    .await?;
    if has == 1 {
        return Ok(());
    }
    sqlx::query("UPDATE files SET is_primary = 0 WHERE asset_id = ?")
        .bind(asset_id)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "UPDATE files SET is_primary = 1 WHERE id = (SELECT id FROM files WHERE asset_id = ? ORDER BY status = 'ok' DESC, created_at LIMIT 1)",
    )
    .bind(asset_id)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Test and demo helper: create an asset with one file row under a root, bypassing the scanner.
pub async fn insert_test_asset(
    conn: &mut SqliteConnection,
    root_id: &str,
    rel_path: &str,
    width: u32,
    height: u32,
) -> StoreResult<String> {
    let facts = AssetFacts {
        content_hash: blake_like(rel_path),
        width,
        height,
        orientation: 1,
        format: Some("jpeg".into()),
        ..Default::default()
    };
    let (asset_id, _) = upsert_asset(conn, &facts, rel_path).await?;
    let now = now_iso();
    sqlx::query(
        "INSERT INTO files (id, root_id, rel_path, rel_path_lower, size, mtime, content_hash, status, asset_id, is_primary, first_seen_at, last_seen_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1000, 0, ?, 'ok', ?, 1, ?, ?, ?, ?)",
    )
    .bind(new_id())
    .bind(root_id)
    .bind(rel_path)
    .bind(rel_path.to_lowercase())
    .bind(&facts.content_hash)
    .bind(&asset_id)
    .bind(&now)
    .bind(&now)
    .bind(&now)
    .bind(&now)
    .execute(&mut *conn)
    .await?;
    fts::reindex(conn, std::slice::from_ref(&asset_id)).await?;
    Ok(asset_id)
}

/// Test and demo helper: register a root without touching the file system.
pub async fn insert_test_root(conn: &mut SqliteConnection, path: &str) -> StoreResult<String> {
    let id = new_id();
    let now = now_iso();
    let label = path.rsplit(['\\', '/']).next().unwrap_or(path).to_string();
    sqlx::query("INSERT INTO roots (id, path, path_lower, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(path)
        .bind(path.trim_end_matches('\\').to_lowercase())
        .bind(label)
        .bind(&now)
        .bind(&now)
        .execute(&mut *conn)
        .await?;
    Ok(id)
}

fn blake_like(s: &str) -> String {
    // Not a real content hash: a stable 64-hex string from the path, for tests and demos.
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}{h:016x}{h:016x}{h:016x}")
}
