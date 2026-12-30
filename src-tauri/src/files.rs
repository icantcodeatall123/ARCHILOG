//! Commands for folders (roots), jobs, and file actions: Show in Explorer, open with the
//! default app, copy path, copy image, relink, and drops from Explorer.

use std::path::{Path, PathBuf};

use archilog_core::command::{ChangeSet, Command, EntityKind, RuleActions};
use archilog_core::model::Domain;
use archilog_store::index_db::RootInfo;
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_opener::OpenerExt;

use crate::error::{AppError, AppResult};
use crate::events::{JobProgress, emit_changed};
use crate::indexing::IntakeApply;
use crate::state::AppState;

pub(crate) fn svc(state: &AppState) -> AppResult<std::sync::Arc<crate::indexing::IndexService>> {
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
    /// What new images in this folder are (D-168). Images already read keep what they are.
    pub domain: Option<Domain>,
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
    if let Some(domain) = patch.domain {
        state.store.set_root_domain(&id, domain).await?;
    }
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
pub async fn control_job(
    state: State<'_, AppState>,
    id: String,
    action: String,
) -> AppResult<bool> {
    let Some(svc) = state.index.get() else {
        return Ok(false);
    };
    Ok(match svc.identifier() {
        Some(i) if id == crate::identify::JOB_ID => i.control(&action).await,
        _ => svc.control_job(&id, &action),
    })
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
                    entity: "snip".into(),
                    id: r.clone(),
                })?
                .1,
        ),
        // What the library shows of the image: the piece, when it is framed to one.
        None => state.store.piece_of(&asset_id).await?,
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

// ---- Adding to the library: preview, then add ------------------------------------------------

/// Folders stop being counted here; the dialog shows "20,000+".
const COUNT_CAP: u32 = 20_000;

/// One thing the Add dialog can add: a folder, or the photos picked from one folder.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct IntakeItem {
    /// "folder" or "photos".
    pub kind: String,
    /// The folder (for photos: the folder they are in).
    pub path: String,
    pub label: String,
    /// Photos: the files to add. Folders: empty.
    pub files: Vec<String>,
    /// Images that will join the library (folders: counted on disk, up to a cap).
    pub count: u32,
    /// The count stopped at the cap.
    pub capped: bool,
    /// "new", "widen" (the folder holds picked photos and will cover everything in it),
    /// "inLibrary" (already covered), or "blocked" (contains a library folder).
    pub state: String,
    /// The library folder involved in "inLibrary" and "blocked".
    pub note: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct IntakePreview {
    pub items: Vec<IntakeItem>,
    /// Images already in the library among what was given: select them in the grid.
    pub asset_ids: Vec<String>,
    /// How many of the given photos are already in the library.
    pub known: u32,
    /// Files that are not of a library file type.
    pub skipped: u32,
}

fn file_types_of(settings: &crate::settings::AppSettings) -> Vec<String> {
    if settings.file_types.is_empty() {
        archilog_media::DEFAULT_EXTENSIONS
            .iter()
            .map(|e| e.to_string())
            .collect()
    } else {
        settings.file_types.clone()
    }
}

fn norm(p: &str) -> String {
    archilog_store::index_db::normalize_root(p)
}

fn name_of(path: &str) -> String {
    let trimmed = path.trim_end_matches(['\\', '/']);
    Path::new(trimmed)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| trimmed.to_string())
}

