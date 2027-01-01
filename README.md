# Archilog

A local app for Windows and Mac, for images of architecture and art. It reads your folders (and leaves your files as they are), brings in photos from a memory card and files them by the work they show, frames a photo of art on the piece, lets you tag images with elements, the work they show (a building, a folly, an installation, a sculpture) and who it is by, materials, and drawing types, add single photos by dropping them in, draw boxes around details, and browse everything through a typographic index, a map of buildings, and an insights page. No accounts and no telemetry. You can link your own Claude, with an API key or through the Claude app, and it says which work a photo shows. It goes online for three things only: checking GitHub for a new version when it starts, asking Wikidata about a name when you press Look up, and asking your Claude if you linked one. The map's basemap ships with the app.

## Install

### Windows

1. Download **[Archilog-Setup.exe](https://github.com/icantcodeatall123/plinth-releases/releases/latest/download/Archilog-Setup.exe)**.
2. Open it and follow the installer. It installs for your Windows account only, so it needs no administrator rights.
3. Open Archilog from the Start menu.

Archilog runs on 64-bit Windows. The installer isn't code-signed yet, so Windows may show "Windows protected your PC" the first time: choose **More info**, then **Run anyway**. It also installs Microsoft's WebView2 if your PC doesn't have it.

You install it once. When there is a new version, Archilog downloads it and shows **Update ready**; press **Restart to update**. Every version is on the [releases page](https://github.com/icantcodeatall123/plinth-releases/releases).

To remove it, use Settings > Apps in Windows. Your images stay where they are.

### Mac

1. Download **[Archilog.dmg](https://github.com/icantcodeatall123/plinth-releases/releases/latest/download/Archilog.dmg)**.
2. Open it and drag Archilog into Applications.
3. Open Archilog from Applications.

Archilog runs on macOS 14 and newer, on Macs with an Apple chip and with Intel. It isn't registered with Apple yet, so the first time macOS says that it can't check the app. Close that message, open **System Settings > Privacy & Security**, and choose **Open Anyway** next to Archilog.

It updates itself the same way. To remove it, drag it from Applications to the Trash. Your images stay where they are.

### A library on both

The Windows and the Mac app read the same library, but it is not synced: each computer has its own. To move a library:

1. Copy your photos to the other computer, or connect the drive they are on.
2. On both computers, open the data folder (**Settings > Backups and data > Open data folder**), then close Archilog. Copy `library.db` from the one to the other, and `library.db-wal` too if it is there.
3. Open Archilog. In **Settings > Library folders**, press **Find folder…** on each folder and choose where it is now.

## Develop

This part is only for working on the code. To use Archilog, download the installer above.

Requires Rust (stable), Node 24 and pnpm. On Windows also the Visual Studio C++ build tools (Rust for MSVC), on a Mac the Xcode command line tools.

| Command | What it does |
| --- | --- |
| `pnpm tauri dev` | Runs the app |
| `pnpm dev` | Browser mode with mock data at http://localhost:1520 |
| `pnpm check` | Full quality gate: format, clippy, Rust tests, typecheck, lint, UI tests, fresh bindings, smoke start |
| `pnpm bindings` | Regenerates `src/ipc/bindings.ts` after changing commands or IPC types |
| `pnpm demo small\|medium\|stress` | Builds a synthetic library (200 / 5,000 / 100,000 images) and prints scan and query timings |
| `pnpm tauri build` | Builds the release app and its installer (`target\release\bundle\nsis`), or the Mac app (`target/release/bundle/macos`); `scripts/make-dmg.sh` puts that in a disk image |
| `pnpm install:app --build` | Builds, then installs that build on this computer (silent, per-user; closes a running copy first) |
| `pnpm push:update` | Windows only. Builds, then stages an update for the installed app: it shows "Update ready" and applies it on restart. `--restart` restarts it now |
| `pnpm release 0.2.0` | Sets the version, commits and tags `v0.2.0`. Pushing the tag publishes a release with the installer and the Mac disk image in the public `plinth-releases` repo; installed copies update themselves (D-160) |

## Where things are

- `crates/archilog-core`: domain types, query language, geometry
- `crates/archilog-store`: SQLite, commands with undo, search, facet counts, import and export
- `crates/archilog-media`: decoding, EXIF/XMP, thumbnails, crops
- `crates/archilog-index`: folders, scanning, file identity, watching
- `src-tauri`: commands, events, the image and map scheme, backups, exports
- `src-tauri/resources/map`: the offline basemap (Protomaps world extract, zoom 0 to 5) and label glyphs
- `src`: the React interface

Read `CLAUDE.md` for the rules. These docs cover the rest:

- `docs/PLAN.md`: the phases
- `docs/ARCHITECTURE.md`: how it's built
- `docs/DATA_SAFETY.md`: what Archilog does with files, and what it never does
- `docs/DECISIONS.md`: decisions and the reasons for them
- `docs/PROGRESS.md`: what's done and the known gaps
- `docs/DESIGN_HANDOFF.md`: the design system
