//! Exports. Writes only to a file the user picked in a save dialog shown by this module, and
//! never inside a library root (Archilog never writes into roots; docs/DATA_SAFETY.md).

use std::path::{Path, PathBuf};

use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::error::{AppError, AppResult};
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
                entity: "box".into(),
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
            archilog_index::source::read_all(Path::new(&path), false).map_err(|e| e.to_string())?;
        archilog_media::render_crop_png(&bytes, &ext, rect, padding, SNIP_LONG_EDGE)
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
