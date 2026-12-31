//! The ONLY module that reads files inside library roots. Read operations only (`filing` writes).
//!
//! - Files are opened with share flags for read, write, and delete, so other apps can open,
//!   save, rename, or delete them while Archilog reads. Handles close as soon as a read ends.
//! - Cloud placeholders (OneDrive and similar) are detected from attributes without opening
//!   them, so a scan never downloads them.
//! - Windows-specific calls live in the `platform` submodule.

use std::io::Read;
use std::path::{Path, PathBuf};

/// File facts read without opening the file's data.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Stat {
    pub size: u64,
    /// Last write time, Unix milliseconds.
    pub mtime_ms: i64,
    pub attributes: u32,
    pub is_dir: bool,
}

impl Stat {
    pub fn is_cloud_placeholder(&self) -> bool {
        is_cloud_placeholder(self.attributes)
    }
    pub fn is_hidden_or_system(&self) -> bool {
        self.attributes & (ATTR_HIDDEN | ATTR_SYSTEM) != 0
    }
}

/// Stable identity of a file on its volume (survives renames and moves on the same volume).
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct FileIdentity {
    pub volume_serial: u64,
    /// 128-bit file ID as 32 hex chars.
    pub file_id: String,
}

pub const ATTR_HIDDEN: u32 = 0x2;
pub const ATTR_SYSTEM: u32 = 0x4;
pub const ATTR_DIRECTORY: u32 = 0x10;
pub const ATTR_OFFLINE: u32 = 0x1000;
pub const ATTR_RECALL_ON_OPEN: u32 = 0x40000;
pub const ATTR_RECALL_ON_DATA_ACCESS: u32 = 0x400000;

/// Cloud placeholder attributes: reading (or for RECALL_ON_OPEN, opening) downloads the file.
pub fn is_cloud_placeholder(attributes: u32) -> bool {
    attributes & (ATTR_RECALL_ON_DATA_ACCESS | ATTR_RECALL_ON_OPEN | ATTR_OFFLINE) != 0
}

/// Read the whole file. Refuses cloud placeholders unless `allow_cloud`.
pub fn read_all(path: &Path, allow_cloud: bool) -> std::io::Result<Vec<u8>> {
    if !allow_cloud && stat(path)?.is_cloud_placeholder() {
        return Err(std::io::Error::other("cloud-only file (not downloaded)"));
    }
    let mut f = platform::open_read(path)?;
    let len = f.metadata().map(|m| m.len() as usize).unwrap_or(0);
    let mut buf = Vec::with_capacity(len);
    f.read_to_end(&mut buf)?;
    Ok(buf)
}

/// Open a file for reading, for one too large to hold in memory.
pub fn open(path: &Path) -> std::io::Result<std::fs::File> {
    platform::open_read(path)
}

/// The library keeps Windows paths. Other systems only run the tests and development.
pub fn here(path: &Path) -> PathBuf {
    if cfg!(windows) {
        path.to_owned()
    } else {
        PathBuf::from(path.to_string_lossy().replace('\\', "/"))
    }
}

/// Stat a path without opening it.
pub fn stat(path: &Path) -> std::io::Result<Stat> {
    platform::stat_no_open(path)
}

/// File identity. Opens a handle with attribute-read access only (no data read). Not called
/// for cloud placeholders.
pub fn identity(path: &Path) -> std::io::Result<FileIdentity> {
    platform::identity(path)
}

/// One directory entry from a listing, with facts from the directory itself (no open).
#[derive(Debug, Clone)]
pub struct Entry {
    pub path: PathBuf,
    pub name: String,
    pub stat: Stat,
}

/// List a directory. Facts come from the directory listing (FindNextFile), so no file is opened.
pub fn list_dir(dir: &Path) -> std::io::Result<Vec<Entry>> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(dir)? {
        let Ok(e) = e else { continue };
        let Ok(meta) = e.metadata() else { continue };
        out.push(Entry {
            path: e.path(),
            name: e.file_name().to_string_lossy().to_string(),
            stat: platform::stat_from_metadata(&meta),
        });
    }
    Ok(out)
}

