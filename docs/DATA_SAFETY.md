# Data safety

Your folders are the source of truth for image files. Plinth reads them and never changes them, with one exception you start yourself: photos you import from a memory card (section 7).

## 1. The read-only rules

1. Plinth never writes, renames, moves, or deletes a file or folder inside a root, except a photo it imported itself (section 7).
2. Everything Plinth creates lives in its own folders:
   - `%APPDATA%\Plinth\library.db` (+ `-wal`, `-shm`): the database
   - `%APPDATA%\Plinth\backups\`: database backups
   - `%APPDATA%\Plinth\logs\`: rolling logs
   - `%LOCALAPPDATA%\Plinth\cache\`: thumbnails, previews, crops

   On a Mac these are `~/Library/Application Support/Plinth/` and, for the cache, `~/Library/Caches/Plinth/`. Nothing of it is in iCloud. This document names the Windows folders.
3. Originals are never re-encoded, rotated, or stripped. EXIF orientation is applied in memory when reading or displaying.
4. "Remove from library" deletes the index rows for that image (its locations, tags, and boxes) and writes an `exclusions` row per path so a rescan does not add it again. The files are untouched, and the action can be undone (D-027).
5. A file outside Plinth's folders is created only by an export you start, at a target you pick in a save dialog (Export snip as PNG, export a collection, export JSON or CSV), or by an import into your import folders (section 7).
6. Files in roots are opened for reading with `FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE`, so Photoshop, Explorer, or a sync client can read, save, rename, or delete them while Plinth has them open. Handles are closed as soon as the read is done. macOS has no such locks: an open file never stops another app.
7. Cloud placeholders are not downloaded during a scan (section 5).

## 2. Enforcement in code

- `plinth-index::source` is the only module that reads files inside roots. It exposes read-only functions: `metadata`, `read_header`, `read_all`, `open` (a reader with share flags). There is no write function in it.
- `plinth-index::filing` is the only module that writes inside roots, and only for imported photos.
- `crates/plinth-index/tests/read_only.rs` scans every `.rs` file in `crates/` and `src-tauri/src/` for write calls:
  `fs::write`, `File::create`, `OpenOptions` with `.write(true)` / `.append(true)` / `.create(true)`, `fs::rename`, `fs::copy`, `remove_file`, `remove_dir`, `remove_dir_all`, `create_dir`, `create_dir_all`, `set_permissions`, `tokio::fs` equivalents, and `std::fs::OpenOptions::new().write`.
  The test fails if one of them appears in a file outside the allowlist below.
- Allowlisted modules (each writes only inside Plinth's own folders, to an export target chosen in a save dialog, or for an import):

| Module | Why it writes | Where |
| --- | --- | --- |
| `plinth-store` (`backup.rs`, store setup) | database, backups | `%APPDATA%\Plinth` |
| `plinth-media::cache` | thumbnails, previews, crops | `%LOCALAPPDATA%\Plinth\cache` |
| `src-tauri/src/moved.rs` | renames Plinth's own folders from the app's first name, once (D-182); never replaces a folder that is there | the four folders it kept under `%APPDATA%` and `%LOCALAPPDATA%` |
| `src-tauri/src/backup.rs` | backup and restore | `%APPDATA%\Plinth\backups` |
| `src-tauri/src/export.rs` | exports | a path from a save dialog |
| `plinth-index/src/filing.rs` | imported photos: copied off a card, named after their work (D-173) | the import folders |
| `src-tauri/src/paths.rs` | creates Plinth's own folders; writes the files for the Claude app's link (D-172): the extension in `claude\` and `link.json` | `%APPDATA%\Plinth`, `%LOCALAPPDATA%\Plinth` |
| `src-tauri/src/devtools/synthetic.rs` | demo library generator | a temp folder that is never a root |
| `crates/plinth-media/tests/make_fixtures.rs` (test code) | fixture generator | the crate's own `tests/fixtures` |
| test code (`tests/`, `#[cfg(test)]`) | fixtures | temp folders |

  Changing the allowlist needs a DECISIONS.md entry.
- Paths written by the allowlisted modules are checked at runtime: `cache` and `store` refuse a target that is inside any registered root, and `export.rs` refuses an export target inside a root ("Plinth never writes inside your library folders").
- The map's basemap is read from the app's own resources folder by the `plinth://` scheme (`/map/`): plain names only, never a path outside that folder, read-only, and never a library root.
- Single photos (dropped or picked) are indexed where they are: nothing is copied, and the rest of their folder is neither listed in the library nor read. The folder is watched for changes to those files only.
- The Add dialog's preview counts a folder's images from directory listings only: no file is opened, and cloud placeholders are not hydrated.
- In-app updates replace Plinth's own program files in its install folder (`%LOCALAPPDATA%\Plinth`), from `updates\pending` in the same folder. Each file is checked against the update's manifest first, and a path outside the install folder is refused. No library folder, database, or cache is touched.
- An online update (D-160) is a signed NSIS installer from this repo's GitHub releases. The updater plugin checks its signature against the public key in `tauri.conf.json` before keeping it, and runs it only when the user presses Restart to update. The installer replaces the program files in the same install folder; the library, database, settings and cache are left alone, as with a normal install. On a Mac the download is the whole signed app, and the plugin puts it in the place of the old one (D-178).
- Import reads the chosen JSON file through `plinth-index::source::read_all` (share flags), takes a backup first, and only adds metadata.
- Restore never replaces the open database: it writes a marker, restarts, backs up the current library ("before-restore"), then swaps the file before the store opens.

## 3. File identity