/// Look at dropped or chosen paths and say what adding them would do. Nothing is added here, and
/// no file is opened: folders are counted from directory listings.
#[tauri::command]
#[specta::specta]
pub async fn intake_preview(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> AppResult<IntakePreview> {
    let roots = state.store.roots().await?;
    let settings = crate::settings::load(&state.store).await;
    let types = file_types_of(&settings);
    let mut out = IntakePreview::default();
    // Photos grouped by their folder, in the order given.
    let mut groups: Vec<(String, String, Vec<String>)> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for p in paths {
        let lower = norm(&p);
        if !seen.insert(lower.clone()) {
            continue;
        }
        let is_dir = archilog_index::source::stat(Path::new(&p)).is_ok_and(|s| s.is_dir);
        // The whole folder of the library that holds this path, if any.
        let whole = roots.iter().find(|r| {
            let rl = norm(&r.path);
            r.picks.is_none() && (lower == rl || lower.starts_with(&format!("{rl}\\")))
        });
        if is_dir {
            let (state_name, note) = if let Some(r) = whole {
                ("inLibrary", Some(r.path.clone()))
            } else if roots
                .iter()
                .any(|r| r.picks.is_some() && norm(&r.path) == lower)
            {
                ("widen", None)
            } else if let Some(r) = roots
                .iter()
                .find(|r| r.picks.is_none() && norm(&r.path).starts_with(&format!("{lower}\\")))
            {
                ("blocked", Some(r.path.clone()))
            } else {
                ("new", None)
            };
            if let Some(r) = whole {
                out.asset_ids
                    .extend(assets_under(&state, &r.id, &norm(&r.path), &lower).await?);
            }
            let (count, capped) = if matches!(state_name, "new" | "widen") {
                let filter = archilog_index::walk::Filter::new(&types, &[]);
                let dir = PathBuf::from(&p);
                tokio::task::spawn_blocking(move || {
                    archilog_index::walk::count(&dir, &filter, COUNT_CAP)
                })
                .await
                .unwrap_or((0, false))
            } else {
                (0, false)
            };
            out.items.push(IntakeItem {
                kind: "folder".into(),
                label: name_of(&p),
                path: p,
                files: vec![],
                count,
                capped,
                state: state_name.into(),
                note,
            });
            continue;
        }
        // A file: is it in the library already (in a whole folder, or picked from its own)?
        let picked = roots.iter().find(|r| {
            r.picks.is_some()
                && lower
                    .rsplit_once('\\')
                    .is_some_and(|(folder, _)| folder == norm(&r.path))
        });
        let mut known = false;
        if let Some(r) = whole.or(picked) {
            let ids = assets_under(&state, &r.id, &norm(&r.path), &lower).await?;
            known = !ids.is_empty();
            out.asset_ids.extend(ids);
        }
        if known {
            out.known += 1;
        } else if lower
            .rsplit_once('.')
            .is_some_and(|(_, ext)| types.iter().any(|t| t.trim_start_matches('.') == ext))
        {
            let folder = Path::new(&p)
                .parent()
                .map(|f| f.display().to_string())
                .unwrap_or_default();
            let key = norm(&folder);
            match groups.iter_mut().find(|g| g.0 == key) {
                Some(g) => g.2.push(p),
                None => groups.push((key, folder, vec![p])),
            }
        } else {
            out.skipped += 1;
        }
    }
    for (_, folder, files) in groups {
        out.items.push(IntakeItem {
            kind: "photos".into(),
            label: name_of(&folder),
            path: folder,
            count: files.len() as u32,
            capped: false,
            files,
            state: "new".into(),
            note: None,
        });
    }
    out.asset_ids.sort();
    out.asset_ids.dedup();
    Ok(out)
}

/// Assets of a root at `lower` (a file or a folder inside it; both normalized).
async fn assets_under(
    state: &AppState,
    root_id: &str,
    root_lower: &str,
    lower: &str,
) -> AppResult<Vec<String>> {
    let rel = lower
        .strip_prefix(root_lower)
        .unwrap_or("")
        .trim_start_matches('\\')
        .to_string();
    let ids: Vec<String> = if rel.is_empty() {
        sqlx::query_scalar("SELECT DISTINCT asset_id FROM files WHERE root_id = ? AND asset_id IS NOT NULL LIMIT 10000")
            .bind(root_id)
            .fetch_all(&state.store.pool)
            .await
            .map_err(archilog_store::StoreError::from)?
    } else {
        sqlx::query_scalar(
            "SELECT DISTINCT asset_id FROM files WHERE root_id = ? AND asset_id IS NOT NULL AND (rel_path_lower = ? OR rel_path_lower LIKE ? ESCAPE '\\') LIMIT 10000",
        )
        .bind(root_id)
        .bind(&rel)
        .bind(format!("{}\\\\%", archilog_store::util::like_escape(&rel)))
        .fetch_all(&state.store.pool)
        .await
        .map_err(archilog_store::StoreError::from)?
    };
    Ok(ids)
}

/// What to set on everything added in one go.
#[derive(Debug, Clone, Default, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct IntakeFiling {
    pub project_id: Option<String>,
    #[serde(default)]
    pub tag_ids: Vec<String>,
    /// Art or architecture; None leaves it to the folder.
    #[serde(default)]
    pub domain: Option<Domain>,
}