/// True if the path exists (directory listing semantics, no open).
pub fn exists(path: &Path) -> bool {
    stat(path).is_ok()
}

#[cfg(windows)]
pub(crate) use platform::verbatim;

#[cfg(windows)]
mod platform {
    use std::fs::{File, Metadata, OpenOptions};
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::os::windows::io::AsRawHandle;
    use std::path::Path;

    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{
        FILE_ID_INFO, FileIdInfo, GetFileAttributesExW, GetFileExInfoStandard,
        GetFileInformationByHandleEx, WIN32_FILE_ATTRIBUTE_DATA,
    };
    use windows::core::PCWSTR;

    use super::{ATTR_DIRECTORY, FileIdentity, Stat};

    const FILE_SHARE_ALL: u32 = 0x1 | 0x2 | 0x4; // read | write | delete
    const FILE_READ_ATTRIBUTES: u32 = 0x80;
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const FILE_FLAG_SEQUENTIAL_SCAN: u32 = 0x0800_0000;
    /// 100-ns intervals between 1601-01-01 and 1970-01-01.
    const EPOCH_DIFF: u64 = 116_444_736_000_000_000;

    fn filetime_ms(ft: u64) -> i64 {
        (ft.saturating_sub(EPOCH_DIFF) / 10_000) as i64
    }

    /// `\\?\` form for Win32 calls so paths over 260 characters work.
    pub fn verbatim(path: &Path) -> Vec<u16> {
        let s = path.as_os_str();
        let mut w: Vec<u16> = s.encode_wide().collect();
        let prefixed = w.starts_with(&[b'\\' as u16, b'\\' as u16, b'?' as u16, b'\\' as u16]);
        if !prefixed && path.is_absolute() {
            let unc = w.starts_with(&[b'\\' as u16, b'\\' as u16]);
            let mut p: Vec<u16> = if unc {
                r"\\?\UNC\"
                    .encode_utf16()
                    .chain(w[2..].iter().copied())
                    .collect()
            } else {
                r"\\?\".encode_utf16().chain(w.iter().copied()).collect()
            };
            // Verbatim paths must use backslashes.
            for c in &mut p {
                if *c == b'/' as u16 {
                    *c = b'\\' as u16;
                }
            }
            w = p;
        }
        w.push(0);
        w
    }

    pub fn open_read(path: &Path) -> std::io::Result<File> {
        OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_ALL)
            .custom_flags(FILE_FLAG_SEQUENTIAL_SCAN)
            .open(path)
    }

    pub fn stat_no_open(path: &Path) -> std::io::Result<Stat> {
        let w = verbatim(path);
        let mut data = WIN32_FILE_ATTRIBUTE_DATA::default();
        // SAFETY: `w` is NUL-terminated and outlives the call; `data` is the right struct for
        // GetFileExInfoStandard.
        unsafe {
            GetFileAttributesExW(
                PCWSTR(w.as_ptr()),
                GetFileExInfoStandard,
                (&mut data as *mut WIN32_FILE_ATTRIBUTE_DATA).cast(),
            )
        }
        .map_err(|e| std::io::Error::from_raw_os_error(e.code().0 & 0xFFFF))?;
        let ft = (u64::from(data.ftLastWriteTime.dwHighDateTime) << 32)
            | u64::from(data.ftLastWriteTime.dwLowDateTime);
        Ok(Stat {
            size: (u64::from(data.nFileSizeHigh) << 32) | u64::from(data.nFileSizeLow),
            mtime_ms: filetime_ms(ft),
            attributes: data.dwFileAttributes,
            is_dir: data.dwFileAttributes & ATTR_DIRECTORY != 0,
        })
    }

    pub fn stat_from_metadata(m: &Metadata) -> Stat {
        Stat {
            size: m.file_size(),
            mtime_ms: filetime_ms(m.last_write_time()),
            attributes: m.file_attributes(),
            is_dir: m.is_dir(),
        }
    }

    pub fn identity(path: &Path) -> std::io::Result<FileIdentity> {
        let f = OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES)
            .share_mode(FILE_SHARE_ALL)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS)
            .open(path)?;
        let mut info = FILE_ID_INFO::default();
        // SAFETY: the handle is valid while `f` lives; the buffer is a FILE_ID_INFO.
        unsafe {
            GetFileInformationByHandleEx(
                HANDLE(f.as_raw_handle()),
                FileIdInfo,
                (&mut info as *mut FILE_ID_INFO).cast(),
                std::mem::size_of::<FILE_ID_INFO>() as u32,
            )
        }
        .map_err(|e| std::io::Error::from_raw_os_error(e.code().0 & 0xFFFF))?;
        let hex: String = info
            .FileId
            .Identifier
            .iter()
            .rev()
            .map(|b| format!("{b:02x}"))
            .collect();
        Ok(FileIdentity {
            volume_serial: info.VolumeSerialNumber,
            file_id: hex,
        })
    }
}

