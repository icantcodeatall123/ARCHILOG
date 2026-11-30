//! Cache housekeeping for %LOCALAPPDATA%\Archilog\cache (allowlisted writer). Thumbnails,
//! previews, and crops are rebuilt from the originals when needed, so clearing is always safe.

use std::path::Path;

use serde::Serialize;
use specta::Type;
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CacheInfo {
    pub bytes: f64,
    pub entries: u32,
    pub limit_gb: f32,
    pub folder: String,
}

fn service(state: &AppState) -> AppResult<std::sync::Arc<crate::indexing::IndexService>> {
    state.index.get().ok_or(AppError::Internal {
        message: "indexer is starting".into(),
    })
}

#[tauri::command]
#[specta::specta]
pub async fn cache_info(state: State<'_, AppState>) -> AppResult<CacheInfo> {
    let (bytes, entries): (i64, i64) =
        sqlx::query_as("SELECT coalesce(sum(bytes), 0), COUNT(*) FROM cache_entries")
            .fetch_one(&state.store.pool)
            .await
            .map_err(archilog_store::StoreError::from)?;
    Ok(CacheInfo {
        bytes: bytes.max(0) as f64,
        entries: entries.max(0) as u32,
        limit_gb: crate::settings::load(&state.store).await.cache_limit_gb,
        folder: state.paths.cache.to_string_lossy().to_string(),
    })
}

/// Delete every cached file and its index row.
#[tauri::command]
#[specta::specta]
pub async fn clear_cache(state: State<'_, AppState>) -> AppResult<()> {
    let svc = service(&state)?;
    let cache = svc.cache.clone();
    tokio::task::spawn_blocking(move || cache.clear())
        .await
        .map_err(|e| AppError::Internal {
            message: e.to_string(),
        })?
        .map_err(|e| AppError::Io {
            message: e.to_string(),
        })?;
    sqlx::query("DELETE FROM cache_entries")
        .execute(&state.store.pool)
        .await
        .map_err(archilog_store::StoreError::from)?;
    tracing::info!(target: "cache", "cache cleared");
    Ok(())
}

/// Remove the least recently used entries until the cache is under its limit. Returns how many.
#[tauri::command]
#[specta::specta]
pub async fn trim_cache(state: State<'_, AppState>) -> AppResult<u32> {
    let limit = (crate::settings::load(&state.store)
        .await
        .cache_limit_gb
        .max(0.1) as f64
        * 1024.0
        * 1024.0
        * 1024.0) as i64;
    let rows: Vec<(String, String, i64)> =
        sqlx::query_as("SELECT id, path, bytes FROM cache_entries ORDER BY last_used_at")
            .fetch_all(&state.store.pool)
            .await
            .map_err(archilog_store::StoreError::from)?;
    let mut total: i64 = rows.iter().map(|r| r.2).sum();
    if total <= limit {
        return Ok(0);
    }
    let svc = service(&state)?;
    let mut removed = 0u32;
    for (id, path, bytes) in rows {
        if total <= limit {
            break;
        }
        if svc.cache.remove(Path::new(&path)).is_ok() {
            sqlx::query("DELETE FROM cache_entries WHERE id = ?")
                .bind(&id)
                .execute(&state.store.pool)
                .await
                .map_err(archilog_store::StoreError::from)?;
            total -= bytes;
            removed += 1;
        }
    }
    tracing::info!(target: "cache", removed, "cache trimmed");
    Ok(removed)
}
