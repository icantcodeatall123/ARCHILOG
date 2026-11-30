//! Backup and restore commands. Writes only inside %APPDATA%\Archilog (allowlisted, see
//! docs/DATA_SAFETY.md). Restore never swaps the database while it is open: it leaves a marker,
//! restarts, and the swap happens before the store opens.

use std::path::Path;

use archilog_store::backup::BackupInfo;
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult};
use crate::paths::AppPaths;
use crate::state::AppState;

const MARKER: &str = "restore-pending.txt";

#[tauri::command]
#[specta::specta]
pub async fn backups(state: State<'_, AppState>) -> AppResult<Vec<BackupInfo>> {
    Ok(archilog_store::backup::list(&state.paths.backups)?)
}

/// Back up now (kept until deleted by hand; launch and bulk backups rotate).
#[tauri::command]
#[specta::specta]
pub async fn create_backup(state: State<'_, AppState>) -> AppResult<BackupInfo> {
    let path = archilog_store::backup::create(&state.store, &state.paths.backups, "manual").await?;
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    archilog_store::backup::list(&state.paths.backups)?
        .into_iter()
        .find(|b| b.file_name == name)
        .ok_or(AppError::Internal {
            message: "backup not listed".into(),
        })
}

/// PRAGMA integrity_check. `None` when the database is sound, else the problems found.
#[tauri::command]
#[specta::specta]
pub async fn integrity_check(state: State<'_, AppState>) -> AppResult<Option<String>> {
    Ok(archilog_store::backup::integrity_check(&state.store)
        .await
        .err()
        .map(|e| e.to_string()))
}

/// Restore a backup: Archilog restarts and replaces the library before opening it. The current
/// library is backed up first ("before-restore").
#[tauri::command]
#[specta::specta]
pub async fn restore_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    file_name: String,
) -> AppResult<()> {
    let known = archilog_store::backup::list(&state.paths.backups)?
        .into_iter()
        .any(|b| b.file_name == file_name);
    if !known || file_name.contains(['/', '\\']) {
        return Err(AppError::NotFound {
            entity: "backup".into(),
            id: file_name,
        });
    }
    archilog_store::backup::create(&state.store, &state.paths.backups, "before-restore").await?;
    std::fs::write(state.paths.data.join(MARKER), &file_name)?;
    tracing::info!(target: "backup", backup = %file_name, "restore scheduled; restarting");
    app.restart();
}

/// Called before the store opens: apply a scheduled restore. Returns the backup's name if one ran.
pub fn apply_pending_restore(paths: &AppPaths) -> Option<String> {
    let marker = paths.data.join(MARKER);
    let name = std::fs::read_to_string(&marker).ok()?.trim().to_string();
    let _ = std::fs::remove_file(&marker);
    if name.is_empty() || name.contains(['/', '\\']) {
        return None;
    }
    let backup = paths.backups.join(&name);
    if !backup.is_file() {
        tracing::error!(target: "backup", "scheduled restore: {name} not found");
        return None;
    }
    match archilog_store::backup::restore_file(&backup, Path::new(&paths.library_db())) {
        Ok(()) => {
            tracing::info!(target: "backup", "restored {name}");
            Some(name)
        }
        Err(e) => {
            tracing::error!(target: "backup", "restore of {name} failed: {e}");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(dir: &Path) -> AppPaths {
        AppPaths {
            data: dir.join("data"),
            backups: dir.join("data").join("backups"),
            logs: dir.join("data").join("logs"),
            cache: dir.join("cache"),
        }
    }

    #[test]
    fn a_scheduled_restore_replaces_the_library_before_it_opens() {
        let dir = tempfile::tempdir().unwrap();
        let p = paths(dir.path());
        p.ensure().unwrap();
        std::fs::write(p.library_db(), b"current").unwrap();
        std::fs::write(
            p.backups.join("library-20260101-000000.000-manual.db"),
            b"backup",
        )
        .unwrap();
        std::fs::write(p.data.join(MARKER), "library-20260101-000000.000-manual.db").unwrap();
        assert_eq!(
            apply_pending_restore(&p).as_deref(),
            Some("library-20260101-000000.000-manual.db")
        );
        assert_eq!(std::fs::read(p.library_db()).unwrap(), b"backup");
        assert!(!p.data.join(MARKER).exists(), "the marker is used once");
        assert_eq!(apply_pending_restore(&p), None);
    }

    #[test]
    fn a_marker_cannot_point_outside_the_backups_folder() {
        let dir = tempfile::tempdir().unwrap();
        let p = paths(dir.path());
        p.ensure().unwrap();
        std::fs::write(p.library_db(), b"current").unwrap();
        std::fs::write(p.data.join(MARKER), "..\\..\\evil.db").unwrap();
        assert_eq!(apply_pending_restore(&p), None);
        assert_eq!(std::fs::read(p.library_db()).unwrap(), b"current");
    }
}
