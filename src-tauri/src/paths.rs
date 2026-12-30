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

/// The install folder, for a copy that was installed (the uninstaller sits beside the program):
/// the in-app updater replaces program files here and nowhere else. None for development
/// builds and for test runs that redirect the data folders.
pub fn install_dir() -> Option<PathBuf> {
    if ["ARCHILOG_SMOKE", "ARCHILOG_DATA_DIR", "ARCHILOG_CACHE_DIR"]
        .iter()
        .any(|v| std::env::var_os(v).is_some())
    {
        return None;
    }
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let installed = exe
        .file_name()
        .is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case("archilog.exe"))
        && dir.join("uninstall.exe").exists();
    installed.then(|| dir.to_path_buf())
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

/// `AppPaths::data` for a process without the Tauri app: the one the Claude app starts.
pub fn data_dir_alone() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("ARCHILOG_DATA_DIR") {
        return Some(PathBuf::from(dir));
    }
    let base = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share"))
    };
    base.map(|b| b.join(APP_NAME))
}

/// Write one of Archilog's own small files whole, for this user's eyes: the address and token of
/// the Claude app link, the extension for the Claude app, and the key file of development builds.
pub fn write_private(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt as _;
        options.mode(0o600);
    }
    let mut f = options.open(path)?;
    f.write_all(bytes)
}

/// Remove one of those files. It is fine when it is not there.
pub fn remove_own(path: &std::path::Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}
