//! Adding and remapping roots.

use std::path::{Path, PathBuf};

use archilog_store::Store;
use archilog_store::index_db::normalize_root;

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

/// Validate and register a root. Returns its id.
pub async fn add_root(
    store: &Store,
    path: &Path,
    file_types: &[String],
) -> Result<String, RootError> {
    let path = clean(path);
    let s = source::stat(&path).map_err(|_| RootError::NotAFolder(path.display().to_string()))?;
    if !s.is_dir {
        return Err(RootError::NotAFolder(path.display().to_string()));
    }
    let lower = normalize_root(&path.to_string_lossy());
    for r in store.roots().await? {
        let other = normalize_root(&r.path);
        if other == lower {
            return Err(RootError::AlreadyAdded(r.path));
        }
        if lower.starts_with(&format!("{other}\\")) {
            return Err(RootError::InsideRoot(r.path));
        }
        if other.starts_with(&format!("{lower}\\")) {
            return Err(RootError::ContainsRoot(r.path));
        }
    }
    let volume = source::identity(&path).ok().map(|i| i.volume_serial);
    let label = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.display().to_string());
    Ok(store
        .add_root(&path.to_string_lossy(), &label, volume, file_types)
        .await?)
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
