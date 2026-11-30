//! Database backups in %APPDATA%\Archilog\backups. `VACUUM INTO` writes a consistent copy while
//! the library stays open. Restore replaces the library file while the store is closed.
//! Allowlisted writer (docs/DATA_SAFETY.md): writes only inside Archilog's own folders.

use std::path::{Path, PathBuf};

use serde::Serialize;
use specta::Type;

use crate::{Store, StoreError, StoreResult};

pub const KEEP_LAUNCH_BACKUPS: usize = 30;

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub file_name: String,
    pub path: String,
    pub reason: String,
    pub created_at: String,
    pub bytes: f64,
}

/// Write a backup named `library-<timestamp>-<reason>.db` and return its path.
pub async fn create(store: &Store, dir: &Path, reason: &str) -> StoreResult<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let stamp = chrono::Utc::now().format("%Y%m%d-%H%M%S%.3f");
    let reason: String = reason
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    let path = dir.join(format!("library-{stamp}-{reason}.db"));
    let target = path.to_string_lossy().replace('\'', "''");
    sqlx::query(sqlf!("VACUUM INTO '{target}'"))
        .execute(&store.pool)
        .await?;
    Ok(path)
}

/// List backups, newest first.
pub fn list(dir: &Path) -> StoreResult<Vec<BackupInfo>> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Ok(out);
    };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().to_string();
        let Some(rest) = name
            .strip_prefix("library-")
            .and_then(|r| r.strip_suffix(".db"))
        else {
            continue;
        };
        // rest = YYYYMMDD-HHMMSS.mmm-reason
        let mut parts = rest.splitn(3, '-');
        let (Some(d), Some(t), reason) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        let created_at = format!(
            "{}-{}-{}T{}:{}:{}Z",
            d.get(0..4).unwrap_or(""),
            d.get(4..6).unwrap_or(""),
            d.get(6..8).unwrap_or(""),
            t.get(0..2).unwrap_or(""),
            t.get(2..4).unwrap_or(""),
            t.get(4..).unwrap_or("")
        );
        let bytes = e.metadata().map(|m| m.len() as f64).unwrap_or(0.0);
        out.push(BackupInfo {
            file_name: name.clone(),
            path: e.path().to_string_lossy().to_string(),
            reason: reason.unwrap_or("").to_string(),
            created_at,
            bytes,
        });
    }
    out.sort_by(|a, b| b.file_name.cmp(&a.file_name));
    Ok(out)
}

/// Keep the newest `keep` backups with this reason; delete older ones.
pub fn prune(dir: &Path, reason: &str, keep: usize) -> StoreResult<usize> {
    let mut removed = 0;
    for b in list(dir)?
        .into_iter()
        .filter(|b| b.reason == reason)
        .skip(keep)
    {
        std::fs::remove_file(&b.path)?;
        removed += 1;
    }
    Ok(removed)
}

/// Run `PRAGMA integrity_check`. Ok(()) when the database is sound.
pub async fn integrity_check(store: &Store) -> StoreResult<()> {
    let rows: Vec<String> = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_all(&store.pool)
        .await?;
    if rows.len() == 1 && rows[0] == "ok" {
        Ok(())
    } else {
        Err(StoreError::Invalid(rows.join("; ")))
    }
}

/// Replace the library file with a backup. The store must be closed.
pub fn restore_file(backup: &Path, library: &Path) -> StoreResult<()> {
    let tmp = library.with_extension("db.restoring");
    std::fs::copy(backup, &tmp)?;
    for ext in ["db-wal", "db-shm"] {
        let side = library.with_extension(ext);
        if side.exists() {
            std::fs::remove_file(side)?;
        }
    }
    if library.exists() {
        std::fs::remove_file(library)?;
    }
    std::fs::rename(&tmp, library)?;
    Ok(())
}
