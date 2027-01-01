//! Exports. Writes only to a file the user picked in a save dialog shown by this module, and
//! never inside a library root (Plinth never writes into roots; docs/DATA_SAFETY.md).

use std::path::{Path, PathBuf};

use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::error::{AppError, AppResult};
use crate::premium::{Feature, Premium};
use crate::state::AppState;

/// Largest long edge of an exported snip (never upscaled).
const SNIP_LONG_EDGE: u32 = 16_384;

/// Normalized, case-folded path for comparisons (`\\?\` prefix removed, no trailing slash).
fn norm(p: &Path) -> String {
    let p = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let s = p.to_string_lossy().replace('/', "\\");
    let s = s
        .strip_prefix(r"\\?\UNC\")
        .map(|r| format!(r"\\{r}"))
        .unwrap_or(s);
    let s = s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s);
    s.trim_end_matches('\\').to_lowercase()
}

/// True when `target` is a root or inside one.
pub fn inside_any_root(target: &Path, roots: &[String]) -> bool {
    let dir = target.parent().unwrap_or(target);
    let t = norm(dir);
    roots.iter().any(|r| {
        let r = norm(Path::new(r));
        !r.is_empty() && (t == r || t.starts_with(&format!("{r}\\")))
    })
}

/// Shows a save dialog. `None` when the user cancels.
async fn pick_target(
    app: &AppHandle,
    file_name: &str,
    filter: (&str, &[&str]),
) -> AppResult<Option<PathBuf>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(file_name)
        .add_filter(filter.0, filter.1)
        .save_file(move |p| {
            let _ = tx.send(p);
        });
    let picked = rx.await.map_err(|e| AppError::Internal {
        message: e.to_string(),
    })?;
    Ok(picked.and_then(|p| p.into_path().ok()))
}

/// Refuses targets inside a library root, then writes the bytes.
async fn write_target(state: &AppState, target: &Path, bytes: Vec<u8>) -> AppResult<()> {
    let roots: Vec<String> = state
        .store
        .roots()
        .await?
        .into_iter()
        .map(|r| r.path)
        .collect();
    if inside_any_root(target, &roots) {
        return Err(AppError::Invalid {
            message: "insideRoot".into(),
        });
    }
    let target = target.to_path_buf();
    tokio::task::spawn_blocking(move || std::fs::write(&target, bytes))
        .await
        .map_err(|e| AppError::Internal {
            message: e.to_string(),
        })??;
    Ok(())
}

fn safe_file_stem(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let t = cleaned.trim().trim_end_matches('.').to_string();
    if t.is_empty() { "snip".into() } else { t }
}

