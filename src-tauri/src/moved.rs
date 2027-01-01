//! Brings what the app kept under its first name to the new one (D-176): the library, the cache,
//! WebView2's storage, the window's place and the saved key. Runs before anything opens them.

use std::path::Path;
use std::time::Duration;

use plinth_core::{APP_NAME, OLD_NAME};

use crate::keychain;

pub fn adopt() {
    // Only Windows had the app under its first name, and test runs keep to their own folders.
    if !cfg!(windows)
        || ["PLINTH_SMOKE", "PLINTH_DATA_DIR", "PLINTH_CACHE_DIR"]
            .iter()
            .any(|v| std::env::var_os(v).is_some())
    {
        return;
    }
    if let (Some(roaming), Some(local)) = (
        std::env::var_os("APPDATA"),
        std::env::var_os("LOCALAPPDATA"),
    ) {
        folders(Path::new(&roaming), Path::new(&local));
    }
    keychain::adopt_old_key();
}

fn folders(roaming: &Path, local: &Path) {
    take_over(&roaming.join(OLD_NAME), &roaming.join(APP_NAME));
    take_over(
        &local.join(OLD_NAME).join("cache"),
        &local.join(APP_NAME).join("cache"),
    );
    // The old install folder, which the installer could not remove while the cache was in it. This
    // fails when it holds anything.
    let _ = std::fs::remove_dir(local.join(OLD_NAME));
    let id = |name: &str| format!("app.{}.desktop", name.to_lowercase());
    for base in [roaming, local] {
        take_over(&base.join(id(OLD_NAME)), &base.join(id(APP_NAME)));
    }
}

/// One rename, so a folder is never half moved. When it fails, the library is opened where it is
/// (`paths::data_folder`) and the next start tries again.
fn take_over(old: &Path, new: &Path) {
    if !old.is_dir() || new.exists() {
        return;
    }
    if let Some(parent) = new.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    // Windows refuses while any file inside is open, as it is for a moment to a virus scanner or
    // to the copy an update is replacing.
    for _ in 0..15 {
        if std::fs::rename(old, new).is_ok() {
            return;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[test]
    fn an_old_library_is_taken_over_once() {
        let tmp = tempfile::tempdir().unwrap();
        let (roaming, local) = (tmp.path().join("Roaming"), tmp.path().join("Local"));
        put(&roaming.join(OLD_NAME).join("library.db"), "mine");
        put(&local.join(OLD_NAME).join("cache").join("a.jpg"), "thumb");
        // The new program is installed already.
        put(&local.join(APP_NAME).join("plinth.exe"), "program");

        folders(&roaming, &local);
        let library = roaming.join(APP_NAME).join("library.db");
        assert_eq!(std::fs::read_to_string(&library).unwrap(), "mine");
        assert!(local.join(APP_NAME).join("cache").join("a.jpg").exists());
        assert!(!roaming.join(OLD_NAME).exists() && !local.join(OLD_NAME).exists());

        // A library that is there is never replaced.
        put(&roaming.join(OLD_NAME).join("library.db"), "another");
        folders(&roaming, &local);
        assert_eq!(std::fs::read_to_string(&library).unwrap(), "mine");
        assert!(roaming.join(OLD_NAME).join("library.db").exists());
    }
}
