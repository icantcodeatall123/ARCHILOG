//! Relink missing files: pick the file, search a folder by hash, or replace a path prefix.

use std::path::{Path, PathBuf};

use archilog_core::ids::now_iso;
use archilog_store::{Store, StoreError};

use crate::source;
use crate::walk::{self, Filter};

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RelinkReport {
    pub relinked: Vec<String>,
    pub not_found: Vec<String>,
}

/// Which root contains `abs`, and the path relative to it.
async fn locate(store: &Store, abs: &Path) -> Result<Option<(String, String)>, StoreError> {
    let lower = abs.to_string_lossy().to_lowercase().replace('/', "\\");
    for r in store.roots().await? {
        let rl = archilog_store::index_db::normalize_root(&r.path);
        if let Some(rest) = lower.strip_prefix(&format!("{rl}\\")) {
            let rel_len = rest.len();
            let s = abs.to_string_lossy().replace('/', "\\");
            let rel = s[s.len() - rel_len..].to_string();
            return Ok(Some((r.id, rel)));
        }
    }
    Ok(None)
}

async fn point_file(
    store: &Store,
    file_id: &str,
    root_id: &str,
    rel: &str,
    abs: &Path,
) -> Result<(), StoreError> {
    let st = source::stat(abs).ok();
    let ident = source::identity(abs).ok();
    sqlx::query(
        "UPDATE files SET root_id = ?, rel_path = ?, rel_path_lower = ?, status = 'ok', size = coalesce(?, size), mtime = coalesce(?, mtime),
           win_file_id = coalesce(?, win_file_id), volume_serial = coalesce(?, volume_serial), last_seen_at = ?, updated_at = ? WHERE id = ?",
    )
    .bind(root_id)
    .bind(rel)
    .bind(rel.to_lowercase())
    .bind(st.map(|s| s.size as i64))
    .bind(st.map(|s| s.mtime_ms))
    .bind(ident.as_ref().map(|i| i.file_id.clone()))
    .bind(ident.as_ref().map(|i| i.volume_serial as i64))
    .bind(now_iso())
    .bind(now_iso())
    .bind(file_id)
    .execute(&store.pool)
    .await?;
    Ok(())
}

/// Relink one missing file to a file the user picked. The pick must be inside a root and have
/// the same content hash, unless `force` (the user confirmed a different file).
pub async fn relink_to_file(
    store: &Store,
    file_id: &str,
    picked: &Path,
    force: bool,
) -> Result<bool, StoreError> {
    let Some(row) = store.file_by_id(file_id).await? else {
        return Err(StoreError::not_found("file", file_id));
    };
    let Some((root_id, rel)) = locate(store, picked).await? else {
        return Err(StoreError::Invalid(
            "Pick a file inside one of your library folders.".into(),
        ));
    };
    if !force {
        let bytes = source::read_all(picked, false)?;
        if Some(archilog_media::hash::content_hash(&bytes)) != row.content_hash {
            return Ok(false);
        }
    }
    point_file(store, file_id, &root_id, &rel, picked).await?;
    Ok(true)
}

/// Search a folder (inside a root) for files with the hashes of missing files.
pub async fn relink_by_search(
    store: &Store,
    file_ids: &[String],
    folder: &Path,
) -> Result<RelinkReport, StoreError> {
    let mut wanted: std::collections::HashMap<String, Vec<String>> = Default::default();
    for id in file_ids {
        if let Some(r) = store.file_by_id(id).await?
            && let Some(h) = r.content_hash
        {
            wanted.entry(h).or_default().push(r.id);
        }
    }
    let exts: Vec<String> = archilog_media::DEFAULT_EXTENSIONS
        .iter()
        .map(|s| s.to_string())
        .collect();
    let filter = Filter::new(&exts, &[]);
    let folder2 = folder.to_path_buf();
    let found = tokio::task::spawn_blocking(move || {
        let mut errs = vec![];
        walk::walk(&folder2, &folder2, &filter, &mut errs)
    })
    .await
    .map_err(|e| StoreError::Invalid(e.to_string()))?;
    let mut report = RelinkReport::default();
    for f in found {
        if wanted.is_empty() {
            break;
        }
        if f.stat.is_cloud_placeholder() {
            continue;
        }
        let Ok(bytes) = source::read_all(&f.abs, false) else {
            continue;
        };
        let h = archilog_media::hash::content_hash(&bytes);
        if let Some(ids) = wanted.remove(&h)
            && let Some((root_id, rel)) = locate(store, &f.abs).await?
        {
            for id in ids {
                point_file(store, &id, &root_id, &rel, &f.abs).await?;
                report.relinked.push(id);
            }
        }
    }
    report.not_found = wanted.into_values().flatten().collect();
    Ok(report)
}

/// Replace a path prefix for many missing files (`D:\Old\` → `E:\Refs\`). Files whose new path
/// does not exist are left missing.
pub async fn relink_by_prefix(
    store: &Store,
    from: &str,
    to: &str,
) -> Result<RelinkReport, StoreError> {
    let from_l = from.to_lowercase().replace('/', "\\");
    let mut report = RelinkReport::default();
    for row in store.missing_files(u32::MAX).await? {
        let root = store.root(&row.root_id).await?;
        let abs = archilog_store::read::join_path(&root.path, &row.rel_path);
        if !abs.to_lowercase().starts_with(&from_l) {
            continue;
        }
        let new_abs = PathBuf::from(format!("{to}{}", &abs[from.len()..]));
        if source::exists(&new_abs)
            && let Some((root_id, rel)) = locate(store, &new_abs).await?
        {
            point_file(store, &row.id, &root_id, &rel, &new_abs).await?;
            report.relinked.push(row.id);
        } else {
            report.not_found.push(row.id);
        }
    }
    Ok(report)
}
