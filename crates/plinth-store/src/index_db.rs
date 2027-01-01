//! Database access for the indexer: roots, file rows, identity lookups, exclusions, cache
//! entries, jobs. These writes come from scans, not user commands, so they are not undoable.

use plinth_core::ids::{new_id, now_iso};
use plinth_core::model::Domain;
use serde::{Deserialize, Serialize};
use specta::Type;
use sqlx::SqliteConnection;

use crate::util::{json_list, parse_json_list};
use crate::{Store, StoreError, StoreResult};

#[derive(Debug, Clone, Serialize, Deserialize, Type, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RootInfo {
    pub id: String,
    pub path: String,
    pub label: String,
    pub volume_serial: Option<f64>,
    pub status: String,
    pub watch_mode: String,
    pub read_cloud_only: bool,
    pub exclusions: Vec<String>,
    pub file_types: Vec<String>,
    pub last_scan_at: Option<String>,
    /// Photos added one at a time: only these files (names relative to the folder) are in the
    /// library. None means the whole folder.
    pub picks: Option<Vec<String>>,
    /// What new images of this folder start as (D-169).
    pub domain: Domain,
    pub file_count: u32,
    pub missing_count: u32,
    pub cloud_count: u32,
    pub error_count: u32,
}

/// A file row as the scanner needs it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileRow {
    pub id: String,
    pub root_id: String,
    pub rel_path: String,
    pub size: i64,
    pub mtime: i64,
    pub win_file_id: Option<String>,
    pub volume_serial: Option<i64>,
    pub content_hash: Option<String>,
    pub status: String,
    pub asset_id: Option<String>,
}

type FileTuple = (
    String,
    String,
    String,
    i64,
    i64,
    Option<String>,
    Option<i64>,
    Option<String>,
    String,
    Option<String>,
);

fn file_row(t: FileTuple) -> FileRow {
    FileRow {
        id: t.0,
        root_id: t.1,
        rel_path: t.2,
        size: t.3,
        mtime: t.4,
        win_file_id: t.5,
        volume_serial: t.6,
        content_hash: t.7,
        status: t.8,
        asset_id: t.9,
    }
}

const FILE_COLS: &str = "id, root_id, rel_path, size, mtime, win_file_id, volume_serial, content_hash, status, asset_id";

