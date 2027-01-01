//! Directory walking with exclusions. Facts come from directory listings (no file is opened).

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use archilog_core::paths::relative;
use globset::{GlobBuilder, GlobSet, GlobSetBuilder};

use crate::source::{self, Stat};

/// Folder names skipped by default (case-insensitive).
pub const DEFAULT_SKIP_DIRS: &[&str] = &[
    "$recycle.bin",
    "system volume information",
    ".git",
    "node_modules",
    ".svn",
    ".hg",
];
/// Folders that Finder shows as one file. What is in them belongs to the app that made them: the
/// photos in a Photos library have codes for names, and come and go as the app likes.
const PACKAGES: &[&str] = &[
    "aplibrary",
    "app",
    "cocatalog",
    "fcpbundle",
    "imovielibrary",
    "logicx",
    "lrdata",
    "migratedphotolibrary",
    "photolibrary",
    "photoslibrary",
    "theater",
    "tvlibrary",
];
/// File names skipped by default (case-insensitive).
pub const DEFAULT_SKIP_FILES: &[&str] = &["thumbs.db", "desktop.ini", ".ds_store"];

/// A file found on disk.
#[derive(Debug, Clone)]
pub struct Found {
    pub abs: PathBuf,
    /// Relative to the root, with backslashes, original case.
    pub rel: String,
    pub stat: Stat,
}

pub struct Filter {
    exts: HashSet<String>,
    globs: GlobSet,
}

impl Filter {
    /// `file_types`: lowercase extensions without dots. `globs`: user exclusions relative to the
    /// root, e.g. `**/_archive/**` or `Renders/*.tif` (matched case-insensitively).
    pub fn new(file_types: &[String], globs: &[String]) -> Self {
        let mut b = GlobSetBuilder::new();
        for g in globs {
            let g = g.replace('\\', "/");
            if let Ok(glob) = GlobBuilder::new(&g)
                .case_insensitive(true)
                .literal_separator(false)
                .build()
            {
                b.add(glob);
            }
        }
        Self {
            exts: file_types
                .iter()
                .map(|e| e.trim_start_matches('.').to_lowercase())
                .collect(),
            globs: b.build().unwrap_or_else(|_| GlobSet::empty()),
        }
    }

    pub fn wants_file(&self, rel: &str, name: &str, stat: &Stat) -> bool {
        let lower = name.to_lowercase();
        if DEFAULT_SKIP_FILES.contains(&lower.as_str()) || stat.is_hidden_or_system() {
            return false;
        }
        let Some(ext) = lower.rsplit_once('.').map(|(_, e)| e) else {
            return false;
        };
        self.exts.contains(ext) && !self.excluded(rel)
    }

    pub fn wants_dir(&self, rel: &str, name: &str, stat: &Stat) -> bool {
        let lower = name.to_lowercase();
        let package = cfg!(target_os = "macos")
            && lower
                .rsplit_once('.')
                .is_some_and(|(_, ext)| PACKAGES.contains(&ext));
        !(DEFAULT_SKIP_DIRS.contains(&lower.as_str())
            || package
            || stat.is_hidden_or_system()
            || self.excluded(rel)
            || self.excluded(&format!("{rel}\\")))
    }

    fn excluded(&self, rel: &str) -> bool {
        !self.globs.is_empty() && self.globs.is_match(rel.replace('\\', "/"))
    }
}

/// Whether a walk from `root` comes to the folder `dir`, for what the watcher reports: it tells of
/// changes in folders that are skipped too.
pub fn reaches(root: &Path, dir: &Path, filter: &Filter) -> bool {
    dir.ancestors().take_while(|d| *d != root).all(|d| {
        let name = d.file_name().unwrap_or_default().to_string_lossy();
        source::stat(d).is_ok_and(|s| filter.wants_dir(&relative(root, d), &name, &s))
    })
}

/// Walk `start` (a folder under `root`) recursively. Unreadable folders are skipped and
/// reported in `errors`.
pub fn walk(
    root: &Path,
    start: &Path,
    filter: &Filter,
    errors: &mut Vec<(String, String)>,
) -> Vec<Found> {
    let mut out = Vec::new();
    let mut stack = vec![start.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let entries = match source::list_dir(&dir) {
            Ok(e) => e,
            Err(e) => {
                errors.push((dir.display().to_string(), e.to_string()));
                continue;
            }
        };
        for e in entries {
            let rel = relative(root, &e.path);
            if e.stat.is_dir {
                if filter.wants_dir(&rel, &e.name, &e.stat) {
                    stack.push(e.path);
                }
            } else if filter.wants_file(&rel, &e.name, &e.stat) {
                out.push(Found {
                    abs: e.path,
                    rel,
                    stat: e.stat,
                });
            }
        }
    }
    out
}

/// Count the files `filter` wants under `start`, stopping at `cap`. Returns the count and whether
/// it stopped early. Reads directory listings only, like [`walk`].
pub fn count(start: &Path, filter: &Filter, cap: u32) -> (u32, bool) {
    let mut n = 0u32;
    let mut stack = vec![start.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = source::list_dir(&dir) else {
            continue;
        };
        for e in entries {
            let rel = relative(start, &e.path);
            if e.stat.is_dir {
                if filter.wants_dir(&rel, &e.name, &e.stat) {
                    stack.push(e.path);
                }
            } else if filter.wants_file(&rel, &e.name, &e.stat) {
                n += 1;
                if n >= cap {
                    return (n, true);
                }
            }
        }
    }
    (n, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_types_junk_and_globs() {
        let f = Filter::new(
            &["jpg".into(), "png".into()],
            &["**/_archive/**".into(), "*.tmp.jpg".into()],
        );
        let s = Stat::default();
        assert!(f.wants_file("a\\b.JPG", "b.JPG", &s));
        assert!(!f.wants_file("a\\b.gif", "b.gif", &s));
        assert!(!f.wants_file("Thumbs.db", "Thumbs.db", &s));
        assert!(!f.wants_file("x.tmp.jpg", "x.tmp.jpg", &s));
        assert!(!f.wants_dir("a\\_archive", "_archive", &s));
        assert!(!f.wants_dir(".git", ".git", &s));
        assert!(!f.wants_dir("$RECYCLE.BIN", "$RECYCLE.BIN", &s));
        let hidden = Stat {
            attributes: crate::source::ATTR_HIDDEN,
            ..Default::default()
        };
        assert!(!f.wants_dir("x", "x", &hidden));
        assert_eq!(
            f.wants_dir("My.photoslibrary", "My.photoslibrary", &s),
            cfg!(not(target_os = "macos"))
        );
    }

    #[test]
    fn a_skipped_folder_is_not_reached_from_inside() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join(".git/a")).unwrap();
        std::fs::create_dir_all(root.join("Kahn/_archive")).unwrap();
        let f = Filter::new(&[], &["**/_archive/**".into()]);
        assert!(reaches(root, root, &f));
        assert!(reaches(root, &root.join("Kahn"), &f));
        assert!(!reaches(root, &root.join("Kahn/_archive"), &f));
        assert!(!reaches(root, &root.join(".git/a"), &f));
    }

    #[test]
    fn counts_wanted_files_up_to_a_cap() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["a.jpg", "b.png", "notes.txt", "sub/c.jpg", ".git/d.jpg"] {
            let p = dir.path().join(name);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, b"x").unwrap();
        }
        let f = Filter::new(&["jpg".into(), "png".into()], &[]);
        assert_eq!(count(dir.path(), &f, 100), (3, false));
        assert_eq!(count(dir.path(), &f, 2), (2, true));
    }
}
