//! The only code that writes in library folders, and only for photos Plinth brought in itself
//! (D-173): copying them off a card, and giving them the name and the folder of their work.
//!
//! What holds for every call here:
//! - Nothing is ever overwritten. A name that is taken is an error, also when another program
//!   takes it at the same moment.
//! - A file is deleted in one case: another file was read back and is the same, byte for byte.
//!   `Checked` is the proof of that, and the only thing that can delete.
//! - A folder is deleted only when it is empty. On macOS one with nothing but Finder's `.DS_Store`
//!   is empty too, and that file goes with it.

use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use plinth_core::paths::key;
use plinth_media::hash::ContentHasher;

use crate::source::{self, Stat};

/// The end of the name of a copy that isn't finished.
const PART: &str = ".plinth-part";

/// What a camera or an editor puts beside a photo under the same name: the raw file, the other
/// half of a live photo, edits, a sound note. They go where the photo goes.
const BESIDE: &[&str] = &[
    "3fr", "aae", "arw", "cr2", "cr3", "crw", "dng", "erf", "iiq", "mov", "mp4", "mrw", "nef",
    "nrw", "orf", "pef", "raf", "raw", "rw2", "rwl", "srw", "thm", "wav", "x3f", "xmp",
];

/// A photo and what belongs to it, in one folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Group {
    pub photo: PathBuf,
    pub beside: Vec<PathBuf>,
}

/// The name of a file without the extension that says what it is: "DSCF1" of "DSCF1.RAF.xmp" too.
fn split_name(name: &str) -> (&str, &str) {
    let Some((mut stem, mut ext)) = name.rsplit_once('.') else {
        return (name, "");
    };
    if ext.eq_ignore_ascii_case("xmp")
        && let Some((s, inner)) = stem.rsplit_once('.')
        && (2..=5).contains(&inner.len())
        && inner.chars().all(|c| c.is_ascii_alphanumeric())
    {
        ext = &name[s.len() + 1..];
        stem = s;
    }
    (stem, ext)
}

pub fn stem_of(path: &Path) -> String {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    split_name(&name).0.to_owned()
}

/// Whether a file with this name is one that comes with a photo.
pub fn is_beside(name: &str) -> bool {
    name.rsplit_once('.')
        .is_some_and(|(_, e)| BESIDE.contains(&e.to_ascii_lowercase().as_str()))
}

/// The photo with everything beside it that is there now.
pub fn group_of(photo: &Path) -> io::Result<Group> {
    let stem = key(&stem_of(photo));
    let folder = photo.parent().unwrap_or(Path::new(""));
    let beside = source::list_dir(folder)?
        .into_iter()
        .filter(|e| !e.stat.is_dir && is_beside(&e.name))
        .filter(|e| key(split_name(&e.name).0) == stem)
        .map(|e| e.path)
        .collect();
    Ok(Group {
        photo: photo.to_owned(),
        beside,
    })
}

impl Group {
    pub fn files(&self) -> impl Iterator<Item = &PathBuf> {
        std::iter::once(&self.photo).chain(&self.beside)
    }

    /// Where each file goes when the group is put in `folder` under the name `stem`.
    pub fn renamed(&self, folder: &Path, stem: &str) -> Vec<(PathBuf, PathBuf)> {
        self.files()
            .map(|from| {
                let name = from.file_name().unwrap_or_default().to_string_lossy();
                let to = match split_name(&name).1 {
                    "" => stem.to_owned(),
                    ext => format!("{stem}.{ext}"),
                };
                (from.clone(), folder.join(to))
            })
            .collect()
    }
}

/// The names, without extension, that are taken in a folder, as `paths::key` writes them.
pub fn taken(folder: &Path) -> Vec<String> {
    source::list_dir(folder)
        .unwrap_or_default()
        .iter()
        .map(|e| key(split_name(&e.name).0))
        .collect()
}

/// A file of which a copy was read back and is the same. Only this can delete it.
#[must_use]
#[derive(Debug)]
pub struct Checked {
    original: PathBuf,
    stat: Stat,
}

