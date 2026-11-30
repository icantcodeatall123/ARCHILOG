//! The disk cache for thumbnails, previews, and crops in %LOCALAPPDATA%\Archilog\cache.
//! Allowlisted writer (docs/DATA_SAFETY.md): every write is checked to land inside the cache
//! folder and outside every library root.

use std::io::Write;
use std::path::{Path, PathBuf};

use parking_lot::RwLock;

#[derive(Debug, thiserror::Error)]
pub enum CacheError {
    #[error("refusing to write outside the cache folder: {0}")]
    OutsideCache(String),
    #[error("refusing to write inside a library root: {0}")]
    InsideRoot(String),
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
}

pub struct DiskCache {
    root: PathBuf,
    roots: RwLock<Vec<String>>,
}

impl DiskCache {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            roots: RwLock::new(vec![]),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Library roots the cache must never write into (lowercased paths).
    pub fn set_library_roots(&self, roots: Vec<String>) {
        *self.roots.write() = roots.into_iter().map(|r| normalize(&r)).collect();
    }

    /// Relative cache path for an entry: `<kind>/<2-char shard>/<name>`.
    pub fn relative_path(kind: &str, owner_id: &str, name: &str) -> PathBuf {
        let shard: String = owner_id
            .chars()
            .rev()
            .filter(|c| c.is_ascii_alphanumeric())
            .take(2)
            .collect();
        PathBuf::from(kind).join(shard).join(name)
    }

    pub fn absolute(&self, rel: &Path) -> PathBuf {
        self.root.join(rel)
    }

    fn check(&self, path: &Path) -> Result<(), CacheError> {
        use std::path::Component;
        if path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
        {
            return Err(CacheError::OutsideCache(path.display().to_string()));
        }
        let p = normalize(&path.to_string_lossy());
        let root = normalize(&self.root.to_string_lossy());
        if !p.starts_with(&format!("{root}\\")) {
            return Err(CacheError::OutsideCache(path.display().to_string()));
        }
        for r in self.roots.read().iter() {
            if p == *r || p.starts_with(&format!("{r}\\")) {
                return Err(CacheError::InsideRoot(path.display().to_string()));
            }
        }
        Ok(())
    }

    /// Write atomically (temp file + rename) inside the cache folder.
    pub fn write(&self, rel: &Path, bytes: &[u8]) -> Result<PathBuf, CacheError> {
        let path = self.absolute(rel);
        self.check(&path)?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension(format!(
            "{}.tmp{}",
            path.extension().and_then(|e| e.to_str()).unwrap_or(""),
            std::process::id()
        ));
        {
            let mut f = std::fs::File::create(&tmp)?;
            f.write_all(bytes)?;
            f.flush()?;
        }
        std::fs::rename(&tmp, &path)?;
        Ok(path)
    }

    pub fn read(&self, rel: &Path) -> Option<Vec<u8>> {
        std::fs::read(self.absolute(rel)).ok()
    }

    pub fn remove(&self, rel: &Path) -> Result<(), CacheError> {
        let path = self.absolute(rel);
        self.check(&path)?;
        match std::fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.into()),
        }
    }

    /// Delete everything in the cache folder (the folder itself stays).
    pub fn clear(&self) -> Result<(), CacheError> {
        let Ok(entries) = std::fs::read_dir(&self.root) else {
            return Ok(());
        };
        for e in entries.flatten() {
            let p = e.path();
            self.check(&p)?;
            if p.is_dir() {
                std::fs::remove_dir_all(&p)?;
            } else {
                std::fs::remove_file(&p)?;
            }
        }
        Ok(())
    }

    /// Total bytes on disk.
    pub fn size_on_disk(&self) -> u64 {
        fn walk(p: &Path) -> u64 {
            let Ok(rd) = std::fs::read_dir(p) else {
                return 0;
            };
            rd.flatten()
                .map(|e| match e.metadata() {
                    Ok(m) if m.is_dir() => walk(&e.path()),
                    Ok(m) => m.len(),
                    Err(_) => 0,
                })
                .sum()
        }
        walk(&self.root)
    }
}

fn normalize(p: &str) -> String {
    let p = p.strip_prefix(r"\\?\").unwrap_or(p);
    p.replace('/', "\\").trim_end_matches('\\').to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_only_inside_cache_and_outside_roots() {
        let dir = tempfile::tempdir().unwrap();
        let cache = DiskCache::new(dir.path().join("cache"));
        let rel = DiskCache::relative_path("thumbs", "abc123", "abc123-512.jpg");
        let p = cache.write(&rel, b"x").unwrap();
        assert!(p.exists());
        assert_eq!(cache.read(&rel).unwrap(), b"x");
        assert!(cache.write(Path::new("..\\escape.jpg"), b"x").is_err());
        cache.set_library_roots(vec![
            dir.path()
                .join("cache")
                .join("thumbs")
                .display()
                .to_string(),
        ]);
        assert!(matches!(
            cache.write(&rel, b"y"),
            Err(CacheError::InsideRoot(_))
        ));
    }
}
