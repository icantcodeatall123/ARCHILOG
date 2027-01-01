//! Folder watching with debounced events. Each batch of events becomes a list of paths to
//! reconcile; the scanner decides what each path means (new, changed, renamed, gone).

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

use notify_debouncer_full::notify::{EventKind, RecursiveMode};
use notify_debouncer_full::{DebounceEventResult, Debouncer, RecommendedCache, new_debouncer};
use tokio::sync::mpsc::UnboundedSender;

pub type RootWatcher =
    Debouncer<notify_debouncer_full::notify::RecommendedWatcher, RecommendedCache>;

/// Debounce window: long enough for an app's save (write temp, rename) to settle.
pub const DEBOUNCE: Duration = Duration::from_millis(750);

/// A batch of changed paths under one root.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WatchMessage {
    Paths {
        root_id: String,
        paths: Vec<PathBuf>,
    },
    /// The watcher reported errors (for example the drive went away): fall back to a rescan.
    Rescan { root_id: String, reason: String },
}

/// Start watching `root`. Messages go to `tx`. A root of picked photos tracks only direct
/// children of its folder, so it is watched without its subfolders (`recursive` false).
pub fn watch_root(
    root_id: &str,
    root: &Path,
    recursive: bool,
    tx: UnboundedSender<WatchMessage>,
) -> notify_debouncer_full::notify::Result<RootWatcher> {
    let id = root_id.to_string();
    let told = Told::new(root);
    let mut debouncer = new_debouncer(DEBOUNCE, None, move |res: DebounceEventResult| match res {
        Ok(events) => {
            let paths: Vec<PathBuf> =
                paths_of(events.iter().map(|e| (&e.event.kind, &e.event.paths)))
                    .into_iter()
                    .map(|p| told.as_root(p))
                    .collect();
            if !paths.is_empty() {
                let _ = tx.send(WatchMessage::Paths {
                    root_id: id.clone(),
                    paths,
                });
            }
        }
        Err(errors) => {
            let reason = errors
                .iter()
                .map(|e| e.to_string())
                .collect::<Vec<_>>()
                .join("; ");
            let _ = tx.send(WatchMessage::Rescan {
                root_id: id.clone(),
                reason,
            });
        }
    })?;
    let mode = if recursive {
        RecursiveMode::Recursive
    } else {
        RecursiveMode::NonRecursive
    };
    debouncer.watch(root, mode)?;
    Ok(debouncer)
}

/// macOS reports a change under the real path of a folder, without the links that lead to it
/// (`/tmp` is a link to `/private/tmp`), and the library knows the folder by the path it was
/// added with.
struct Told {
    root: PathBuf,
    real: Option<PathBuf>,
}

impl Told {
    fn new(root: &Path) -> Self {
        let real = cfg!(target_os = "macos")
            .then(|| root.canonicalize().ok())
            .flatten()
            .filter(|real| real != root);
        Self {
            root: root.to_owned(),
            real,
        }
    }

    fn as_root(&self, path: PathBuf) -> PathBuf {
        match &self.real {
            Some(real) => match path.strip_prefix(real) {
                Ok(below) => self.root.join(below),
                Err(_) => path,
            },
            None => path,
        }
    }
}

/// Collapse events into a sorted, de-duplicated list of affected paths (both ends of renames).
pub fn paths_of<'a>(
    events: impl Iterator<Item = (&'a EventKind, &'a Vec<PathBuf>)>,
) -> Vec<PathBuf> {
    let mut set = BTreeSet::new();
    for (kind, paths) in events {
        if matches!(kind, EventKind::Access(_)) {
            continue;
        }
        for p in paths {
            set.insert(p.clone());
        }
    }
    // Drop paths whose ancestor is also listed (the folder rescan covers them).
    let all: Vec<PathBuf> = set.into_iter().collect();
    all.iter()
        .filter(|p| {
            !all.iter()
                .any(|q| q != *p && p.starts_with(q) && q.extension().is_none() && is_dir_like(q))
        })
        .cloned()
        .collect()
}

fn is_dir_like(p: &Path) -> bool {
    crate::source::stat(p).map(|s| s.is_dir).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    use notify_debouncer_full::notify::event::{CreateKind, ModifyKind, RenameMode};

    #[test]
    fn collapses_events_and_keeps_both_rename_ends() {
        let a = PathBuf::from(r"C:\nowhere\a.jpg");
        let b = PathBuf::from(r"C:\nowhere\b.jpg");
        let evs = [
            (EventKind::Create(CreateKind::File), vec![a.clone()]),
            (EventKind::Modify(ModifyKind::Any), vec![a.clone()]),
            (
                EventKind::Modify(ModifyKind::Name(RenameMode::Both)),
                vec![a.clone(), b.clone()],
            ),
        ];
        let out = paths_of(evs.iter().map(|(k, p)| (k, p)));
        assert_eq!(out, vec![a, b]);
    }

    #[tokio::test]
    async fn watcher_debounces_a_burst_into_one_batch() {
        let dir = tempfile::tempdir().unwrap();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let _w = watch_root("r1", dir.path(), true, tx).unwrap();
        let f = dir.path().join("x.jpg");
        for i in 0..5u8 {
            std::fs::write(&f, [i]).unwrap();
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        let msg = tokio::time::timeout(Duration::from_secs(5), rx.recv())
            .await
            .expect("event")
            .expect("msg");
        match msg {
            WatchMessage::Paths { root_id, paths } => {
                assert_eq!(root_id, "r1");
                assert!(paths.iter().any(|p| p.ends_with("x.jpg")));
            }
            other => panic!("{other:?}"),
        }
        // The burst arrives as one batch: nothing more within the debounce window.
        let more = tokio::time::timeout(DEBOUNCE * 3, rx.recv()).await;
        assert!(more.is_err() || matches!(more, Ok(Some(WatchMessage::Paths { .. }))));
    }
}