impl Store {
    pub async fn roots(&self) -> StoreResult<Vec<RootInfo>> {
        type R = (
            String,
            String,
            String,
            Option<i64>,
            String,
            String,
            i64,
            String,
            String,
            Option<String>,
            i64,
            i64,
            i64,
            i64,
            Option<String>,
            String,
        );
        let rows: Vec<R> = sqlx::query_as(
            "SELECT r.id, r.path, r.label, r.volume_serial, r.status, r.watch_mode, r.read_cloud_only, r.exclusions, r.file_types, r.last_scan_at,
               (SELECT COUNT(*) FROM files f WHERE f.root_id = r.id),
               (SELECT COUNT(*) FROM files f WHERE f.root_id = r.id AND f.status = 'missing'),
               (SELECT COUNT(*) FROM files f WHERE f.root_id = r.id AND f.status = 'cloud_only'),
               (SELECT COUNT(*) FROM files f WHERE f.root_id = r.id AND f.status IN ('error', 'unsupported')),
               r.picks, r.domain
             FROM roots r ORDER BY r.label",
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| RootInfo {
                id: r.0,
                path: r.1,
                label: r.2,
                volume_serial: r.3.map(|v| v as f64),
                status: r.4,
                watch_mode: r.5,
                read_cloud_only: r.6 != 0,
                exclusions: parse_json_list(&r.7),
                file_types: parse_json_list(&r.8),
                last_scan_at: r.9,
                picks: r.14.as_deref().map(parse_json_list),
                domain: Domain::parse(&r.15).unwrap_or(Domain::Architecture),
                file_count: r.10 as u32,
                missing_count: r.11 as u32,
                cloud_count: r.12 as u32,
                error_count: r.13 as u32,
            })
            .collect())
    }

    pub async fn root(&self, id: &str) -> StoreResult<RootInfo> {
        self.roots()
            .await?
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| StoreError::not_found("folder", id))
    }

    pub async fn add_root(
        &self,
        path: &str,
        label: &str,
        volume_serial: Option<u64>,
        file_types: &[String],
    ) -> StoreResult<String> {
        let id = new_id();
        let now = now_iso();
        sqlx::query("INSERT INTO roots (id, path, path_lower, volume_serial, label, file_types, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(&id)
            .bind(path)
            .bind(normalize_root(path))
            .bind(volume_serial.map(|v| v as i64))
            .bind(label)
            .bind(json_list(file_types))
            .bind(&now)
            .bind(&now)
            .execute(&self.pool)
            .await?;
        Ok(id)
    }

    /// Limit a root to the listed files, or (None) make it a whole folder again.
    pub async fn set_root_picks(&self, id: &str, picks: Option<&[String]>) -> StoreResult<()> {
        sqlx::query("UPDATE roots SET picks = ?, updated_at = ? WHERE id = ?")
            .bind(picks.map(json_list))
            .bind(now_iso())
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Forget "removed from library" for these files of a root (they were added again by hand).
    pub async fn clear_exclusions(&self, root_id: &str, rel_lower: &[String]) -> StoreResult<()> {
        for rel in rel_lower {
            sqlx::query("DELETE FROM exclusions WHERE root_id = ? AND rel_path_lower = ?")
                .bind(root_id)
                .bind(rel)
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }

    /// Move one root's file rows and exact-path exclusions under another root (`prefix` is the
    /// first root's folder relative to the second), then drop the first. Used when a folder is
    /// added that contains a root holding only picked photos: their tags and boxes stay.
    pub async fn absorb_root(&self, from: &str, into: &str, prefix: &str) -> StoreResult<()> {
        // The separator travels inside the bound value, so the SQL needs no escaping.
        let prefix = format!("{}\\", prefix.trim_matches('\\'));
        let lower = prefix.to_lowercase();
        let mut tx = self.write().await?;
        sqlx::query("UPDATE files SET root_id = ?, rel_path = ? || rel_path, rel_path_lower = ? || rel_path_lower, updated_at = ? WHERE root_id = ?")
            .bind(into)
            .bind(&prefix)
            .bind(&lower)
            .bind(now_iso())
            .bind(from)
            .execute(&mut *tx)
            .await?;
        sqlx::query("UPDATE exclusions SET root_id = ?, rel_path_lower = ? || rel_path_lower WHERE root_id = ? AND rel_path_lower IS NOT NULL")
            .bind(into)
            .bind(&lower)
            .bind(from)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM roots WHERE id = ?")
            .bind(from)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Remove a root from the index (files, exclusions, rules cascade). Assets that no longer
    /// have any location are removed with their metadata.
    pub async fn remove_root(&self, id: &str) -> StoreResult<Vec<String>> {
        let mut tx = self.write().await?;
        let assets: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT asset_id FROM files WHERE root_id = ? AND asset_id IS NOT NULL",
        )
        .bind(id)
        .fetch_all(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM roots WHERE id = ?")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        let mut orphaned = Vec::new();
        for a in assets {
            let left: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM files WHERE asset_id = ?")
                .bind(&a)
                .fetch_one(&mut *tx)
                .await?;
            if left == 0 {
                sqlx::query("DELETE FROM assets WHERE id = ?")
                    .bind(&a)
                    .execute(&mut *tx)
                    .await?;
                sqlx::query("DELETE FROM assets_fts WHERE asset_id = ?")
                    .bind(&a)
                    .execute(&mut *tx)
                    .await?;
                orphaned.push(a);
            } else {
                crate::assets::ensure_primary(&mut tx, &a).await?;
            }
        }
        tx.commit().await?;
        Ok(orphaned)
    }

    pub async fn update_root(
        &self,
        id: &str,
        path: Option<&str>,
        watch_mode: Option<&str>,
        read_cloud_only: Option<bool>,
        exclusions: Option<&[String]>,
        file_types: Option<&[String]>,
        label: Option<&str>,
    ) -> StoreResult<()> {
        let now = now_iso();
        if let Some(p) = path {
            sqlx::query("UPDATE roots SET path = ?, path_lower = ?, updated_at = ? WHERE id = ?")
                .bind(p)
                .bind(normalize_root(p))
                .bind(&now)
                .bind(id)
                .execute(&self.pool)
                .await?;
        }
        if let Some(m) = watch_mode {
            sqlx::query("UPDATE roots SET watch_mode = ?, updated_at = ? WHERE id = ?")
                .bind(m)
                .bind(&now)
                .bind(id)
                .execute(&self.pool)
                .await?;
        }
        if let Some(c) = read_cloud_only {
            sqlx::query("UPDATE roots SET read_cloud_only = ?, updated_at = ? WHERE id = ?")
                .bind(i64::from(c))
                .bind(&now)
                .bind(id)
                .execute(&self.pool)
                .await?;
        }
        if let Some(e) = exclusions {
            sqlx::query("UPDATE roots SET exclusions = ?, updated_at = ? WHERE id = ?")
                .bind(json_list(e))
                .bind(&now)
                .bind(id)
                .execute(&self.pool)
                .await?;
        }
        if let Some(t) = file_types {
            sqlx::query("UPDATE roots SET file_types = ?, updated_at = ? WHERE id = ?")
                .bind(json_list(t))
                .bind(&now)
                .bind(id)
                .execute(&self.pool)
                .await?;
        }
        if let Some(l) = label {
            sqlx::query("UPDATE roots SET label = ?, updated_at = ? WHERE id = ?")
                .bind(l)
                .bind(&now)
                .bind(id)
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }

    /// What new images of a folder start as. The images it already has stay where they are.
    pub async fn set_root_domain(&self, id: &str, domain: Domain) -> StoreResult<()> {
        sqlx::query("UPDATE roots SET domain = ?, updated_at = ? WHERE id = ?")
            .bind(domain.as_str())
            .bind(now_iso())
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn set_root_status(&self, id: &str, status: &str) -> StoreResult<bool> {
        let r = sqlx::query("UPDATE roots SET status = ? WHERE id = ? AND status <> ?")
            .bind(status)
            .bind(id)
            .bind(status)
            .execute(&self.pool)
            .await?;
        Ok(r.rows_affected() > 0)
    }

    pub async fn mark_scanned(&self, id: &str) -> StoreResult<()> {
        sqlx::query("UPDATE roots SET last_scan_at = ? WHERE id = ?")
            .bind(now_iso())
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// The size of every file the library knows, each once.
    pub async fn file_sizes(&self) -> StoreResult<std::collections::HashSet<i64>> {
        let sizes: Vec<i64> = sqlx::query_scalar("SELECT DISTINCT size FROM files")
            .fetch_all(&self.pool)
            .await?;
        Ok(sizes.into_iter().collect())
    }

    /// Files under a root, optionally only under a relative folder prefix.
    pub async fn files_under(
        &self,
        root_id: &str,
        prefix_lower: &str,
    ) -> StoreResult<Vec<FileRow>> {
        let rows: Vec<FileTuple> = if prefix_lower.is_empty() {
            sqlx::query_as(sqlf!("SELECT {FILE_COLS} FROM files WHERE root_id = ?"))
                .bind(root_id)
                .fetch_all(&self.pool)
                .await?
        } else {
            sqlx::query_as(sqlf!(
                "SELECT {FILE_COLS} FROM files WHERE root_id = ? AND (rel_path_lower = ? OR rel_path_lower LIKE ? ESCAPE '\\')"
            ))
            .bind(root_id)
            .bind(prefix_lower)
            .bind(format!("{}\\\\%", crate::util::like_escape(prefix_lower)))
            .fetch_all(&self.pool)
            .await?
        };
        Ok(rows.into_iter().map(file_row).collect())
    }

    pub async fn file_by_path(
        &self,
        root_id: &str,
        rel_lower: &str,
    ) -> StoreResult<Option<FileRow>> {
        let r: Option<FileTuple> = sqlx::query_as(sqlf!(
            "SELECT {FILE_COLS} FROM files WHERE root_id = ? AND rel_path_lower = ?"
        ))
        .bind(root_id)
        .bind(rel_lower)
        .fetch_optional(&self.pool)
        .await?;
        Ok(r.map(file_row))
    }

    pub async fn file_by_id(&self, id: &str) -> StoreResult<Option<FileRow>> {
        let r: Option<FileTuple> =
            sqlx::query_as(sqlf!("SELECT {FILE_COLS} FROM files WHERE id = ?"))
                .bind(id)
                .fetch_optional(&self.pool)
                .await?;
        Ok(r.map(file_row))
    }

    /// Exclusions for a root: exact relative paths (lowercase) and globs.
    pub async fn exclusions(&self, root_id: &str) -> StoreResult<(Vec<String>, Vec<String>)> {
        let rows: Vec<(Option<String>, Option<String>)> =
            sqlx::query_as("SELECT rel_path_lower, glob FROM exclusions WHERE root_id = ?")
                .bind(root_id)
                .fetch_all(&self.pool)
                .await?;
        let mut paths = Vec::new();
        let mut globs = Vec::new();
        for (p, g) in rows {
            if let Some(p) = p {
                paths.push(p);
            }
            if let Some(g) = g {
                globs.push(g);
            }
        }
        Ok((paths, globs))
    }

    /// Files whose primary location is missing (the Missing view).
    pub async fn missing_files(&self, limit: u32) -> StoreResult<Vec<FileRow>> {
        let rows: Vec<FileTuple> = sqlx::query_as(sqlf!(
            "SELECT {FILE_COLS} FROM files WHERE status = 'missing' ORDER BY rel_path_lower LIMIT ?"
        ))
        .bind(i64::from(limit))
        .fetch_all(&self.pool)
        .await?;
        Ok(rows.into_iter().map(file_row).collect())
    }

    // ---- cache entries ----------------------------------------------------------------------

    pub async fn cache_lookup(
        &self,
        kind: &str,
        owner_id: &str,
        size: u32,
        padding: u32,
        region_version: i64,
        source_hash: &str,
    ) -> StoreResult<Option<(String, String)>> {
        Ok(sqlx::query_as(
            "SELECT id, path FROM cache_entries WHERE kind = ? AND owner_id = ? AND size = ? AND padding = ? AND region_version = ? AND source_hash = ?",
        )
        .bind(kind)
        .bind(owner_id)
        .bind(i64::from(size))
        .bind(i64::from(padding))
        .bind(region_version)
        .bind(source_hash)
        .fetch_optional(&self.pool)
        .await?)
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn cache_put(
        &self,
        kind: &str,
        owner_id: &str,
        size: u32,
        padding: u32,
        region_version: i64,
        source_hash: &str,
        rel_path: &str,
        bytes: u64,
    ) -> StoreResult<()> {
        let mut conn = self.pool.acquire().await?;
        cache_put(
            &mut conn,
            kind,
            owner_id,
            size,
            padding,
            region_version,
            source_hash,
            rel_path,
            bytes,
        )
        .await
    }

    pub async fn cache_touch(&self, id: &str) -> StoreResult<()> {
        sqlx::query("UPDATE cache_entries SET last_used_at = ? WHERE id = ?")
            .bind(now_iso())
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Least recently used entries beyond `limit_bytes`, removed from the table. Returns their
    /// relative paths for the caller to delete from disk.
    pub async fn cache_evict(&self, limit_bytes: u64) -> StoreResult<Vec<String>> {
        let total: i64 = sqlx::query_scalar("SELECT coalesce(sum(bytes), 0) FROM cache_entries")
            .fetch_one(&self.pool)
            .await?;
        if total as u64 <= limit_bytes {
            return Ok(vec![]);
        }
        let rows: Vec<(String, String, i64)> =
            sqlx::query_as("SELECT id, path, bytes FROM cache_entries ORDER BY last_used_at")
                .fetch_all(&self.pool)
                .await?;
        let mut over = total as u64 - limit_bytes;
        let mut out = Vec::new();
        let mut ids = Vec::new();
        for (id, path, bytes) in rows {
            if over == 0 {
                break;
            }
            over = over.saturating_sub(bytes.max(0) as u64);
            out.push(path);
            ids.push(id);
        }
        for chunk in ids.chunks(500) {
            let sql = format!(
                "DELETE FROM cache_entries WHERE id IN ({})",
                crate::util::placeholders(chunk.len())
            );
            let mut q = sqlx::query(::sqlx::AssertSqlSafe(sql));
            for id in chunk {
                q = q.bind(id);
            }
            q.execute(&self.pool).await?;
        }
        Ok(out)
    }

    pub async fn cache_clear_entries(&self) -> StoreResult<()> {
        sqlx::query("DELETE FROM cache_entries")
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn cache_bytes(&self) -> StoreResult<u64> {
        let total: i64 = sqlx::query_scalar("SELECT coalesce(sum(bytes), 0) FROM cache_entries")
            .fetch_one(&self.pool)
            .await?;
        Ok(total.max(0) as u64)
    }

    /// Resolve the primary readable file of an asset: (absolute path, ext, content hash).
    pub async fn primary_file(&self, asset_id: &str) -> StoreResult<Option<PrimaryFile>> {
        let r: Option<(String, String, String, Option<String>, String, String)> = sqlx::query_as(
            "SELECT f.id, ro.path, f.rel_path, f.content_hash, f.status, ro.status FROM files f JOIN roots ro ON ro.id = f.root_id
             WHERE f.asset_id = ? ORDER BY f.status = 'ok' DESC, ro.status = 'online' DESC, f.is_primary DESC LIMIT 1",
        )
        .bind(asset_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(r.map(
            |(file_id, root, rel, hash, status, root_status)| PrimaryFile {
                file_id,
                path: crate::read::join_path(&root, &rel),
                ext: rel.rsplit('.').next().unwrap_or("").to_ascii_lowercase(),
                content_hash: hash.unwrap_or_default(),
                status,
                root_status,
            },
        ))
    }

    pub async fn asset_hash(&self, asset_id: &str) -> StoreResult<Option<String>> {
        Ok(
            sqlx::query_scalar("SELECT content_hash FROM assets WHERE id = ?")
                .bind(asset_id)
                .fetch_optional(&self.pool)
                .await?,
        )
    }

    /// The frame around the piece of an image, if it has one.
    pub async fn piece_of(
        &self,
        asset_id: &str,
    ) -> StoreResult<Option<plinth_core::geometry::NormRect>> {
        let json: Option<Option<String>> =
            sqlx::query_scalar("SELECT crop FROM assets WHERE id = ?")
                .bind(asset_id)
                .fetch_optional(&self.pool)
                .await?;
        Ok(crate::read::crop_rect(json.flatten().as_deref()))
    }

    /// Of these images, the art nobody has framed yet, by hand or otherwise.
    pub async fn unframed_art(&self, asset_ids: &[String]) -> StoreResult<Vec<String>> {
        Ok(sqlx::query_scalar(
            "SELECT id FROM assets WHERE id IN (SELECT value FROM json_each(?))
             AND domain = 'art' AND crop IS NULL AND crop_by_hand = 0 AND width > 0",
        )
        .bind(serde_json::to_string(asset_ids)?)
        .fetch_all(&self.pool)
        .await?)
    }

    /// See [`crate::assets::frame_piece`].
    pub async fn frame_piece(
        &self,
        asset_id: &str,
        rect: plinth_core::geometry::NormRect,
    ) -> StoreResult<()> {
        let mut tx = self.write().await?;
        crate::assets::frame_piece(&mut tx, asset_id, rect).await?;
        tx.commit().await?;
        Ok(())
    }

    /// Region crop inputs: (asset id, rect, version).
    pub async fn region_for_crop(
        &self,
        region_id: &str,
    ) -> StoreResult<Option<(String, plinth_core::geometry::NormRect, i64)>> {
        let r: Option<(String, f64, f64, f64, f64, i64)> =
            sqlx::query_as("SELECT asset_id, x, y, w, h, version FROM regions WHERE id = ?")
                .bind(region_id)
                .fetch_optional(&self.pool)
                .await?;
        Ok(r.map(|(a, x, y, w, h, v)| (a, plinth_core::geometry::NormRect { x, y, w, h }, v)))
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrimaryFile {
    pub file_id: String,
    pub path: String,
    pub ext: String,
    pub content_hash: String,
    pub status: String,
    pub root_status: String,
}

#[allow(clippy::too_many_arguments)]
pub async fn cache_put(
    conn: &mut SqliteConnection,
    kind: &str,
    owner_id: &str,
    size: u32,
    padding: u32,
    region_version: i64,
    source_hash: &str,
    rel_path: &str,
    bytes: u64,
) -> StoreResult<()> {
    sqlx::query(
        "INSERT INTO cache_entries (id, kind, owner_id, size, source_hash, region_version, padding, path, bytes, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (kind, owner_id, size, padding, region_version, source_hash) DO UPDATE SET path = excluded.path, bytes = excluded.bytes, last_used_at = excluded.last_used_at",
    )
    .bind(new_id())
    .bind(kind)
    .bind(owner_id)
    .bind(i64::from(size))
    .bind(source_hash)
    .bind(region_version)
    .bind(i64::from(padding))
    .bind(rel_path)
    .bind(bytes as i64)
    .bind(now_iso())
    .execute(&mut *conn)
    .await?;
    Ok(())
}

/// Lowercased root path without a trailing separator or a `\\?\` prefix.
pub fn normalize_root(path: &str) -> String {
    let p = path.strip_prefix(r"\\?\").unwrap_or(path);
    let p = p.replace('/', "\\");
    let p = p.trim_end_matches('\\');
    // Keep "d:" as "d:" so joins give "d:\x".
    p.to_lowercase()
}

// ---- Writes used by the scanner, inside its batch transaction -------------------------------

/// Facts about one file on disk.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiskFile {
    pub rel_path: String,
    pub size: i64,
    pub mtime: i64,
    pub attributes: i64,
    pub win_file_id: Option<String>,
    pub volume_serial: Option<i64>,
}

pub async fn insert_file(
    conn: &mut SqliteConnection,
    root_id: &str,
    f: &DiskFile,
    content_hash: Option<&str>,
    status: &str,
    error: Option<&str>,
    asset_id: Option<&str>,
) -> StoreResult<String> {
    let id = new_id();
    let now = now_iso();
    sqlx::query(
        "INSERT INTO files (id, root_id, rel_path, rel_path_lower, size, mtime, win_file_id, volume_serial, attributes, content_hash, status, error_text, asset_id, is_primary, first_seen_at, last_seen_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)",
    )
    .bind(&id)
    .bind(root_id)
    .bind(&f.rel_path)
    .bind(f.rel_path.to_lowercase())
    .bind(f.size)
    .bind(f.mtime)
    .bind(&f.win_file_id)
    .bind(f.volume_serial)
    .bind(f.attributes)
    .bind(content_hash)
    .bind(status)
    .bind(error)
    .bind(asset_id)
    .bind(&now)
    .bind(&now)
    .bind(&now)
    .bind(&now)
    .execute(&mut *conn)
    .await?;
    Ok(id)
}

/// Update an existing file row in place (new facts, new path after a rename, new status).
#[allow(clippy::too_many_arguments)]
pub async fn update_file(
    conn: &mut SqliteConnection,
    file_id: &str,
    root_id: &str,
    f: &DiskFile,
    content_hash: Option<&str>,
    status: &str,
    error: Option<&str>,
    asset_id: Option<&str>,
) -> StoreResult<()> {
    let now = now_iso();
    sqlx::query(
        "UPDATE files SET root_id = ?, rel_path = ?, rel_path_lower = ?, size = ?, mtime = ?, win_file_id = ?, volume_serial = ?, attributes = ?,
           content_hash = ?, status = ?, error_text = ?, asset_id = ?, last_seen_at = ?, updated_at = ? WHERE id = ?",
    )
    .bind(root_id)
    .bind(&f.rel_path)
    .bind(f.rel_path.to_lowercase())
    .bind(f.size)
    .bind(f.mtime)
    .bind(&f.win_file_id)
    .bind(f.volume_serial)
    .bind(f.attributes)
    .bind(content_hash)
    .bind(status)
    .bind(error)
    .bind(asset_id)
    .bind(&now)
    .bind(&now)
    .bind(file_id)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

pub async fn touch_files(conn: &mut SqliteConnection, ids: &[String]) -> StoreResult<()> {
    let now = now_iso();
    for chunk in ids.chunks(500) {
        let sql = format!(
            "UPDATE files SET last_seen_at = ? WHERE id IN ({})",
            crate::util::placeholders(chunk.len())
        );
        let mut q = sqlx::query(::sqlx::AssertSqlSafe(sql)).bind(&now);
        for id in chunk {
            q = q.bind(id);
        }
        q.execute(&mut *conn).await?;
    }
    Ok(())
}

pub async fn mark_missing(conn: &mut SqliteConnection, ids: &[String]) -> StoreResult<Vec<String>> {
    let mut assets = Vec::new();
    let now = now_iso();
    for id in ids {
        let a: Option<Option<String>> = sqlx::query_scalar(
            "UPDATE files SET status = 'missing', updated_at = ? WHERE id = ? AND status <> 'missing' RETURNING asset_id",
        )
        .bind(&now)
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?;
        if let Some(Some(a)) = a
            && !assets.contains(&a)
        {
            assets.push(a);
        }
    }
    Ok(assets)
}

/// A file row elsewhere with the same Windows file ID on the same volume (rename or move).
pub async fn file_by_identity(
    conn: &mut SqliteConnection,
    volume_serial: i64,
    win_file_id: &str,
) -> StoreResult<Option<FileRow>> {
    let r: Option<FileTuple> = sqlx::query_as(sqlf!(
        "SELECT {FILE_COLS} FROM files WHERE volume_serial = ? AND win_file_id = ? LIMIT 1"
    ))
    .bind(volume_serial)
    .bind(win_file_id)
    .fetch_optional(&mut *conn)
    .await?;
    Ok(r.map(file_row))
}

/// Missing file rows whose content hash matches (a delete + create that is really a move).
pub async fn missing_by_hash(
    conn: &mut SqliteConnection,
    hash: &str,
) -> StoreResult<Option<FileRow>> {
    let r: Option<FileTuple> = sqlx::query_as(sqlf!(
        "SELECT {FILE_COLS} FROM files WHERE content_hash = ? AND status = 'missing' LIMIT 1"
    ))
    .bind(hash)
    .fetch_optional(&mut *conn)
    .await?;
    Ok(r.map(file_row))
}

pub async fn asset_by_hash(conn: &mut SqliteConnection, hash: &str) -> StoreResult<Option<String>> {
    Ok(
        sqlx::query_scalar("SELECT id FROM assets WHERE content_hash = ?")
            .bind(hash)
            .fetch_optional(&mut *conn)
            .await?,
    )
}

/// Is this relative path excluded for the root?
pub async fn is_excluded(
    conn: &mut SqliteConnection,
    root_id: &str,
    rel_lower: &str,
) -> StoreResult<bool> {
    let n: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM exclusions WHERE root_id = ? AND rel_path_lower = ?",
    )
    .bind(root_id)
    .bind(rel_lower)
    .fetch_one(&mut *conn)
    .await?;
    Ok(n > 0)
}