#[cfg(not(windows))]
mod platform {
    use std::fs::{File, Metadata};
    use std::path::Path;

    use super::{FileIdentity, Stat, here};

    pub fn open_read(path: &Path) -> std::io::Result<File> {
        File::open(here(path))
    }

    pub fn stat_no_open(path: &Path) -> std::io::Result<Stat> {
        Ok(stat_from_metadata(&std::fs::metadata(here(path))?))
    }

    pub fn stat_from_metadata(m: &Metadata) -> Stat {
        let mtime_ms = m
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        Stat {
            size: m.len(),
            mtime_ms,
            attributes: 0,
            is_dir: m.is_dir(),
        }
    }

    pub fn identity(path: &Path) -> std::io::Result<FileIdentity> {
        use std::os::unix::fs::MetadataExt;
        let m = std::fs::metadata(here(path))?;
        Ok(FileIdentity {
            volume_serial: m.dev(),
            file_id: format!("{:032x}", m.ino()),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_while_another_handle_writes_and_deletes() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.jpg");
        std::fs::write(&p, b"hello").unwrap();
        // Keep a read handle open through our own API and prove others can still rename it.
        let f = platform::open_read(&p).unwrap();
        let moved = dir.path().join("b.jpg");
        std::fs::rename(&p, &moved).expect("rename while Archilog holds a handle");
        drop(f);
        assert_eq!(read_all(&moved, false).unwrap(), b"hello");
        let s = stat(&moved).unwrap();
        assert_eq!(s.size, 5);
        assert!(!s.is_cloud_placeholder());
        let id1 = identity(&moved).unwrap();
        let again = dir.path().join("c.jpg");
        std::fs::rename(&moved, &again).unwrap();
        assert_eq!(identity(&again).unwrap(), id1, "file id survives a rename");
    }

    #[test]
    fn detects_cloud_attributes() {
        assert!(is_cloud_placeholder(ATTR_RECALL_ON_DATA_ACCESS));
        assert!(is_cloud_placeholder(ATTR_RECALL_ON_OPEN | 0x20));
        assert!(is_cloud_placeholder(ATTR_OFFLINE));
        assert!(!is_cloud_placeholder(0x20));
    }

    #[test]
    fn handles_long_unicode_paths() {
        let dir = tempfile::tempdir().unwrap();
        let mut p = dir.path().to_path_buf();
        for i in 0..12 {
            p.push(format!("Säynätsalo-Rathaus-Ålvaro-{i:02}"));
        }
        std::fs::create_dir_all(&p).unwrap();
        let f = p.join("Zürich – Haus der Farbe – 写真.jpg");
        std::fs::write(&f, b"x").unwrap();
        assert!(f.as_os_str().len() > 300);
        assert_eq!(stat(&f).unwrap().size, 1);
        assert_eq!(read_all(&f, false).unwrap(), b"x");
        assert!(identity(&f).is_ok());
        let listed = list_dir(&p).unwrap();
        assert_eq!(listed.len(), 1);
    }
}
