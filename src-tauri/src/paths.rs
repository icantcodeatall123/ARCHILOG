//! Archilog's own folders. Everything Archilog writes lives under these paths, never in a root.

use std::path::PathBuf;

use archilog_core::APP_NAME;
use tauri::{AppHandle, Manager, Runtime};

#[derive(Debug, Clone)]
pub struct AppPaths {
    /// %APPDATA%\Archilog: database, backups, settings, logs.
    pub data: PathBuf,
    pub backups: PathBuf,
    pub logs: PathBuf,
    /// %LOCALAPPDATA%\Archilog\cache: thumbnails, previews, crops.
    pub cache: PathBuf,
}

impl AppPaths {
    pub fn resolve<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Self> {
        // The Tauri path API gives %APPDATA% (data_dir) and %LOCALAPPDATA% (local_data_dir).
        // We append the display name instead of the bundle identifier so the folders are
        // %APPDATA%\Archilog and %LOCALAPPDATA%\Archilog\cache (see DECISIONS.md).
        let data = match std::env::var_os("ARCHILOG_DATA_DIR") {
            Some(dir) => PathBuf::from(dir),
            None => app.path().data_dir()?.join(APP_NAME),
        };
        let cache = match std::env::var_os("ARCHILOG_CACHE_DIR") {
            Some(dir) => PathBuf::from(dir),
            None => app.path().local_data_dir()?.join(APP_NAME).join("cache"),
        };
        Ok(Self {
            backups: data.join("backups"),
            logs: data.join("logs"),
            data,
            cache,
        })
    }

    pub fn library_db(&self) -> PathBuf {
        self.data.join("library.db")
    }

    pub fn ensure(&self) -> std::io::Result<()> {
        for dir in [&self.data, &self.backups, &self.logs, &self.cache] {
            std::fs::create_dir_all(dir)?;
        }
        Ok(())
    }
}
