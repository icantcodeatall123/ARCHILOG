//! In-app updates, with no network. A new build is staged on this PC in the install folder's
//! `updates\pending` (by `pnpm push:update`): the changed program files and a manifest. The
//! running app notices it and offers "Restart to update"; otherwise the next start applies it.
//!
//! Applying replaces Archilog's own program files in its install folder and nothing else. A
//! running program can't be overwritten on Windows, but it can be renamed: the old executable
//! is moved aside (`archilog.exe.old-N`), the new one takes its name, and the next start
//! deletes the old one.
//!
//! Installed copies also update online (D-160): at start-up the updater plugin reads
//! `latest.json` from the public `plinth-releases` repo (D-175), downloads a newer signed
//! installer, and the same "Restart to update" runs it. A build staged on this PC wins over an
//! online one.
//!
//! On macOS there is only the online update (D-178). A Mac app is one folder, `Archilog.app`, which
//! the plugin replaces whole while the old program still runs from memory, and the restart is ours.

use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::UpdaterExt;

use crate::paths;

/// This build's id, set by the build that staged it ("dev" for local builds).
pub const BUILD_ID: &str = env!("ARCHILOG_BUILD_ID");
/// Passed to the new program when the old one starts it after an update.
pub const RELAUNCH_ARG: &str = "--updated";
/// Start Archilog with this to make the running copy restart into a staged update.
pub const APPLY_ARG: &str = "--apply-update";
const EXE: &str = "archilog.exe";
const OLD_MARK: &str = ".old-";
/// How long a just-started program waits for the one it replaces to exit.
const HANDOVER: Duration = Duration::from_secs(15);

