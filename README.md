# Archilog

A local Windows app for architecture images. It reads your folders (and never changes them), lets you tag images with elements, the work they show (a building, a folly, an installation, a sculpture) and who it is by, materials, and drawing types, add single photos by dropping them in, draw boxes around details, and browse everything through a typographic index, a map of buildings, and an insights page. No accounts, no telemetry, and nothing goes online unless you press Look up when making a work, which asks Wikidata about the name you typed; the map's basemap ships with the app.

## Install

Run `target\release\bundle\nsis\Archilog_0.1.0_x64-setup.exe` (per-user, no admin rights). It installs WebView2 if it's missing. The installer isn't signed yet, so Windows SmartScreen asks you to confirm the first time.

## Develop

Requires Rust (stable, MSVC), Node 24, pnpm, and the Visual Studio C++ build tools.

| Command | What it does |
| --- | --- |
| `pnpm tauri dev` | Runs the app |
| `pnpm dev` | Browser mode with mock data at http://localhost:1520 |
| `pnpm check` | Full quality gate: format, clippy, Rust tests, typecheck, lint, UI tests, fresh bindings, smoke start |
| `pnpm bindings` | Regenerates `src/ipc/bindings.ts` after changing commands or IPC types |
| `pnpm demo small\|medium\|stress` | Builds a synthetic library (200 / 5,000 / 100,000 images) and prints scan and query timings |
| `pnpm tauri build` | Builds the release app and the NSIS installer |
| `pnpm install:app --build` | Builds, then installs it on this PC (silent, per-user; closes a running copy first). Needed once |
| `pnpm push:update` | Builds, then stages an update for the installed app: it shows "Update ready" and applies it on restart. `--restart` restarts it now |
| `pnpm release 0.2.0` | Sets the version, commits and tags `v0.2.0`. Pushing the tag publishes a signed release; installed copies update themselves (D-160) |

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
- `docs/DATA_SAFETY.md`: why your files are never touched
- `docs/DECISIONS.md`: decisions and the reasons for them
- `docs/PROGRESS.md`: what's done and the known gaps
- `docs/DESIGN_HANDOFF.md`: the design system