#[derive(Debug, Clone, Default, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct IntakeResult {
    /// Folders added (or widened).
    pub folders: u32,
    /// Photos handed to the indexer.
    pub photos: u32,
    /// Folders that could not be added, with the reason.
    pub errors: Vec<String>,
}

/// Add folders and single photos where they are (nothing is copied). A building and tags can be
/// set on everything added: for a folder as a folder rule, so images that arrive later get them
/// too; for photos once they have been read.
#[tauri::command]
#[specta::specta]
pub async fn intake_add(
    app: AppHandle,
    state: State<'_, AppState>,
    folders: Vec<String>,
    files: Vec<String>,
    filing: IntakeFiling,
) -> AppResult<IntakeResult> {
    let settings = crate::settings::load(&state.store).await;
    let s = svc(&state)?;
    let apply = IntakeApply {
        project_id: filing.project_id,
        tag_ids: filing.tag_ids,
        domain: filing.domain,
    };
    let mut out = IntakeResult::default();
    let mut cs = ChangeSet::default();

    for path in folders {
        let added = match archilog_index::roots::add_folder(
            &state.store,
            Path::new(&path),
            &settings.file_types,
        )
        .await
        {
            Ok(a) => a,
            Err(e) => {
                out.errors.push(e.to_string());
                continue;
            }
        };
        for old in &added.absorbed {
            s.removed_root(old).await;
            cs.add(EntityKind::Root, old.clone());
            cs.kind(EntityKind::File);
        }
        if let Some(domain) = apply.domain {
            state.store.set_root_domain(&added.id, domain).await?;
        }
        if apply.project_id.is_some() || !apply.tag_ids.is_empty() {
            // The rule goes in before the scan starts, so the first images already get it.
            let rule = state
                .store
                .execute(&Command::CreateFolderRule {
                    root_id: added.id.clone(),
                    path_glob: "**".into(),
                    actions: RuleActions {
                        project_id: apply.project_id.clone(),
                        tag_ids: apply.tag_ids.clone(),
                        credits: vec![],
                    },
                })
                .await?;
            cs.merge(rule.changes);
            // A widened folder already has images: they get it now.
            if added.widened
                && let Some(rule_id) = rule.created.first()
            {
                let applied = state
                    .store
                    .execute(&Command::ApplyFolderRule {
                        rule_id: rule_id.clone(),
                    })
                    .await?;
                cs.merge(applied.changes);
            }
        }
        if added.widened
            && let Ok(root) = state.store.root(&added.id).await
        {
            s.widened_root(&root);
        }
        s.clone().added_root(added.id.clone()).await;
        cs.add(EntityKind::Root, added.id);
        out.folders += 1;
    }

    if !files.is_empty() {
        let paths: Vec<PathBuf> = files.into_iter().map(PathBuf::from).collect();
        let r = archilog_index::roots::add_files(&state.store, &paths, &settings.file_types)
            .await
            .map_err(root_err)?;
        s.refresh_roots().await;
        for to in r.roots {
            out.photos += to.paths.len() as u32;
            cs.add(EntityKind::Root, to.root_id.clone());
            s.clone().queue_intake(to.root_id, to.paths, apply.clone());
        }
    }
    emit_changed(&app, cs);
    Ok(out)
}
