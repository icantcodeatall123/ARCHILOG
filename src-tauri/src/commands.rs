//! IPC commands. Thin: validate, call into the library crates, shape view models.

use serde::Serialize;
use specta::Type;

use crate::error::AppResult;

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    pub version: String,
    pub data_dir: String,
    pub cache_dir: String,
}

/// Basic facts about the running app.
#[tauri::command]
#[specta::specta]
pub fn app_info(paths: tauri::State<'_, crate::paths::AppPaths>) -> AppResult<AppInfo> {
    Ok(AppInfo {
        name: archilog_core::APP_NAME.to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        data_dir: paths.data.display().to_string(),
        cache_dir: paths.cache.display().to_string(),
    })
}

/// Called by the frontend once the first screen has rendered.
#[tauri::command]
#[specta::specta]
pub fn app_ready(app: tauri::AppHandle) {
    tracing::info!("frontend ready");
    if crate::smoke::enabled() {
        tracing::info!("smoke: ok, exiting");
        app.exit(0);
    }
}
