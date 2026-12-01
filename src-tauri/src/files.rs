//! Commands for folders (roots), jobs, and file actions: Show in Explorer, open with the
//! default app, copy path, copy image, relink, and drops from Explorer.

use std::path::{Path, PathBuf};

use archilog_core::command::{ChangeSet, EntityKind};
use archilog_store::index_db::RootInfo;
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_opener::OpenerExt;

use crate::error::{AppError, AppResult};
use crate::events::{JobProgress, emit_changed};
use crate::state::AppState;

fn svc(state: &AppState) -> AppResult<std::sync::Arc<crate::indexing::IndexService>> {
    state.index.get().ok_or(AppError::Internal {
        message: "indexer is starting".into(),
    })
}

fn root_err(e: archilog_index::roots::RootError) -> AppError {
    AppError::Invalid {
        message: e.to_string(),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn roots(state: State<'_, AppState>) -> AppResult<Vec<RootInfo>> {
    state.dev_delay().await;
    Ok(state.store.roots().await?)
}

/// Add a folder to the library and start scanning it.
#[tauri::command]
#[specta::specta]
pub async fn add_root(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> AppResult<RootInfo> {
    let settings = crate::settings::load(&state.store).await;
    let added =
        archilog_index::roots::add_folder(&state.store, Path::new(&path), &settings.file_types)
            .await
            .map_err(root_err)?;
    let s = svc(&state)?;
    let mut cs = ChangeSet::default();
    // Roots of picked photos inside the new folder were merged into it.
    for old in &added.absorbed {
        s.removed_root(old).await;
        cs.add(EntityKind::Root, old.clone());
    }
    let id = added.id;
    let root = state.store.root(&id).await?;
    if added.widened {
        s.widened_root(&root);
    }
    s.added_root(id.clone()).await;
    cs.add(EntityKind::Root, id);
    if !added.absorbed.is_empty() {
        cs.kind(EntityKind::File);
    }
    emit_changed(&app, cs);
    Ok(root)
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AddFilesResult {
    /// Photos newly added to the library's list.
    pub added: u32,
    /// Photos inside a library folder already (its scan covers them).
    pub covered: u32,
    /// Paths that are not files of a library file type.
    pub skipped: u32,
}

/// Add single photos where they are (nothing is copied). Their folder is not scanned: only the
/// listed files join the library.
#[tauri::command]
#[specta::specta]
pub async fn add_files(
    app: AppHandle,
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> AppResult<AddFilesResult> {
    let settings = crate::settings::load(&state.store).await;
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    let r = archilog_index::roots::add_files(&state.store, &paths, &settings.file_types)
        .await
        .map_err(root_err)?;
    let s = svc(&state)?;
    let mut cs = ChangeSet::default();
    let mut total = 0u32;
    for to in r.roots {
        total += to.paths.len() as u32;
        cs.add(EntityKind::Root, to.root_id.clone());
        s.clone()
            .added_files(to.root_id, to.created, to.paths)
            .await;
    }
    emit_changed(&app, cs);
    Ok(AddFilesResult {
        added: r.added,
        covered: total.saturating_sub(r.added),
        skipped: r.skipped,
    })
}

/// Remove a folder from the library (index only; files are untouched).
#[tauri::command]
#[specta::specta]
pub async fn remove_root(app: AppHandle, state: State<'_, AppState>, id: String) -> AppResult<()> {
    svc(&state)?.removed_root(&id).await;
    let orphaned = state.store.remove_root(&id).await?;
    let mut cs = ChangeSet::default();
    cs.add(EntityKind::Root, id);
    for a in orphaned {
        cs.add(EntityKind::Asset, a);
    }
    cs.kind(EntityKind::File);
    emit_changed(&app, cs);
    // Removing a root can't be undone through the stack; the index can be rebuilt by adding it back.
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn rescan_root(state: State<'_, AppState>, id: String) -> AppResult<()> {
    svc(&state)?.queue_scan(id, "Rescanning");
    Ok(())
}

#[derive(Debug, Clone, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RootPatch {
    pub label: Option<String>,
    /// "events", "polling", or "paused".
    pub watch_mode: Option<String>,
    pub read_cloud_only: Option<bool>,
    pub exclusions: Option<Vec<String>>,
    pub file_types: Option<Vec<String>>,
}

#[tauri::command]
#[specta::specta]
pub async fn update_root(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    patch: RootPatch,
) -> AppResult<RootInfo> {
    if let Some(m) = &patch.watch_mode
        && !matches!(m.as_str(), "events" | "polling" | "paused")
    {
        return Err(AppError::Invalid {
            message: "Unknown watch mode".into(),
        });
    }
    state
        .store
        .update_root(
            &id,
            None,
            patch.watch_mode.as_deref(),
            patch.read_cloud_only,
            patch.exclusions.as_deref(),
            patch.file_types.as_deref(),
            patch.label.as_deref(),
        )
        .await?;
    let root = state.store.root(&id).await?;
    svc(&state)?.restart_watcher(&root);
    let mut cs = ChangeSet::default();
    cs.add(EntityKind::Root, id);
    emit_changed(&app, cs);
    Ok(root)
}

/// The drive letter or path changed: point the root at its new location, then rescan.
#[tauri::command]
#[specta::specta]
pub async fn remap_root(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    path: String,
) -> AppResult<RootInfo> {
    archilog_index::roots::remap_root(&state.store, &id, Path::new(&path))
        .await
        .map_err(root_err)?;
    let s = svc(&state)?;
    let root = state.store.root(&id).await?;
    s.restart_watcher(&root);
    s.queue_scan(id.clone(), "Relinking");
    let mut cs = ChangeSet::default();
    cs.add(EntityKind::Root, id);
    emit_changed(&app, cs);
    Ok(root)
}

#[tauri::command]
#[specta::specta]
pub fn jobs(state: State<'_, AppState>) -> Vec<JobProgress> {
    state.index.get().map(|s| s.job_list()).unwrap_or_default()
}

/// "pause", "resume", or "cancel".
#[tauri::command]
#[specta::specta]
pub fn control_job(state: State<'_, AppState>, id: String, action: String) -> bool {
    state
        .index
        .get()
        .is_some_and(|s| s.control_job(&id, &action))
}

// ---- File actions ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RevealResult {
    /// The file itself was selected in Explorer.
    pub revealed: bool,
    /// The file is gone: the nearest existing parent folder was opened instead.
    pub opened_folder: Option<String>,
    pub path: String,
}

async fn file_path(
    state: &AppState,
    asset_id: &str,
    file_id: Option<&str>,
) -> AppResult<(String, String, String)> {
    let row: Option<(String, String, String, String, String)> = match file_id {
        Some(f) => sqlx::query_as(
            "SELECT ro.path, f.rel_path, f.status, ro.status, ro.label FROM files f JOIN roots ro ON ro.id = f.root_id WHERE f.id = ?",
        )
        .bind(f)
        .fetch_optional(&state.store.pool)
        .await
        .map_err(archilog_store::StoreError::from)?,
        None => sqlx::query_as(
            "SELECT ro.path, f.rel_path, f.status, ro.status, ro.label FROM files f JOIN roots ro ON ro.id = f.root_id
             WHERE f.asset_id = ? ORDER BY f.is_primary DESC, f.status = 'ok' DESC LIMIT 1",
        )
        .bind(asset_id)
        .fetch_optional(&state.store.pool)
        .await
        .map_err(archilog_store::StoreError::from)?,
    };
    let (root, rel, _status, root_status, label) = row.ok_or(AppError::NotFound {
        entity: "file".into(),
        id: asset_id.into(),
    })?;
    if root_status == "offline" {
        return Err(AppError::RootOffline { root: label });
    }
    Ok((archilog_store::read::join_path(&root, &rel), root, label))
}

/// Open Explorer with the file selected. If the file is gone, open its nearest existing parent.
#[tauri::command]
#[specta::specta]
pub async fn reveal_in_explorer(
    app: AppHandle,
    state: State<'_, AppState>,
    asset_id: String,
    file_id: Option<String>,
) -> AppResult<RevealResult> {
    let (path, root, label) = file_path(&state, &asset_id, file_id.as_deref()).await?;
    let p = PathBuf::from(&path);
    if archilog_index::source::exists(&p) {
        app.opener()
            .reveal_item_in_dir(&p)
            .map_err(|e| AppError::Io {
                message: e.to_string(),
            })?;
        return Ok(RevealResult {
            revealed: true,
            opened_folder: None,
            path,
        });
    }
    if !archilog_index::source::exists(Path::new(&root)) {
        return Err(AppError::RootOffline { root: label });
    }
    let mut dir = p.parent().map(Path::to_path_buf);
    while let Some(d) = dir.clone() {
        if archilog_index::source::exists(&d) {
            break;
        }
        dir = d.parent().map(Path::to_path_buf);
    }
    let dir = dir.unwrap_or_else(|| PathBuf::from(&root));
    app.opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::Io {
            message: e.to_string(),
        })?;
    Ok(RevealResult {
        revealed: false,
        opened_folder: Some(dir.display().to_string()),
        path,
    })
}

#[tauri::command]
#[specta::specta]
pub async fn open_with_default_app(
    app: AppHandle,
    state: State<'_, AppState>,
    asset_id: String,
) -> AppResult<()> {
    let (path, _, _) = file_path(&state, &asset_id, None).await?;
    if !archilog_index::source::exists(Path::new(&path)) {
        return Err(AppError::FileMissing { path });
    }
    app.opener()
        .open_path(&path, None::<&str>)
        .map_err(|e| AppError::Io {
            message: e.to_string(),
        })
}

#[tauri::command]
#[specta::specta]
pub async fn copy_file_path(
    app: AppHandle,
    state: State<'_, AppState>,
    asset_id: String,
) -> AppResult<String> {
    let (path, _, _) = file_path(&state, &asset_id, None).await?;
    app.clipboard()
        .write_text(path.clone())
        .map_err(|e| AppError::Internal {
            message: e.to_string(),
        })?;
    Ok(path)
}

/// Copy an image (or a box's crop) to the clipboard as pixels.
#[tauri::command]
#[specta::specta]
pub async fn copy_image(
    app: AppHandle,
    state: State<'_, AppState>,
    asset_id: String,
    region_id: Option<String>,
    padding: Option<f64>,
) -> AppResult<()> {
    let padding = padding
        .filter(|p| p.is_finite())
        .unwrap_or(0.0)
        .clamp(0.0, 0.5);
    let pf = state
        .store
        .primary_file(&asset_id)
        .await?
        .ok_or(AppError::NotFound {
            entity: "file".into(),
            id: asset_id.clone(),
        })?;
    if pf.root_status == "offline" {
        return Err(AppError::RootOffline { root: pf.path });
    }
    let rect = match &region_id {
        Some(r) => Some(
            state
                .store
                .region_for_crop(r)
                .await?
                .ok_or(AppError::NotFound {
                    entity: "box".into(),
                    id: r.clone(),
                })?
                .1,
        ),
        None => None,
    };
    let path = pf.path.clone();
    let ext = pf.ext.clone();
    let (rgba, w, h) =
        tokio::task::spawn_blocking(move || -> Result<(Vec<u8>, u32, u32), String> {
            let bytes = archilog_index::source::read_all(Path::new(&path), false)
                .map_err(|e| e.to_string())?;
            let enc = match rect {
                Some(r) => archilog_media::render_crop(&bytes, &ext, r, padding, 4096, 95),
                None => archilog_media::render_resized(&bytes, &ext, 8192, 95),
            }
            .map_err(|e| e.to_string())?;
            let img = image::load_from_memory(&enc.bytes)
                .map_err(|e| e.to_string())?
                .to_rgba8();
            let (w, h) = img.dimensions();
            Ok((img.into_raw(), w, h))
        })
        .await
        .map_err(|e| AppError::Internal {
            message: e.to_string(),
        })?
        .map_err(|m| AppError::Io { message: m })?;
    let image = tauri::image::Image::new_owned(rgba, w, h);
    app.clipboard()
        .write_image(&image)
        .map_err(|e| AppError::Internal {
            message: e.to_string(),
        })
}

// ---- Missing files and relink ---------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct MissingFile {
    pub file_id: String,
    pub asset_id: Option<String>,
    pub root_label: String,
    pub path: String,
}

#[tauri::command]
#[specta::specta]
pub async fn missing_files(state: State<'_, AppState>) -> AppResult<Vec<MissingFile>> {
    let rows: Vec<(String, Option<String>, String, String, String)> = sqlx::query_as(
        "SELECT f.id, f.asset_id, ro.label, ro.path, f.rel_path FROM files f JOIN roots ro ON ro.id = f.root_id
         WHERE f.status = 'missing' ORDER BY ro.label, f.rel_path_lower LIMIT 5000",
    )
    .fetch_all(&state.store.pool)
    .await
    .map_err(archilog_store::StoreError::from)?;
    Ok(rows
        .into_iter()
        .map(|(file_id, asset_id, root_label, root, rel)| MissingFile {
            file_id,
            asset_id,
            root_label,
            path: archilog_store::read::join_path(&root, &rel),
        })
        .collect())
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct RelinkResult {
    pub relinked: u32,
    pub not_found: u32,
}

/// Relink: `mode` is "file" (pick a file for one missing file), "search" (search a folder by
/// hash), or "prefix" (replace `from` with `to` in every missing path).
#[tauri::command]
#[specta::specta]
pub async fn relink(
    app: AppHandle,
    state: State<'_, AppState>,
    mode: String,
    file_ids: Vec<String>,
    path: Option<String>,
    from: Option<String>,
    to: Option<String>,
) -> AppResult<RelinkResult> {
    use archilog_index::relink;
    let result = match mode.as_str() {
        "file" => {
            let (Some(f), Some(p)) = (file_ids.first(), path) else {
                return Err(AppError::Invalid {
                    message: "Pick a file".into(),
                });
            };
            let ok = relink::relink_to_file(&state.store, f, Path::new(&p), false).await?;
            if !ok {
                return Err(AppError::Invalid {
                    message: "That file has different content. Pick the same image.".into(),
                });
            }
            RelinkResult {
                relinked: 1,
                not_found: 0,
            }
        }
        "search" => {
            let p = path.ok_or(AppError::Invalid {
                message: "Pick a folder".into(),
            })?;
            let r = relink::relink_by_search(&state.store, &file_ids, Path::new(&p)).await?;
            RelinkResult {
                relinked: r.relinked.len() as u32,
                not_found: r.not_found.len() as u32,
            }
        }
        "prefix" => {
            let (Some(from), Some(to)) = (from, to) else {
                return Err(AppError::Invalid {
                    message: "Enter both paths".into(),
                });
            };
            let r = relink::relink_by_prefix(&state.store, &from, &to).await?;
            RelinkResult {
                relinked: r.relinked.len() as u32,
                not_found: r.not_found.len() as u32,
            }
        }
        _ => {
            return Err(AppError::Invalid {
                message: "Unknown relink mode".into(),
            });
        }
    };
    let mut cs = ChangeSet::default();
    cs.kind(EntityKind::File);
    cs.kind(EntityKind::Asset);
    emit_changed(&app, cs);
    Ok(result)
}

// ---- Drops from Explorer --------------------------------------------------------------------

#[derive(Debug, Clone, Default, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DropResult {
    /// Assets already in the library: select them in the grid.
    pub asset_ids: Vec<String>,
    /// Folders outside every library folder: offer to add them.
    pub new_folders: Vec<String>,
    /// Single photos not in the library yet: add them with `add_files`.
    pub new_files: Vec<String>,
    /// Files that are not of a library file type.
    pub skipped: u32,
}

/// Sort dropped paths: what is in the library already, which folders are new, and which single
/// photos are new. Nothing is added here.
#[tauri::command]
#[specta::specta]
pub async fn classify_drop(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> AppResult<DropResult> {
    let roots = state.store.roots().await?;
    let settings = crate::settings::load(&state.store).await;
    let types: Vec<String> = if settings.file_types.is_empty() {
        archilog_media::DEFAULT_EXTENSIONS
            .iter()
            .map(|e| e.to_string())
            .collect()
    } else {
        settings.file_types.clone()
    };
    let mut out = DropResult::default();
    for p in paths {
        let lower = p
            .to_lowercase()
            .replace('/', "\\")
            .trim_end_matches('\\')
            .to_string();
        let is_dir = archilog_index::source::stat(Path::new(&p)).is_ok_and(|s| s.is_dir);
        // The whole folder of the library that holds this path, if any.
        let whole = roots.iter().find(|r| {
            let rl = archilog_store::index_db::normalize_root(&r.path);
            r.picks.is_none() && (lower == rl || lower.starts_with(&format!("{rl}\\")))
        });
        // Or the root of picked photos whose folder is this file's folder.
        let picked = roots.iter().find(|r| {
            let rl = archilog_store::index_db::normalize_root(&r.path);
            r.picks.is_some()
                && !is_dir
                && lower
                    .rsplit_once('\\')
                    .is_some_and(|(folder, _)| folder == rl)
        });
        let ids: Vec<String> = match whole.or(picked) {
            Some(r) => {
                let rl = archilog_store::index_db::normalize_root(&r.path);
                let rel = lower
                    .strip_prefix(&rl)
                    .unwrap_or("")
                    .trim_start_matches('\\')
                    .to_string();
                if rel.is_empty() {
                    sqlx::query_scalar("SELECT DISTINCT asset_id FROM files WHERE root_id = ? AND asset_id IS NOT NULL LIMIT 10000")
                        .bind(&r.id)
                        .fetch_all(&state.store.pool)
                        .await
                        .map_err(archilog_store::StoreError::from)?
                } else {
                    sqlx::query_scalar(
                        "SELECT DISTINCT asset_id FROM files WHERE root_id = ? AND asset_id IS NOT NULL AND (rel_path_lower = ? OR rel_path_lower LIKE ? ESCAPE '\\') LIMIT 10000",
                    )
                    .bind(&r.id)
                    .bind(&rel)
                    .bind(format!("{}\\\\%", archilog_store::util::like_escape(&rel)))
                    .fetch_all(&state.store.pool)
                    .await
                    .map_err(archilog_store::StoreError::from)?
                }
            }
            None => vec![],
        };
        if !ids.is_empty() || (whole.is_some() && is_dir) {
            out.asset_ids.extend(ids);
        } else if is_dir {
            if !out.new_folders.contains(&p) {
                out.new_folders.push(p);
            }
        } else if lower
            .rsplit_once('.')
            .is_some_and(|(_, ext)| types.iter().any(|t| t.trim_start_matches('.') == ext))
        {
            // A photo not in the library yet (also one inside a library folder that the scan
            // has not reached, or that was removed from the library before).
            out.new_files.push(p);
        } else {
            out.skipped += 1;
        }
    }
    out.asset_ids.sort();
    out.asset_ids.dedup();
    Ok(out)
}
