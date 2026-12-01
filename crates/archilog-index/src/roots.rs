//! Adding and remapping roots. A root is a whole folder, or (with `picks`) a folder of which only
//! the listed photos are in the library: the photos dropped in one at a time.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use archilog_store::Store;
use archilog_store::index_db::{RootInfo, normalize_root};

use crate::source;

#[derive(Debug, thiserror::Error)]
pub enum RootError {
    #[error("not a folder: {0}")]
    NotAFolder(String),
    #[error("already in the library: {0}")]
    AlreadyAdded(String),
    #[error("inside another library folder: {0}")]
    InsideRoot(String),
    #[error("contains a library folder: {0}")]
    ContainsRoot(String),
    #[error(transparent)]
    Store(#[from] archilog_store::StoreError),
}

/// What adding a folder did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AddedRoot {
    pub id: String,
    /// The folder was already there holding picked photos; it now covers the whole folder.
    pub widened: bool,
    /// Roots of picked photos inside the new folder, merged into it (their ids are gone).
    pub absorbed: Vec<String>,
}

/// Validate and register a root. Returns its id.
pub async fn add_root(
    store: &Store,
    path: &Path,
    file_types: &[String],
) -> Result<String, RootError> {
    Ok(add_folder(store, path, file_types).await?.id)
}

/// Validate and register a whole folder. Folders may not overlap, with one exception: a root that
/// holds only picked photos tracks direct children of its folder and nothing else, so a folder
/// inside it is fine, the same folder widens it, and a folder around it takes its photos over.
pub async fn add_folder(
    store: &Store,
    path: &Path,
    file_types: &[String],
) -> Result<AddedRoot, RootError> {
    let path = clean(path);
    let s = source::stat(&path).map_err(|_| RootError::NotAFolder(path.display().to_string()))?;
    if !s.is_dir {
        return Err(RootError::NotAFolder(path.display().to_string()));
    }
    let lower = normalize_root(&path.to_string_lossy());
    let mut inside: Vec<RootInfo> = Vec::new();
    for r in store.roots().await? {
        let other = normalize_root(&r.path);
        let picked = r.picks.is_some();
        if other == lower {
            if picked {
                store.set_root_picks(&r.id, None).await?;
                return Ok(AddedRoot {
                    id: r.id,
                    widened: true,
                    absorbed: vec![],
                });
            }
            return Err(RootError::AlreadyAdded(r.path));
        }
        if lower.starts_with(&format!("{other}\\")) {
            if picked {
                continue;
            }
            return Err(RootError::InsideRoot(r.path));
        }
        if other.starts_with(&format!("{lower}\\")) {
            if picked {
                inside.push(r);
                continue;
            }
            return Err(RootError::ContainsRoot(r.path));
        }
    }
    let volume = source::identity(&path).ok().map(|i| i.volume_serial);
    let id = store
        .add_root(
            &path.to_string_lossy(),
            &label_of(&path),
            volume,
            file_types,
        )
        .await?;
    let mut absorbed = Vec::new();
    for r in inside {
        // The picked root's folder relative to the new one, in its own spelling.
        let rel = clean(Path::new(&r.path))
            .to_string_lossy()
            .chars()
            .skip(lower.chars().count())
            .collect::<String>();
        store.absorb_root(&r.id, &id, &rel).await?;
        absorbed.push(r.id);
    }
    Ok(AddedRoot {
        id,
        widened: false,
        absorbed,
    })
}

/// What adding single photos did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AddedFiles {
    /// Roots to reconcile, with the files to look at in each.
    pub roots: Vec<AddedTo>,
    /// Photos that are now picked (new to the library's list).
    pub added: u32,
    /// Paths that are not files of a library file type.
    pub skipped: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AddedTo {
    pub root_id: String,
    /// The root was created for these photos.
    pub created: bool,
    pub paths: Vec<PathBuf>,
}