impl Checked {
    pub fn remove_original(self) -> io::Result<()> {
        if source::stat(&self.original)? != self.stat {
            return Err(io::Error::other("the file changed after it was copied"));
        }
        // What "protect" on a camera sets. Newer versions of Rust delete such a file too.
        if is_protected(&fs::metadata(&self.original)?) {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "the photo is protected",
            ));
        }
        fs::remove_file(&self.original)
    }
}

fn is_protected(file: &fs::Metadata) -> bool {
    // macOS shows the mark of the camera as "Locked", and not in the permissions.
    #[cfg(target_os = "macos")]
    if std::os::macos::fs::MetadataExt::st_flags(file) & libc::UF_IMMUTABLE != 0 {
        return true;
    }
    file.permissions().readonly()
}

fn pipe(from: &mut impl Read, mut to: impl Write) -> io::Result<String> {
    let mut hash = ContentHasher::default();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = from.read(&mut buf)?;
        if n == 0 {
            return Ok(hash.finish());
        }
        hash.update(&buf[..n]);
        to.write_all(&buf[..n])?;
    }
}

/// Copy a file to a name that is free, with its date, and read the copy back.
pub fn copy(from: &Path, to: &Path) -> io::Result<Checked> {
    let mut part = to.to_owned().into_os_string();
    part.push(PART);
    let part = PathBuf::from(part);
    let made = (|| {
        let stat = source::stat(from)?;
        let mut original = source::open(from)?;
        let mut out = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&part)?;
        let hash = pipe(&mut original, &mut out)?;
        if let Ok(t) = original.metadata().and_then(|m| m.modified()) {
            out.set_modified(t)?;
        }
        out.sync_all()?;
        drop(out);
        if pipe(&mut source::open(&part)?, io::sink())? != hash {
            return Err(io::Error::other("the copy is not the same as the file"));
        }
        platform::rename(&part, to)?;
        Ok(Checked {
            original: from.to_owned(),
            stat,
        })
    })();
    if made.is_err() {
        let _ = fs::remove_file(&part);
    }
    made
}

/// Copy a group to names that are free: all of it, or nothing.
pub fn copy_group(copies: &[(PathBuf, PathBuf)]) -> io::Result<Vec<Checked>> {
    let mut done = Vec::new();
    for (from, to) in copies {
        match copy(from, to) {
            Ok(c) => done.push(c),
            Err(e) => {
                for (_, to) in &copies[..done.len()] {
                    let _ = fs::remove_file(to);
                }
                return Err(e);
            }
        }
    }
    Ok(done)
}

/// Whether two paths lead to one file. Also yes when nothing can tell: the answer decides if a
/// file may go, and one that is its own copy must not.
fn is_one_file(a: &Path, b: &Path) -> bool {
    let id = |p: &Path| source::identity(p).ok();
    let path = |p: &Path| fs::canonicalize(p).ok();
    match (id(a), id(b), path(a), path(b)) {
        (Some(a), Some(b), _, _) => a == b,
        (_, _, Some(a), Some(b)) => a == b,
        _ => true,
    }
}

/// Compare a file with one that is there already. None when they differ, or are one file.
pub fn same(original: &Path, copy: &Path) -> io::Result<Option<Checked>> {
    if is_one_file(original, copy) {
        return Ok(None);
    }
    let stat = source::stat(original)?;
    let a = pipe(&mut source::open(original)?, io::sink())?;
    let b = pipe(&mut source::open(copy)?, io::sink())?;
    Ok((a == b).then(|| Checked {
        original: original.to_owned(),
        stat,
    }))
}

/// Give a file a name that is free, also on another drive.
pub fn rename(from: &Path, to: &Path) -> io::Result<()> {
    match platform::rename(from, to) {
        Err(e) if e.kind() == io::ErrorKind::CrossesDevices => {
            let done = copy(from, to)?.remove_original();
            if done.is_err() {
                // The file could not leave, so it stays the only one.
                let _ = fs::remove_file(to);
            }
            done
        }
        done => done,
    }
}