#[derive(Debug, thiserror::Error)]
pub enum UpdateError {
    #[error("this copy of Archilog was not installed, so it can't update itself")]
    NotInstalled,
    #[error("no update is waiting")]
    NothingPending,
    #[error("the update is damaged: {0}")]
    Damaged(String),
    #[error("the online update could not start: {0}")]
    Online(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub build: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub created_at: String,
    /// What changed, one line each.
    #[serde(default)]
    pub notes: Vec<String>,
    pub files: Vec<ManifestFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ManifestFile {
    /// Relative to the install folder, with forward slashes.
    pub path: String,
    pub size: u64,
    pub crc32: u32,
}

fn updates_dir(install: &Path) -> PathBuf {
    install.join("updates")
}

fn pending_dir(install: &Path) -> PathBuf {
    updates_dir(install).join("pending")
}

fn read_manifest(dir: &Path) -> Option<Manifest> {
    let text = std::fs::read_to_string(dir.join("manifest.json")).ok()?;
    serde_json::from_str(&text).ok()
}

/// The staged update, if it is a different build from the one running.
pub fn pending(install: &Path, running: &str) -> Option<Manifest> {
    read_manifest(&pending_dir(install)).filter(|m| m.build != running && !m.files.is_empty())
}

/// A manifest path as a relative path inside the install folder (no drive, no `..`).
fn safe_rel(path: &str) -> Option<PathBuf> {
    let p = Path::new(path);
    let ok = !path.is_empty()
        && p.components().all(|c| matches!(c, Component::Normal(_)))
        && !path.contains(':');
    ok.then(|| p.to_path_buf())
}

fn is_exe(rel: &Path) -> bool {
    rel.to_string_lossy().eq_ignore_ascii_case(EXE)
}

fn with_suffix(p: &Path, suffix: &str) -> PathBuf {
    let mut s = p.as_os_str().to_os_string();
    s.push(suffix);
    PathBuf::from(s)
}

/// CRC-32 (IEEE), the same sum the staging script writes: it catches a cut-off or damaged copy.
pub fn crc32(bytes: &[u8]) -> u32 {
    static TABLE: std::sync::OnceLock<[u32; 256]> = std::sync::OnceLock::new();
    let table = TABLE.get_or_init(|| {
        let mut t = [0u32; 256];
        for (n, slot) in t.iter_mut().enumerate() {
            let mut c = n as u32;
            for _ in 0..8 {
                c = if c & 1 == 1 {
                    0xedb8_8320 ^ (c >> 1)
                } else {
                    c >> 1
                };
            }
            *slot = c;
        }
        t
    });
    let mut crc = 0xffff_ffffu32;
    for b in bytes {
        crc = table[((crc ^ u32::from(*b)) & 0xff) as usize] ^ (crc >> 8);
    }
    crc ^ 0xffff_ffff
}

/// Apply the staged update: check every file first, then put each in place (the executable
/// last, so a failure before it leaves the old program as it was). Returns what was applied.
pub fn apply(install: &Path) -> Result<Manifest, UpdateError> {
    let dir = pending_dir(install);
    let manifest = read_manifest(&dir).ok_or(UpdateError::NothingPending)?;
    let mut plan: Vec<(PathBuf, PathBuf)> = Vec::new();
    for f in &manifest.files {
        let rel = safe_rel(&f.path)
            .ok_or_else(|| UpdateError::Damaged(format!("unexpected path {}", f.path)))?;
        let src = dir.join("files").join(&rel);
        let bytes = std::fs::read(&src)
            .map_err(|_| UpdateError::Damaged(format!("{} is missing", f.path)))?;
        if bytes.len() as u64 != f.size || crc32(&bytes) != f.crc32 {
            return Err(UpdateError::Damaged(format!("{} does not match", f.path)));
        }
        plan.push((src, rel));
    }
    plan.sort_by_key(|(_, rel)| is_exe(rel));

    for (src, rel) in &plan {
        let dest = install.join(rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let fresh = with_suffix(&dest, ".new");
        std::fs::copy(src, &fresh)?;
        if is_exe(rel) && dest.exists() {
            let old = free_old_name(&dest);
            std::fs::rename(&dest, &old)?;
            if let Err(e) = std::fs::rename(&fresh, &dest) {
                // Put the old program back under its name.
                let _ = std::fs::rename(&old, &dest);
                let _ = std::fs::remove_file(&fresh);
                return Err(e.into());
            }
        } else {
            std::fs::rename(&fresh, &dest)?;
        }
    }
    // Keep the manifest as the record of the last update, then clear the staging folder.
    if let Ok(text) = serde_json::to_string_pretty(&manifest) {
        let _ = std::fs::write(updates_dir(install).join("applied.json"), text);
    }
    let _ = std::fs::remove_dir_all(&dir);
    Ok(manifest)
}

/// A name to move the running executable to: the first `archilog.exe.old-N` not taken.
fn free_old_name(exe: &Path) -> PathBuf {
    (0..)
        .map(|n| with_suffix(exe, &format!("{OLD_MARK}{n}")))
        .find(|p| !p.exists())
        .unwrap_or_else(|| with_suffix(exe, ".old"))
}

/// Delete executables left behind by earlier updates. One still running can't be deleted yet:
/// with `wait`, keep trying until it has exited (the program we are replacing) or time is up.
pub fn cleanup_old(install: &Path, wait: Duration) {
    let started = Instant::now();
    loop {
        let mut left = 0;
        if let Ok(entries) = std::fs::read_dir(install) {
            for e in entries.flatten() {
                let name = e.file_name().to_string_lossy().to_lowercase();
                if name.starts_with(&format!("{EXE}{OLD_MARK}"))
                    && std::fs::remove_file(e.path()).is_err()
                {
                    left += 1;
                }
            }
        }
        if left == 0 || started.elapsed() >= wait {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn relaunch(install: &Path) -> std::io::Result<()> {
    std::process::Command::new(install.join(EXE))
        .arg(RELAUNCH_ARG)
        .spawn()
        .map(|_| ())
}

fn note_error(install: &Path, e: &UpdateError) {
    let _ = std::fs::write(updates_dir(install).join("last-error.txt"), e.to_string());
}

/// First thing at start-up, before the single-instance check: started by the program we
/// replace, wait until it has exited (its executable can then be deleted).
pub fn settle_after_update() {
    if std::env::args().any(|a| a == RELAUNCH_ARG)
        && let Some(install) = paths::install_dir()
    {
        cleanup_old(&install, HANDOVER);
    }
}

/// Runs after the single-instance check and before any window exists: an update staged while
/// the app was closed is applied here, and the new program takes over.
pub fn plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("archilog-update")
        .setup(|app, _api| {
            if !paths::is_installed() {
                return Ok(());
            }
            if let Some(install) = paths::install_dir() {
                cleanup_old(&install, Duration::ZERO);
                // Never twice in a row: a start that follows an update just runs.
                if std::env::args().any(|a| a == RELAUNCH_ARG) {
                    return Ok(());
                }
                if pending(&install, BUILD_ID).is_some() {
                    match apply(&install).and_then(|_| Ok(relaunch(&install)?)) {
                        Ok(()) => std::process::exit(0),
                        // The old program keeps working; the reason is left beside the update.
                        Err(e) => note_error(&install, &e),
                    }
                }
            }
            app.manage(OnlineUpdate::default());
            tauri::async_runtime::spawn(check_online(app.clone()));
            Ok(())
        })
        .build()
}

/// A newer release, downloaded and verified against the public key, waiting for a restart.
#[derive(Default)]
pub struct OnlineUpdate(Mutex<Option<Arc<Downloaded>>>);

pub struct Downloaded {
    update: tauri_plugin_updater::Update,
    bytes: Vec<u8>,
}

/// Ask GitHub once per start whether a newer release exists; if so, download it in the
/// background. Offline or failing, the app just runs on; the reason goes to the log.
async fn check_online<R: Runtime>(app: AppHandle<R>) {
    let found = async {
        let Some(update) = app.updater()?.check().await? else {
            return Ok(None);
        };
        let bytes = update.download(|_, _| {}, || {}).await?;
        Ok::<_, tauri_plugin_updater::Error>(Some(Downloaded { update, bytes }))
    }
    .await;
    match found {
        Ok(Some(d)) => {
            tracing::info!(version = %d.update.version, "online update downloaded");
            *app.state::<OnlineUpdate>().0.lock() = Some(Arc::new(d));
        }
        Ok(None) => tracing::info!("no online update"),
        Err(e) => tracing::warn!(error = %e, "online update check failed"),
    }
}

fn online<R: Runtime>(app: &AppHandle<R>) -> Option<Arc<Downloaded>> {
    app.try_state::<OnlineUpdate>()?.0.lock().clone()
}

/// Apply the staged update now and restart into it (the "Restart to update" button, or a
/// second start with `--apply-update`). With none staged, run a downloaded online update: its
/// installer replaces the program files, then starts Archilog again.
pub fn restart_into_update<R: Runtime>(app: &AppHandle<R>) -> Result<(), UpdateError> {
    if !paths::is_installed() {
        return Err(UpdateError::NotInstalled);
    }
    if let Some(install) = paths::install_dir().filter(|i| pending(i, BUILD_ID).is_some()) {
        apply(&install).inspect_err(|e| note_error(&install, e))?;
        relaunch(&install)?;
        app.exit(0);
        return Ok(());
    }
    let d = online(app).ok_or(UpdateError::NothingPending)?;
    // On Windows this exits the process once the installer has started.
    d.update
        .install(&d.bytes)
        .map_err(|e| UpdateError::Online(e.to_string()))?;
    app.request_restart();
    Ok(())
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReady {
    pub build: String,
    pub notes: Vec<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    /// The build that is running.
    pub build: String,
    /// False for copies that can't update themselves (not installed, or a test run).
    pub enabled: bool,
    /// An update staged and waiting for a restart.
    pub ready: Option<UpdateReady>,
}

pub fn status<R: Runtime>(app: &AppHandle<R>) -> UpdateStatus {
    let enabled = paths::is_installed();
    let local = paths::install_dir()
        .as_deref()
        .and_then(|i| pending(i, BUILD_ID))
        .map(|m| UpdateReady {
            build: m.build,
            notes: m.notes,
            created_at: m.created_at,
        });
    let ready = local.or_else(|| {
        online(app).filter(|_| enabled).map(|d| UpdateReady {
            build: d.update.version.clone(),
            notes: release_notes(d.update.body.as_deref()),
            created_at: d.update.raw_json["pub_date"]
                .as_str()
                .unwrap_or_default()
                .to_string(),
        })
    });
    UpdateStatus {
        build: BUILD_ID.to_string(),
        enabled,
        ready,
    }
}

/// The release body as one note per line, without list markers.
fn release_notes(body: Option<&str>) -> Vec<String> {
    body.unwrap_or_default()
        .lines()
        .map(|l| l.trim().trim_start_matches(['-', '*']).trim())
        .filter(|l| !l.is_empty())
        .take(8)
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stage(install: &Path, build: &str, files: &[(&str, &[u8])]) {
        let dir = pending_dir(install);
        let mut list = Vec::new();
        for (path, bytes) in files {
            let dest = dir.join("files").join(path);
            std::fs::create_dir_all(dest.parent().unwrap()).unwrap();
            std::fs::write(&dest, bytes).unwrap();
            list.push(ManifestFile {
                path: (*path).to_string(),
                size: bytes.len() as u64,
                crc32: crc32(bytes),
            });
        }
        let m = Manifest {
            build: build.into(),
            version: "0.1.0".into(),
            created_at: "2026-11-30T12:00:00Z".into(),
            notes: vec!["A change".into()],
            files: list,
        };
        std::fs::write(
            dir.join("manifest.json"),
            serde_json::to_string(&m).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn crc_matches_the_reference_value() {
        assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
    }

    #[test]
    fn applies_a_staged_update_and_moves_the_old_program_aside() {
        let tmp = tempfile::tempdir().unwrap();
        let install = tmp.path();
        std::fs::write(install.join(EXE), b"old program").unwrap();
        std::fs::create_dir_all(install.join("map")).unwrap();
        std::fs::write(install.join("map").join("a.pbf"), b"old map").unwrap();
        stage(
            install,
            "b2",
            &[
                (EXE, b"new program"),
                ("map/a.pbf", b"new map"),
                ("map/new.pbf", b"added"),
            ],
        );

        // The same build is not an update; a different one is.
        assert!(pending(install, "b2").is_none());
        assert_eq!(pending(install, "b1").unwrap().notes, ["A change"]);

        let applied = apply(install).unwrap();
        assert_eq!(applied.build, "b2");
        assert_eq!(std::fs::read(install.join(EXE)).unwrap(), b"new program");
        assert_eq!(
            std::fs::read(install.join("map").join("a.pbf")).unwrap(),
            b"new map"
        );
        assert_eq!(
            std::fs::read(install.join("map").join("new.pbf")).unwrap(),
            b"added"
        );
        // The old program was renamed, not overwritten; nothing is staged any more.
        let old = install.join(format!("{EXE}{OLD_MARK}0"));
        assert_eq!(std::fs::read(&old).unwrap(), b"old program");
        assert!(pending(install, "b1").is_none());
        assert!(updates_dir(install).join("applied.json").exists());

        cleanup_old(install, Duration::ZERO);
        assert!(!old.exists());
    }

    #[test]
    fn a_damaged_or_escaping_update_changes_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let install = tmp.path();
        std::fs::write(install.join(EXE), b"old program").unwrap();

        stage(install, "b2", &[(EXE, b"new program")]);
        // Cut the staged file short: sizes no longer match.
        std::fs::write(pending_dir(install).join("files").join(EXE), b"new").unwrap();
        assert!(matches!(apply(install), Err(UpdateError::Damaged(_))));
        assert_eq!(std::fs::read(install.join(EXE)).unwrap(), b"old program");

        // A path that climbs out of the install folder is refused before anything is copied.
        std::fs::remove_dir_all(pending_dir(install)).unwrap();
        stage(install, "b3", &[(EXE, b"new program")]);
        let manifest = pending_dir(install).join("manifest.json");
        let text = std::fs::read_to_string(&manifest)
            .unwrap()
            .replace("archilog.exe", "../archilog.exe");
        std::fs::write(&manifest, text).unwrap();
        assert!(matches!(apply(install), Err(UpdateError::Damaged(_))));
        assert_eq!(std::fs::read(install.join(EXE)).unwrap(), b"old program");
        assert!(safe_rel("map/a.pbf").is_some());
        assert!(safe_rel("C:/x").is_none() && safe_rel("/x").is_none() && safe_rel("").is_none());
    }
}
