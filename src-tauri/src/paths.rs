//! Plinth's own folders. Everything Plinth writes lives under these paths, never in a root.

use std::path::{Path, PathBuf};

use plinth_core::{APP_NAME, OLD_NAME};
use tauri::{AppHandle, Manager, Runtime};

#[derive(Debug, Clone)]
pub struct AppPaths {
    /// %APPDATA%\Plinth, on macOS ~/Library/Application Support/Plinth: database, backups,
    /// settings, logs.
    pub data: PathBuf,
    pub backups: PathBuf,
    pub logs: PathBuf,
    /// %LOCALAPPDATA%\Plinth\cache, on macOS ~/Library/Caches/Plinth: thumbnails, previews,
    /// crops.
    pub cache: PathBuf,
}

/// A run that redirects the data folders is a test.
fn is_test_run() -> bool {
    ["PLINTH_SMOKE", "PLINTH_DATA_DIR", "PLINTH_CACHE_DIR"]
        .iter()
        .any(|v| std::env::var_os(v).is_some())
}

/// Whether this copy can take updates. A development build and a test run can't.
pub fn is_installed() -> bool {
    if cfg!(target_os = "macos") {
        !is_test_run()
            && crate::update::BUILD_ID != "dev"
            && std::env::current_exe().is_ok_and(|exe| is_kept_bundle(&exe))
    } else {
        install_dir().is_some()
    }
}

/// Whether a program is in an app bundle that is there to stay, and not in the disk image it came
/// in. macOS runs an app that was opened right after its download from a read-only copy, which
/// can't be replaced either, until the user moves it to another folder.
fn is_kept_bundle(exe: &Path) -> bool {
    let bundled = exe
        .ancestors()
        .nth(3)
        .is_some_and(|b| b.extension().is_some_and(|e| e == "app"));
    bundled
        && !exe.starts_with("/Volumes")
        && !exe
            .components()
            .any(|c| c.as_os_str() == "AppTranslocation")
}

/// The install folder on Windows, for a copy that was installed (the uninstaller sits beside the
/// program): the in-app updater replaces program files here and nowhere else.
pub fn install_dir() -> Option<PathBuf> {
    if is_test_run() {
        return None;
    }
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    let installed = exe
        .file_name()
        .is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case("plinth.exe"))
        && dir.join("uninstall.exe").exists();
    installed.then(|| dir.to_path_buf())
}

/// The data folder in `base`. A library that could not be moved from its old name yet
/// (`moved::adopt`) is opened where it is: a new, empty one must never take its place.
fn data_folder(base: &std::path::Path) -> PathBuf {
    let (new, old) = (base.join(APP_NAME), base.join(OLD_NAME));
    if !new.exists() && old.join("library.db").exists() {
        return old;
    }
    new
}

impl AppPaths {
    pub fn resolve<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Self> {
        // The Tauri path API gives the folders of the system: %APPDATA% and %LOCALAPPDATA%,
        // Application Support and Caches. We append the display name instead of the bundle
        // identifier, so that the user knows the folder when they see it (see DECISIONS.md).
        let data = match std::env::var_os("PLINTH_DATA_DIR") {
            Some(dir) => PathBuf::from(dir),
            None => data_folder(&app.path().data_dir()?),
        };
        let cache = match std::env::var_os("PLINTH_CACHE_DIR") {
            Some(dir) => PathBuf::from(dir),
            // macOS clears ~/Library/Caches when a disk is full, and leaves it out of Time Machine.
            None if cfg!(target_os = "macos") => app.path().cache_dir()?.join(APP_NAME),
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
    if let Some(dir) = std::env::var_os("PLINTH_DATA_DIR") {
        return Some(PathBuf::from(dir));
    }
    let home = || std::env::var_os("HOME").map(PathBuf::from);
    let base = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else if cfg!(target_os = "macos") {
        home().map(|h| h.join("Library/Application Support"))
    } else {
        home().map(|h| h.join(".local/share"))
    };
    base.map(|b| data_folder(&b))
}

/// Write one of Plinth's own small files whole, for this user's eyes: the address and token of
/// the Claude app link, the extension for the Claude app, and the key file of development builds.
pub fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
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
pub fn remove_own(path: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_app_in_its_disk_image_can_not_update() {
        let kept = |p: &str| is_kept_bundle(Path::new(p));
        assert!(kept("/Applications/Plinth.app/Contents/MacOS/plinth"));
        assert!(kept("/Users/ada/Desktop/Plinth.app/Contents/MacOS/plinth"));
        assert!(!kept("/Volumes/Plinth/Plinth.app/Contents/MacOS/plinth"));
        assert!(!kept(
            "/private/var/folders/x/T/AppTranslocation/1-2/d/Plinth.app/Contents/MacOS/plinth"
        ));
        assert!(!kept("/Users/ada/code/target/release/plinth"));
    }
}