/// Move a whole group. When one file can't go, those that went come back: a photo and its raw
/// file are never apart.
pub fn move_group(moves: &[(PathBuf, PathBuf)]) -> io::Result<()> {
    for (i, (from, to)) in moves.iter().enumerate() {
        if let Err(e) = rename(from, to) {
            for (from, to) in moves[..i].iter().rev() {
                if let Err(e) = rename(to, from) {
                    tracing::error!("{} could not go back: {e}", to.display());
                }
            }
            return Err(e);
        }
    }
    Ok(())
}

/// Make a folder below `top`, with the capitals it is written with. Windows and macOS take "Starry
/// night" and "Starry Night" for one folder, so the one that is there may have to be renamed.
pub fn make_folder(folder: &Path, top: &Path) -> io::Result<()> {
    let mut at = top.to_owned();
    let one = cfg!(any(windows, target_os = "macos"));
    if let (true, Ok(below)) = (one, folder.strip_prefix(top)) {
        for level in below.iter() {
            let name = level.to_string_lossy();
            let other = source::list_dir(&at)
                .unwrap_or_default()
                .into_iter()
                .find(|e| e.stat.is_dir && e.name != name && key(&e.name) == key(&name));
            at.push(level);
            if let Some(e) = other {
                let _ = platform::rename(&e.path, &at);
            }
        }
    }
    fs::create_dir_all(folder)
}

/// Remove a folder that has become empty, and those around it, up to `top` (which stays).
pub fn drop_empty(folder: &Path, top: &Path) {
    for f in folder.ancestors() {
        if f == top || !f.starts_with(top) || !remove_empty(f) {
            return;
        }
    }
}

fn remove_empty(folder: &Path) -> bool {
    // Finder leaves this in every folder that was ever open in a window. It has the look of that
    // window, and no folder that somebody looked at would ever go.
    const LOOKS: &str = ".DS_Store";
    if cfg!(target_os = "macos")
        && let Ok(entries) = fs::read_dir(folder)
        && entries
            .map(|e| e.map(|e| e.file_name()))
            .collect::<io::Result<Vec<_>>>()
            .is_ok_and(|names| names == [LOOKS])
    {
        let _ = fs::remove_file(folder.join(LOOKS));
    }
    fs::remove_dir(folder).is_ok()
}