/// Export a box as a lossless PNG at full resolution, with the given crop padding.
/// Returns the written path, or `None` when the dialog was cancelled.
#[tauri::command]
#[specta::specta]
pub async fn export_snip(
    app: AppHandle,
    state: State<'_, AppState>,
    region_id: String,
    padding: f64,
    name: Option<String>,
) -> AppResult<Option<String>> {
    let (asset_id, rect, _) =
        state
            .store
            .region_for_crop(&region_id)
            .await?
            .ok_or(AppError::NotFound {
                entity: "snip".into(),
                id: region_id.clone(),
            })?;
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
    let stem = Path::new(&pf.path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let base = match name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(n) => format!("{stem} - {n}"),
        None => format!("{stem} - snip"),
    };
    let file_name = format!("{}.png", safe_file_stem(&base));
    let Some(target) = pick_target(&app, &file_name, ("PNG image", &["png"])).await? else {
        return Ok(None);
    };
    let padding = if padding.is_finite() {
        padding.clamp(0.0, 0.5)
    } else {
        0.0
    };
    let path = pf.path.clone();
    let ext = pf.ext.clone();
    let png = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
        let bytes =
            plinth_index::source::read_all(Path::new(&path), false).map_err(|e| e.to_string())?;
        plinth_media::render_crop_png(&bytes, &ext, rect, padding, SNIP_LONG_EDGE)
            .map(|e| e.bytes)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| AppError::Internal {
        message: e.to_string(),
    })?
    .map_err(|m| AppError::Io { message: m })?;
    write_target(&state, &target, png).await?;
    tracing::info!(target: "export", "snip exported");
    Ok(Some(target.to_string_lossy().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_targets_in_roots() {
        let roots = vec![r"C:\Photos\Architecture".to_string()];
        assert!(inside_any_root(
            Path::new(r"C:\Photos\Architecture\a.png"),
            &roots
        ));
        assert!(inside_any_root(
            Path::new(r"c:\photos\architecture\sub\a.png"),
            &roots
        ));
        assert!(!inside_any_root(
            Path::new(r"C:\Photos\Architecture2\a.png"),
            &roots
        ));
        assert!(!inside_any_root(Path::new(r"C:\Exports\a.png"), &roots));
    }

    #[test]
    fn file_names_are_safe() {
        assert_eq!(safe_file_stem("IMG_1 - Door: west?"), "IMG_1 - Door_ west_");
        assert_eq!(safe_file_stem("  ..."), "snip");
    }
}

// ---- Collection export ------------------------------------------------------------------------

#[derive(Debug, Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ExportReport {
    pub folder: String,
    pub written: u32,
    pub failed: u32,
}

/// Shows a folder dialog. `None` when the user cancels.
async fn pick_folder(app: &AppHandle) -> AppResult<Option<PathBuf>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_folder(move |p| {
        let _ = tx.send(p);
    });
    let picked = rx.await.map_err(|e| AppError::Internal {
        message: e.to_string(),
    })?;
    Ok(picked.and_then(|p| p.into_path().ok()))
}

