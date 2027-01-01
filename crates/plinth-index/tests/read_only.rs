//! The read-only guarantee (docs/DATA_SAFETY.md): no file-write call may appear in the
//! workspace source outside the allowlisted modules. Test code (`tests/`, `#[cfg(test)]`
//! modules) is exempt.

use std::path::{Path, PathBuf};

/// Calls that create, modify, move, or delete files or folders.
const WRITE_CALLS: &[&str] = &[
    "fs::write",
    "File::create",
    "File::create_new",
    ".write(true)",
    ".append(true)",
    ".create(true)",
    ".create_new(true)",
    ".truncate(true)",
    "fs::rename",
    "fs::copy",
    "remove_file",
    "remove_dir",
    "create_dir",
    "set_permissions",
    "fs::hard_link",
    "renamex_np",
    "renameat2",
    "os::unix::fs::symlink",
    "os::windows::fs::symlink",
    "DeleteFileW",
    "MoveFileExW",
    "MoveFileW",
    "CopyFileW",
    "CopyFile2",
    "SetFileAttributesW",
    "GENERIC_WRITE",
    "FILE_GENERIC_WRITE",
    "VACUUM INTO",
];

/// Modules allowed to write, and where they write. Changing this list needs a DECISIONS.md entry.
const ALLOWLIST: &[&str] = &[
    // Photos Plinth brought in itself: copied off a card, and named after their work (D-173).
    // It never overwrites, and deletes a file only once a copy was read back and is the same.
    "crates/plinth-index/src/filing.rs",
    // Database backups and restore: %APPDATA%\Plinth\backups
    "crates/plinth-store/src/backup.rs",
    // Thumbnail, preview, and crop cache: %LOCALAPPDATA%\Plinth\cache
    "crates/plinth-media/src/cache.rs",
    // Plinth's own folders
    "src-tauri/src/paths.rs",
    // Moves Plinth's own folders from the app's first name to the new one (D-182)
    "src-tauri/src/moved.rs",
    // Backup and restore commands: %APPDATA%\Plinth\backups
    "src-tauri/src/backup.rs",
    // Exports: only to a target picked in a save dialog
    "src-tauri/src/export.rs",
    // In-app updates: Plinth's own program files in its install folder (D-063)
    "src-tauri/src/update.rs",
    // Cache housekeeping: %LOCALAPPDATA%\Plinth\cache
    "src-tauri/src/cache.rs",
    // Synthetic demo library: a temp folder that is never a root
    "src-tauri/src/devtools/synthetic.rs",
    // Fixture generator for the media tests (writes into its own tests/fixtures)
    "crates/plinth-media/examples/",
];

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("..")
}

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    for e in rd.flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().to_string();
        if p.is_dir() {
            if matches!(name.as_str(), "target" | "tests" | "node_modules" | "gen") {
                continue;
            }
            rust_files(&p, out);
        } else if name.ends_with(".rs") {
            out.push(p);
        }
    }
}

/// Source without `#[cfg(test)]` modules and comments.
fn production_code(src: &str) -> String {
    let cut = src.find("#[cfg(test)]").unwrap_or(src.len());
    src[..cut]
        .lines()
        .map(|l| match l.find("//") {
            Some(i) => &l[..i],
            None => l,
        })
        .collect::<Vec<_>>()
        .join("\n")
}

#[test]
fn no_file_writes_outside_the_allowlist() {
    let root = workspace_root();
    let mut files = Vec::new();
    for dir in ["crates", "src-tauri/src", "src-tauri/build.rs"] {
        let p = root.join(dir);
        if p.is_file() {
            files.push(p);
        } else {
            rust_files(&p, &mut files);
        }
    }
    assert!(files.len() > 20, "scanned too few files: {}", files.len());
    let mut violations = Vec::new();
    for f in files {
        let rel = f
            .strip_prefix(&root)
            .unwrap()
            .to_string_lossy()
            .replace('\\', "/");
        if ALLOWLIST
            .iter()
            .any(|a| rel == *a || (a.ends_with('/') && rel.starts_with(a)))
        {
            continue;
        }
        let code = production_code(&std::fs::read_to_string(&f).unwrap());
        for call in WRITE_CALLS {
            if code.contains(call) {
                violations.push(format!("{rel}: {call}"));
            }
        }
    }
    assert!(
        violations.is_empty(),
        "file-write calls outside the allowlist (see docs/DATA_SAFETY.md):\n{}",
        violations.join("\n")
    );
}

#[test]
fn the_check_catches_a_planted_write() {
    let code = production_code(
        "fn f() { std::fs::write(p, b) } // ok\n#[cfg(test)] mod t { fn g() { std::fs::rename(a, b) } }",
    );
    assert!(code.contains("fs::write"));
    assert!(!code.contains("fs::rename"));
}