/// Add single photos where they are. A photo inside a whole folder of the library is left to
/// that folder's scan; any other photo is picked: its folder becomes (or already is) a root that
/// tracks only the listed files. Nothing is copied or moved.
pub async fn add_files(
    store: &Store,
    paths: &[PathBuf],
    file_types: &[String],
) -> Result<AddedFiles, RootError> {
    let exts: HashSet<String> = if file_types.is_empty() {
        archilog_media::DEFAULT_EXTENSIONS
            .iter()
            .map(|e| e.to_string())
            .collect()
    } else {
        file_types
            .iter()
            .map(|e| e.trim_start_matches('.').to_lowercase())
            .collect()
    };
    let mut out = AddedFiles::default();
    // Folder (normalized) -> the folder as written and the file names picked from it.
    let mut by_folder: BTreeMap<String, (PathBuf, Vec<String>)> = BTreeMap::new();
    for p in paths {
        let p = clean(p);
        let wanted = p
            .extension()
            .is_some_and(|e| exts.contains(&e.to_string_lossy().to_lowercase()));
        let is_file = source::stat(&p).is_ok_and(|s| !s.is_dir);
        let (Some(folder), Some(name)) = (p.parent(), p.file_name()) else {
            out.skipped += 1;
            continue;
        };
        if !wanted || !is_file {
            out.skipped += 1;
            continue;
        }
        let folder = clean(folder);
        let entry = by_folder
            .entry(normalize_root(&folder.to_string_lossy()))
            .or_insert_with(|| (folder, Vec::new()));
        let name = name.to_string_lossy().to_string();
        if !entry.1.iter().any(|n| n.eq_ignore_ascii_case(&name)) {
            entry.1.push(name);
        }
    }

    let roots = store.roots().await?;
    for (lower, (folder, names)) in by_folder {
        let paths: Vec<PathBuf> = names.iter().map(|n| folder.join(n)).collect();
        let whole = roots.iter().find(|r| {
            let o = normalize_root(&r.path);
            r.picks.is_none() && (lower == o || lower.starts_with(&format!("{o}\\")))
        });
        if let Some(r) = whole {
            out.roots.push(AddedTo {
                root_id: r.id.clone(),
                created: false,
                paths,
            });
            continue;
        }
        let existing = roots
            .iter()
            .find(|r| r.picks.is_some() && normalize_root(&r.path) == lower);
        let (root_id, created, mut picks) = match existing {
            Some(r) => (r.id.clone(), false, r.picks.clone().unwrap_or_default()),
            None => {
                let volume = source::identity(&folder).ok().map(|i| i.volume_serial);
                let id = store
                    .add_root(
                        &folder.to_string_lossy(),
                        &label_of(&folder),
                        volume,
                        file_types,
                    )
                    .await?;
                (id, true, Vec::new())
            }
        };
        for n in &names {
            if !picks.iter().any(|p| p.eq_ignore_ascii_case(n)) {
                picks.push(n.clone());
                out.added += 1;
            }
        }
        store.set_root_picks(&root_id, Some(&picks)).await?;
        // Dropping a photo in again brings back one that was removed from the library.
        let lowered: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
        store.clear_exclusions(&root_id, &lowered).await?;
        out.roots.push(AddedTo {
            root_id,
            created,
            paths,
        });
    }
    Ok(out)
}

/// Point a root at a new location (drive letter changed). Files stay linked by relative path.
pub async fn remap_root(store: &Store, root_id: &str, new_path: &Path) -> Result<(), RootError> {
    let new_path = clean(new_path);
    let s = source::stat(&new_path)
        .map_err(|_| RootError::NotAFolder(new_path.display().to_string()))?;
    if !s.is_dir {
        return Err(RootError::NotAFolder(new_path.display().to_string()));
    }
    store
        .update_root(
            root_id,
            Some(&new_path.to_string_lossy()),
            None,
            None,
            None,
            None,
            None,
        )
        .await?;
    Ok(())
}

fn label_of(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.display().to_string())
}

fn clean(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    let s = s.strip_prefix(r"\\?\").unwrap_or(&s);
    let trimmed = s.trim_end_matches(['\\', '/']);
    // Keep "D:\" for a drive root.
    if trimmed.len() == 2 && trimmed.ends_with(':') {
        PathBuf::from(format!("{trimmed}\\"))
    } else {
        PathBuf::from(trimmed)
    }
}