- A **root** is a folder you add: `path`, `volume_serial`, `label`. Files are stored as `(root_id, rel_path)`. If a drive letter changes, remap the root once in Settings; every file stays linked.
- A **file** is one physical file at one path: size, mtime, Windows file ID (`GetFileInformationByHandleEx(FileIdInfo)`: volume serial + 128-bit ID; on a Mac the volume's UUID and the inode), attributes, content hash (BLAKE3), status (`ok`, `missing`, `cloud_only`, `unsupported`, `error`).
- An **asset** is one logical image, keyed by content hash. All metadata belongs to the asset. Two identical files are one asset with two locations; one location is primary.

## 4. Scan, watch, and relink: what happens when

| You do this | Plinth does this |
| --- | --- |
| Add a root | Walk it, skip exclusions and default junk folders, read size/mtime/file ID/attributes, then header, EXIF/XMP, hash, thumbnails. Each image shows as its thumbnail is ready. |
| Rescan | Compare size, mtime, file ID. Hash again only if one changed. |
| Rename `a.jpg` → `b.jpg` in Explorer | Watcher sees a rename; the file ID matches; the location path updates; the asset and its tags and boxes stay. |
| Move a file to another folder on the same volume | Same as rename (file ID match). |
| Move a file to another root on another drive | Delete + create. The new file's hash matches the missing one → treated as a move, metadata kept. |
| Copy a file | New location of the same asset (same hash). The info panel lists both. |
| Edit in Photoshop and save | Same path, new hash: asset kept, hash updated, thumbnails and crops rebuilt. If the pixel size or aspect ratio changed, the asset's boxes get "needs review". |
| Delete a file in Explorer | Status `missing`. Metadata is never deleted automatically. The Missing view offers Relink. |
| Unplug the drive | Root `offline`. Data kept, offline badge shown. On reconnect, a fast check runs and the watcher resumes. |
| Change the drive letter, or take the library to a Mac | Root shows offline. Settings → Library folders → Find folder… All files relink by relative path. |
| Remove from library | Index rows removed, an exclusion added. The file is untouched. |

Relink options in the Missing view: pick the file; pick a folder to search by hash; replace a path prefix for many files at once (`D:\Old\` → `E:\Refs\`).

At app start, a fast check (size, mtime, file ID) runs per root before the watcher starts.

## 5. Cloud placeholders

Detected from attributes only, without opening content: `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS` (0x400000), `FILE_ATTRIBUTE_RECALL_ON_OPEN` (0x40000), `FILE_ATTRIBUTE_OFFLINE` (0x1000). Such files are indexed by name and path with status `cloud_only` and a placeholder thumbnail. They are read only when "Read cloud-only files" is on for that root. On a Mac the mark is `SF_DATALESS`, which iCloud Drive and the other cloud apps use from macOS 14 on.

## 6. Paths

Long paths (> 260 chars) use the `\\?\` prefix internally. Unicode names are kept as the OS returns them. Comparisons are case-insensitive. A library folder is kept exactly as the OS gave it, and a file relative to it, with backslashes on both systems (D-176).

## 7. Network

Plinth makes two kinds of network request.

**The update check** (`src-tauri/src/update.rs`, D-160), once at each start of an installed copy: a GET of `https://github.com/icantcodeatall123/plinth-releases/releases/latest/download/latest.json` and, when it names a newer version, a download of that release's installer. GitHub sees the address it comes from; nothing about the library, its files, or the user is sent. Offline, the check fails quietly and the app runs on.

The other is made only when the user asks for it: **Look up** in the new-work form (`src-tauri/src/lookup.rs`, D-082).

- It goes to Wikidata only: `www.wikidata.org` (search by name) and `query.wikidata.org` (what Wikidata says about the items found). The requests are made by the Rust backend; the webview's content security policy still allows no outside hosts.
- It sends only the name that was typed, with a plain client name (`Plinth/<version>`). Nothing about the library, its files, or the user is sent.
- Nothing is saved from it on its own: the answers fill the form, and the work is created only when the user presses Create and set.
- Without a connection the lookup says so, and everything else works as before.

**Premium** (`src-tauri/src/premium.rs`, D-181) is built and switched off: no build has the address of a membership server, so it sends nothing. `docs/PREMIUM.md` says what it will send.

## 7. Imported photos

Import photos (D-173) is the one feature that writes in a library folder and the one that can take a file off a card. It touches only photos it brought in itself.

| You do this | Plinth does this |
| --- | --- |
| Move photos off a card | Copies each one, with its raw file and sidecars, to a new name in the import folder. Reads the copy back and compares it. Deletes the original from the card only when they are the same. |
| Copy photos | The same, and the card stays as it is. |
| Import a photo the library has | No second copy. With Move, it leaves the card only after a byte by byte comparison with the file in the library. |
| Import from a folder that is in the library | Nothing: the photos are in the library, and they are not taken away. |
| Import from a locked card, or a protected photo | The copy is made, the original stays, and the end of the import says so. |
| Pull the card out, or the disk is full | What was copied and checked is in the library, the rest is on the card. A half-made copy (`.plinth-part`) is removed at the next import. |
| Set or change a photo's work | The file moves to the work's folder and takes its name, 1.2 seconds after your last edit. |
| Undo, or say "Not this work" | The file goes back, to its name on the card if it has no work. |
| Move or rename an imported file in Explorer | It is yours from then on: Plinth follows it like any other file and never moves it again. |
| Have the file open in another program | It stays, and is tried again with the next edit. |

What the code holds to, in every case: no file is ever overwritten; a photo and its raw file are moved together or not at all; only a file with a checked copy can be deleted; a folder is removed only when it is empty. On a Mac, one that holds nothing but Finder's `.DS_Store` counts as empty, and that file goes with it.

`crates/plinth-index/tests/homes.rs` and the tests in `filing.rs` cover these.
