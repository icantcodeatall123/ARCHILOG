//! Paths as the library keeps them. A library folder is kept the way its system writes it
//! (`D:\Photos`, `/Users/ada/Photos`). A file is kept relative to its folder, with backslashes on
//! every system, so that a library made on a PC opens on a Mac and the other way round: only the
//! folders have to be pointed to their new place (D-176).

use std::path::Path;

#[cfg(target_os = "macos")]
use unicode_normalization::UnicodeNormalization as _;

/// A backslash in a name, which macOS allows. Kept as another character, because here a backslash
/// separates folders. The private-use character is the one Cygwin takes for it: 0xF000 + the byte.
const NAMED_BACKSLASH: &str = "\u{F05C}";

/// A folder as macOS and Linux write it.
fn is_posix(root: &str) -> bool {
    root.starts_with('/')
}

/// The real path of a file: a library folder, and a path relative to it as the library keeps it.
pub fn join(root: &str, rel: &str) -> String {
    let top = root.trim_end_matches(['\\', '/']);
    if is_posix(root) {
        let rel = rel.replace('\\', "/").replace(NAMED_BACKSLASH, "\\");
        return match (top, rel.as_str()) {
            ("", _) => format!("/{rel}"),
            (_, "") => top.to_string(),
            _ => format!("{top}/{rel}"),
        };
    }
    if rel.is_empty() {
        top.to_string()
    } else {
        format!("{top}\\{rel}")
    }
}

/// A real path with backslashes between folders and nowhere else.
fn separated(path: &str) -> String {
    if !cfg!(windows) && is_posix(path) {
        path.replace('\\', NAMED_BACKSLASH).replace('/', "\\")
    } else {
        path.replace('/', "\\")
    }
}

/// A real path below `root` as the library keeps it. `root` itself is ''.
pub fn relative(root: &Path, abs: &Path) -> String {
    let below = abs.strip_prefix(root).unwrap_or(abs).to_string_lossy();
    // With the slash in front it is taken for a real path whatever is left of it.
    separated(&format!("/{below}"))
        .trim_matches('\\')
        .to_string()
}

/// What two spellings of one path or name have in common, for comparing and looking up: lowercase,
/// with backslashes, without the `\\?\` prefix or a separator at the end. Windows and macOS both
/// take names that differ only in capitals for one.
pub fn key(path: &str) -> String {
    let p = path.strip_prefix(r"\\?\").unwrap_or(path);
    // macOS also takes "é" as one character and as "e" with an accent for one name, and hands out
    // both: a folder lists it as it was written, a drop or a dialog may not.
    #[cfg(target_os = "macos")]
    let p = &p.nfc().collect::<String>();
    separated(p).trim_end_matches('\\').to_lowercase()
}

/// `abs` relative to `root`, in its own spelling, when it is `root` or below it however the two
/// are spelled.
pub fn below(root: &str, abs: &str) -> Option<String> {
    let (r, a) = (key(root), key(abs));
    if a != r && !a.strip_prefix(&r)?.starts_with('\\') {
        return None;
    }
    // By level and not by length: a letter can be longer in lowercase.
    let abs = abs.strip_prefix(r"\\?\").unwrap_or(abs);
    let levels = r.split('\\').count();
    let abs = separated(abs);
    let rest: Vec<&str> = abs
        .trim_end_matches('\\')
        .split('\\')
        .skip(levels)
        .collect();
    Some(rest.join("\\"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_kept_path_leads_to_the_file_on_either_system() {
        assert_eq!(join("D:\\Photos", "Kahn\\a.jpg"), "D:\\Photos\\Kahn\\a.jpg");
        assert_eq!(join("D:\\", "a.jpg"), "D:\\a.jpg");
        assert_eq!(join("D:\\Photos\\", ""), "D:\\Photos");
        assert_eq!(
            join("/Users/ada/Photos", "Kahn\\a.jpg"),
            "/Users/ada/Photos/Kahn/a.jpg"
        );
        assert_eq!(join("/Volumes/T7/", ""), "/Volumes/T7");
        assert_eq!(join("/", "a.jpg"), "/a.jpg");
    }

    #[cfg(not(windows))]
    #[test]
    fn a_backslash_in_a_name_is_not_a_folder() {
        let root = Path::new("/Users/ada/Photos");
        let odd = root.join("Kahn").join("a\\b.jpg");
        let kept = relative(root, &odd);
        assert_eq!(kept.matches('\\').count(), 1);
        assert_eq!(Path::new(&join("/Users/ada/Photos", &kept)), odd);
        assert_eq!(relative(root, root), "");
        let real = odd.to_string_lossy();
        assert_eq!(below("/Users/ada/Photos", &real).unwrap(), kept);
        assert_eq!(
            key(&real),
            format!("{}\\{}", key("/Users/ada/Photos"), key(&kept))
        );
    }

    #[test]
    fn spellings_of_one_path_have_one_key() {
        assert_eq!(key(r"\\?\D:\Photos\"), r"d:\photos");
        assert_eq!(key("D:/Photos"), r"d:\photos");
        assert_eq!(key("/Users/Ada"), r"\users\ada");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn an_accent_can_be_written_in_two_ways() {
        assert_eq!(key("/Säynätsalo"), key("/Sa\u{308}yna\u{308}tsalo"));
        assert_eq!(
            below("/Säynätsalo", "/Sa\u{308}yna\u{308}tsalo/Hall/a.jpg").unwrap(),
            "Hall\\a.jpg"
        );
    }

    #[test]
    fn below_keeps_the_spelling_and_needs_a_whole_level() {
        assert_eq!(
            below("D:\\Photos", "d:\\photos\\Kahn\\A.jpg").unwrap(),
            "Kahn\\A.jpg"
        );
        assert_eq!(below("D:\\Photos", "D:\\Photos").unwrap(), "");
        assert_eq!(below("D:\\", "D:\\a.jpg").unwrap(), "a.jpg");
        assert_eq!(
            below("/Users/ada", "/Users/ada/x/B.jpg").unwrap(),
            "x\\B.jpg"
        );
        assert!(below("D:\\Photos", "D:\\Photos2\\a.jpg").is_none());
        // İ takes more bytes in lowercase.
        assert_eq!(below("D:\\İzmir", "D:\\İzmir\\a.jpg").unwrap(), "a.jpg");
    }
}