fn csv_field(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

/// A folder name that doesn't exist yet: "Name", "Name (2)", …
fn free_dir(parent: &Path, name: &str) -> PathBuf {
    let base = safe_file_stem(name);
    let mut p = parent.join(&base);
    let mut n = 2;
    while p.exists() {
        p = parent.join(format!("{base} ({n})"));
        n += 1;
    }
    p
}

/// Export a collection to a new folder (picked in a dialog, never inside a library root):
/// originals are copied byte for byte, snips are rendered as PNG, and `collection.csv` lists
/// every item with its building, architects, tags, and note.
#[tauri::command]
#[specta::specta]
pub async fn export_collection(
    app: AppHandle,
    state: State<'_, AppState>,
    premium: State<'_, Premium>,
    collection_id: String,
    padding: f64,
) -> AppResult<Option<ExportReport>> {
    premium.require(Feature::Present)?;
    let view = state.store.collection(&collection_id, padding).await?;
    let (result, notes) = if view.info.kind == "smart" {
        let req = plinth_store::search::SearchRequest {
            query: view.info.query.clone().unwrap_or_default(),
            padding,
            ..Default::default()
        };
        let r = state.store.search(&req).await?;
        let n = r.ids.len();
        (r, vec![None; n])
    } else {
        (view.result.clone(), view.notes.clone())
    };
    let Some(parent) = pick_folder(&app).await? else {
        return Ok(None);
    };
    let roots: Vec<String> = state
        .store
        .roots()
        .await?
        .into_iter()
        .map(|r| r.path)
        .collect();
    let dir = free_dir(&parent, &view.info.name);
    if inside_any_root(&dir.join("x"), &roots) {
        return Err(AppError::Invalid {
            message: "insideRoot".into(),
        });
    }
    std::fs::create_dir_all(&dir)?;
    let padding = if padding.is_finite() {
        padding.clamp(0.0, 0.5)
    } else {
        0.0
    };

    let width = result.ids.len().to_string().len().max(3);
    let mut csv = String::from(
        "\u{feff}number,file,kind,title,building,architects,city,country,year,element,tags,note,source\r\n",
    );
    let (mut written, mut failed) = (0u32, 0u32);
    let mut items: std::collections::HashMap<String, plinth_store::read::ViewerItem> =
        Default::default();
    let kinds: Vec<char> = result.kinds.chars().collect();
    for (i, id) in result.ids.iter().enumerate() {
        let asset_id = &result.asset_ids[i];
        let is_snip = kinds.get(i) == Some(&'r');
        if !items.contains_key(asset_id) {
            match state.store.viewer_item(asset_id).await {
                Ok(it) => {
                    items.insert(asset_id.clone(), it);
                }
                Err(_) => {
                    failed += 1;
                    continue;
                }
            }
        }
        let item = &items[asset_id];
        let Some(loc) = item
            .locations
            .iter()
            .find(|l| l.is_primary && l.status == "ok")
            .or_else(|| item.locations.iter().find(|l| l.status == "ok"))
        else {
            failed += 1;
            continue;
        };
        let number = format!("{:0width$}", i + 1);
        let src = PathBuf::from(&loc.path);
        let stem = src
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        let ext = src
            .extension()
            .map(|e| e.to_string_lossy().to_string())
            .unwrap_or_default();
        let region = if is_snip {
            item.regions.iter().find(|r| &r.id == id)
        } else {
            None
        };
        let element = region
            .and_then(|r| {
                r.tags
                    .iter()
                    .find(|t| t.facet_key == "elements")
                    .map(|t| t.name.clone())
                    .or_else(|| r.label.clone())
            })
            .unwrap_or_default();
        let out_name = if region.is_some() {
            let what = if element.is_empty() { "snip" } else { &element };
            format!(
                "{number} - {}.png",
                safe_file_stem(&format!("{stem} - {what}"))
            )
        } else {
            format!("{number} - {}.{ext}", safe_file_stem(&stem))
        };
        let target = dir.join(&out_name);
        let rect = region.map(|r| r.rect);
        let ext_lower = ext.to_lowercase();
        let rendered = tokio::task::spawn_blocking(move || -> Result<Vec<u8>, String> {
            let bytes = plinth_index::source::read_all(&src, false).map_err(|e| e.to_string())?;
            match rect {
                Some(r) => {
                    plinth_media::render_crop_png(&bytes, &ext_lower, r, padding, SNIP_LONG_EDGE)
                        .map(|e| e.bytes)
                        .map_err(|e| e.to_string())
                }
                // Originals are copied as they are, never re-encoded.
                None => Ok(bytes),
            }
        })
        .await
        .map_err(|e| AppError::Internal {
            message: e.to_string(),
        })?;
        let Ok(bytes) = rendered else {
            failed += 1;
            continue;
        };
        let ok = tokio::task::spawn_blocking(move || std::fs::write(&target, bytes))
            .await
            .map(|r| r.is_ok())
            .unwrap_or(false);
        if !ok {
            failed += 1;
            continue;
        }
        written += 1;
        let b = item.buildings.first();
        let architects: Vec<String> = item
            .buildings
            .iter()
            .flat_map(|b| b.credits.iter().filter(|c| c.role.contains("architect")))
            .map(|c| c.name.clone())
            .collect();
        let tags: Vec<String> = item
            .direct_tags
            .iter()
            .chain(item.inherited_tags.iter())
            .chain(region.map(|r| r.tags.iter()).into_iter().flatten())
            .map(|t| t.name.clone())
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect();
        let row = [
            number,
            out_name,
            if is_snip { "snip" } else { "image" }.to_string(),
            item.title.clone().unwrap_or_default(),
            b.map(|b| b.name.clone()).unwrap_or_default(),
            architects.join("; "),
            b.and_then(|b| b.city.clone()).unwrap_or_default(),
            b.and_then(|b| b.country.clone()).unwrap_or_default(),
            b.and_then(|b| b.year_end.or(b.year_start))
                .map(|y| y.to_string())
                .unwrap_or_default(),
            element,
            tags.join("; "),
            notes.get(i).cloned().flatten().unwrap_or_default(),
            loc.path.clone(),
        ];
        csv.push_str(
            &row.iter()
                .map(|f| csv_field(f))
                .collect::<Vec<_>>()
                .join(","),
        );
        csv.push_str("\r\n");
    }
    std::fs::write(dir.join("collection.csv"), csv)?;
    tracing::info!(target: "export", written, failed, "collection exported");
    Ok(Some(ExportReport {
        folder: dir.to_string_lossy().to_string(),
        written,
        failed,
    }))
}

#[cfg(test)]
mod csv_tests {
    use super::csv_field;

    #[test]
    fn csv_fields_are_quoted_when_needed() {
        assert_eq!(csv_field("Therme Vals"), "Therme Vals");
        assert_eq!(csv_field("Beam, Column"), "\"Beam, Column\"");
        assert_eq!(csv_field("the \"box\""), "\"the \"\"box\"\"\"");
    }
}

// ---- Library JSON and CSV ---------------------------------------------------------------------

/// Export the library's metadata as JSON (tags, buildings, people, boxes, collections).
#[tauri::command]
#[specta::specta]
pub async fn export_library_json(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<Option<String>> {
    let data = state.store.export_json().await?;
    let name = format!(
        "Plinth library {}.json",
        chrono::Local::now().format("%Y-%m-%d")
    );
    let Some(target) = pick_target(&app, &name, ("Plinth library", &["json"])).await? else {
        return Ok(None);
    };
    let text = serde_json::to_vec_pretty(&data).map_err(|e| AppError::Internal {
        message: e.to_string(),
    })?;
    write_target(&state, &target, text).await?;
    tracing::info!(target: "export", images = data.images.len(), "library exported");
    Ok(Some(target.to_string_lossy().to_string()))
}

/// Export a CSV of the images matching a search (all images for an empty search).
#[tauri::command]
#[specta::specta]
pub async fn export_csv(
    app: AppHandle,
    state: State<'_, AppState>,
    query: String,
) -> AppResult<Option<String>> {
    let req = plinth_store::search::SearchRequest {
        query: query.clone(),
        mode: plinth_store::search::ResultMode::FullImages,
        ..Default::default()
    };
    let result = state.store.search(&req).await?;
    let name = format!("Plinth {}.csv", chrono::Local::now().format("%Y-%m-%d"));
    let Some(target) = pick_target(&app, &name, ("CSV", &["csv"])).await? else {
        return Ok(None);
    };
    let csv = state.store.export_csv(&result.asset_ids).await?;
    write_target(&state, &target, csv.into_bytes()).await?;
    Ok(Some(target.to_string_lossy().to_string()))
}

/// Import a Plinth JSON export: images are matched by content hash; nothing is removed.
/// A backup is taken first ("before-import").
#[tauri::command]
#[specta::specta]
pub async fn import_library_json(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<Option<plinth_store::interchange::ImportReport>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Plinth library", &["json"])
        .pick_file(move |p| {
            let _ = tx.send(p);
        });
    let picked = rx.await.map_err(|e| AppError::Internal {
        message: e.to_string(),
    })?;
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    // Read with share flags, like every file Plinth opens.
    let bytes = tokio::task::spawn_blocking(move || plinth_index::source::read_all(&path, false))
        .await
        .map_err(|e| AppError::Internal {
            message: e.to_string(),
        })?
        .map_err(|e| AppError::Io {
            message: e.to_string(),
        })?;
    let data: plinth_store::interchange::LibraryJson =
        serde_json::from_slice(&bytes).map_err(|e| AppError::Invalid {
            message: format!("not a Plinth library file: {e}"),
        })?;
    plinth_store::backup::create(&state.store, &state.paths.backups, "before-import").await?;
    let report = state.store.import_json(&data).await?;
    tracing::info!(target: "export", ?report, "library imported");
    crate::events::emit_changed(&app, plinth_core::command::ChangeSet::everything());
    Ok(Some(report))
}