/// Remove copies that were cut off, when Plinth closed or the power went.
pub fn sweep(folder: &Path) {
    for e in source::list_dir(folder).unwrap_or_default() {
        let old = format!(".{}-part", plinth_core::OLD_NAME.to_lowercase());
        if !e.stat.is_dir && (e.name.ends_with(PART) || e.name.ends_with(&old)) {
            let _ = fs::remove_file(e.path);
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::io;
    use std::path::Path;

    use windows::Win32::Storage::FileSystem::{MOVE_FILE_FLAGS, MoveFileExW};
    use windows::core::PCWSTR;

    /// Not `fs::rename`: that one replaces a file that is there.
    pub fn rename(from: &Path, to: &Path) -> io::Result<()> {
        let (from, to) = (crate::source::verbatim(from), crate::source::verbatim(to));
        // SAFETY: both strings end with NUL and outlive the call.
        unsafe {
            MoveFileExW(
                PCWSTR(from.as_ptr()),
                PCWSTR(to.as_ptr()),
                MOVE_FILE_FLAGS(0),
            )
        }
        .map_err(|e| io::Error::from_raw_os_error(e.code().0 & 0xFFFF))
    }
}

#[cfg(not(windows))]
mod platform {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::MetadataExt;
    use std::path::Path;
    use std::{fs, io};

    /// Not `fs::rename`: that one replaces a file that is there.
    pub fn rename(from: &Path, to: &Path) -> io::Result<()> {
        match exclusive(from, to) {
            // Only the capitals or the accents change, and the name that is taken is its own.
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists && is_respelled(from, to) => {
                fs::rename(from, to)
            }
            // Memory cards, USB sticks (exFAT, FAT) and network drives have no such call.
            Err(e) if matches!(e.raw_os_error(), Some(libc::ENOTSUP | libc::EINVAL)) => {
                claimed(from, to)
            }
            done => done,
        }
    }

    fn exclusive(from: &Path, to: &Path) -> io::Result<()> {
        let from = CString::new(from.as_os_str().as_bytes())?;
        let to = CString::new(to.as_os_str().as_bytes())?;
        // SAFETY: both strings end with NUL and outlive the call.
        #[cfg(target_os = "macos")]
        let failed = unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) };
        // SAFETY: as above.
        #[cfg(not(target_os = "macos"))]
        let failed = unsafe {
            libc::renameat2(
                libc::AT_FDCWD,
                from.as_ptr(),
                libc::AT_FDCWD,
                to.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        };
        if failed == 0 {
            Ok(())
        } else {
            Err(io::Error::last_os_error())
        }
    }

    fn is_respelled(from: &Path, to: &Path) -> bool {
        let id = |p: &Path| fs::symlink_metadata(p).ok().map(|m| (m.dev(), m.ino()));
        let name = |p: &Path| super::key(&p.to_string_lossy());
        name(from) == name(to) && id(from).is_some() && id(from) == id(to)
    }

    /// Take the name with something empty, which fails when it is taken, and put the file over it.
    pub(super) fn claimed(from: &Path, to: &Path) -> io::Result<()> {
        if fs::symlink_metadata(from)?.is_dir() {
            fs::create_dir(to)?;
            // Fails when somebody put a file in it since.
            return fs::rename(from, to).inspect_err(|_| {
                let _ = fs::remove_dir(to);
            });
        }
        fs::File::create_new(to)?;
        fs::rename(from, to).inspect_err(|_| {
            let _ = fs::remove_file(to);
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = source::list_dir(dir)
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        v.sort();
        v
    }

    #[test]
    fn a_copy_is_checked_dated_and_never_over_something() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("card/a.jpg"), dir.path().join("Art/a.jpg"));
        write(&from, "photo");
        let taken =
            std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        fs::File::options()
            .write(true)
            .open(&from)
            .unwrap()
            .set_modified(taken)
            .unwrap();
        make_folder(&dir.path().join("Art"), dir.path()).unwrap();
        let checked = copy(&from, &to).unwrap();
        assert_eq!(fs::read(&to).unwrap(), b"photo");
        assert_eq!(source::stat(&to).unwrap().mtime_ms, 1_700_000_000_000);
        checked.remove_original().unwrap();
        assert!(!from.exists());

        write(&from, "another");
        assert!(copy(&from, &to).is_err());
        assert!(rename(&from, &to).is_err());
        assert_eq!(fs::read(&to).unwrap(), b"photo");
        assert_eq!(names(&dir.path().join("Art")), ["a.jpg"], "no part is left");
    }

    #[test]
    fn a_file_that_changed_since_is_not_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let from = dir.path().join("a.jpg");
        write(&from, "photo");
        let checked = copy(&from, &dir.path().join("b.jpg")).unwrap();
        write(&from, "edited in the meantime");
        assert!(checked.remove_original().is_err());
        assert!(from.exists());

        let checked = copy(&from, &dir.path().join("c.jpg")).unwrap();
        let mut protect = fs::metadata(&from).unwrap().permissions();
        protect.set_readonly(true);
        fs::set_permissions(&from, protect).unwrap();
        assert!(checked.remove_original().is_err(), "protected");
        assert!(from.exists());
        assert!(same(&from, &dir.path().join("b.jpg")).unwrap().is_none());
        let around = dir.path().join("x/../a.jpg");
        fs::create_dir(dir.path().join("x")).unwrap();
        assert!(same(&from, &around).unwrap().is_none(), "its own copy");
    }

    #[test]
    fn what_belongs_to_a_photo_goes_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        for n in [
            "DSCF1.JPG",
            "DSCF1.RAF",
            "DSCF1.RAF.xmp",
            "dscf1.xmp",
            "DSCF10.RAF",
            "DSCF1.txt",
        ] {
            write(&d.join("in").join(n), n);
        }
        let g = group_of(&d.join("in/DSCF1.JPG")).unwrap();
        assert_eq!(g.beside.len(), 3);
        let to = d.join("Work");
        make_folder(&to, d).unwrap();
        move_group(&g.renamed(&to, "St. Peter's (1626)")).unwrap();
        assert_eq!(
            names(&to),
            [
                "St. Peter's (1626).JPG",
                "St. Peter's (1626).RAF",
                "St. Peter's (1626).RAF.xmp",
                "St. Peter's (1626).xmp"
            ]
        );
        assert_eq!(names(&d.join("in")), ["DSCF1.txt", "DSCF10.RAF"]);
        // The dots in the new name are not taken for an extension.
        assert_eq!(
            stem_of(&to.join("St. Peter's (1626).JPG")),
            "St. Peter's (1626)"
        );
    }

    #[test]
    fn a_group_that_can_not_go_whole_stays_whole() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        write(&d.join("in/a.jpg"), "photo");
        write(&d.join("in/a.raf"), "raw");
        write(&d.join("out/b.raf"), "someone else's");
        let g = group_of(&d.join("in/a.jpg")).unwrap();
        assert!(move_group(&g.renamed(&d.join("out"), "b")).is_err());
        assert_eq!(names(&d.join("in")), ["a.jpg", "a.raf"]);
        assert_eq!(names(&d.join("out")), ["b.raf"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_drive_without_the_safe_rename_does_not_overwrite_either() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        write(&d.join("a.jpg"), "photo");
        write(&d.join("b.jpg"), "another");
        assert!(platform::claimed(&d.join("a.jpg"), &d.join("b.jpg")).is_err());
        assert!(platform::claimed(&d.join("gone.jpg"), &d.join("c.jpg")).is_err());
        platform::claimed(&d.join("a.jpg"), &d.join("c.jpg")).unwrap();
        assert_eq!(names(d), ["b.jpg", "c.jpg"]);
        assert_eq!(fs::read(d.join("c.jpg")).unwrap(), b"photo");
        write(&d.join("One/x.jpg"), "x");
        write(&d.join("Two/y.jpg"), "y");
        assert!(platform::claimed(&d.join("One"), &d.join("Two")).is_err());
        platform::claimed(&d.join("One"), &d.join("Three")).unwrap();
        assert_eq!(names(&d.join("Three")), ["x.jpg"]);
        assert_eq!(names(&d.join("Two")), ["y.jpg"]);
    }

    #[test]
    fn a_folder_gets_the_capitals_of_the_work() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        write(&d.join("Starry night/a.jpg"), "photo");
        make_folder(&d.join("Starry Night"), d).unwrap();
        if cfg!(any(windows, target_os = "macos")) {
            assert_eq!(names(d), ["Starry Night"]);
            assert_eq!(names(&d.join("Starry Night")), ["a.jpg"]);
        } else {
            assert_eq!(names(d), ["Starry Night", "Starry night"]);
        }
    }

    #[test]
    fn only_empty_folders_go() {
        let dir = tempfile::tempdir().unwrap();
        let top = dir.path().join("Art");
        write(&top.join("Keep/note.txt"), "x");
        fs::create_dir_all(top.join("Keep/Museum/Work")).unwrap();
        drop_empty(&top.join("Keep/Museum/Work"), &top);
        assert_eq!(names(&top.join("Keep")), ["note.txt"]);
        fs::create_dir_all(top.join("Only")).unwrap();
        drop_empty(&top.join("Only"), &top);
        assert!(top.exists() && !top.join("Only").exists());
        write(&top.join("cut.jpg.plinth-part"), "x");
        sweep(&top);
        assert_eq!(names(&top), ["Keep"]);
    }
}
