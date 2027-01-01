# Architecture

## Overview

```
 ┌───────────────────────── WebView2 (React) ─────────────────────────┐
 │ screens → primitives → tokens          TanStack Query (all IPC)    │
 │ typed bindings (src/ipc/bindings.ts)   Zustand (local UI only)     │
 └───────▲──────────────────────────────────────▲─────────────────────┘
   invoke│ JSON (ids, view models)         img  │ archilog://<kind>/<id>
         │ events archilog://changed, jobs      │ (bytes, never JSON)
 ┌───────┴──────────────────── src-tauri ───────┴─────────────────────┐
 │ commands · events · app state · undo/redo · settings · URI scheme  │
 └───────┬──────────────┬───────────────┬─────────────────────────────┘
   archilog-store  archilog-index   archilog-media
   (SQLite, FTS5,  (roots, scan,    (decode, EXIF/XMP, WIC,
    queries,        watch, identity, thumbs, previews, crops,
    facets,         jobs, source*)   hashes, cache)
    backups)
         └──────────────┴──── archilog-core (pure: types, taxonomy, query AST,
                                facets, hierarchy rules, region geometry, traits)
 * source = the only module that opens files in roots, read-only.
```

It runs on Windows and macOS. Where the two differ, a file has a `platform` module for each, and everything above it is shared: `source` and `filing` (files), `cards` (memory cards), `priority`, `wic` and `imageio` (HEIC), `keychain`, `update`. `src-tauri/src/mac.rs` is the Mac's window buttons and menu bar, and `tauri.macos.conf.json` lays over `tauri.conf.json` there (D-176 to D-179).

## Crates

| Crate | Owns | Depends on |
| --- | --- | --- |
| `archilog-core` | Domain types, ids, taxonomy + seed parsing, starter catalog parsing, query language (lexer, parser, AST, errors with spans), facet definitions, hierarchy and inheritance rules, region geometry (normalized boxes, orientation transforms, crop rects), `Command` enum and inverses, storage traits, `Suggester` and `AssetSource` traits (seams). No IO, no SQL, no Tauri. | serde, uuid, chrono, toml |
| `archilog-store` | Schema + embedded migrations, repositories, closure table, FTS5 index maintenance, query execution (AST → SQL), facet counts, inheritance in SQL, command execution in one transaction, backups. | core, sqlx |
| `archilog-media` | Decode (image crate; WIC or, on a Mac, ImageIO for HEIC/HEIF/AVIF), EXIF (kamadak-exif), XMP (quick-xml), orientation, thumbnails/previews/crops (fast_image_resize), BLAKE3, perceptual hash, finding the piece in a photo of art (`piece`, D-170), the disk cache. (No colors are picked from pixels: colors are tags set by hand, D-146.) | core, image, … |
| `archilog-index` | Roots, scanner, watcher (notify + debouncer, polling fallback), file identity (Windows file IDs or inodes, volume serials, attributes), relink, cloud placeholder detection, the job queue, `source` (read-only file access), memory cards (`cards`), and imported photos: `homes` decides where each one lives, `filing` copies and moves (D-173). | core, store, media, notify, windows |
| `src-tauri` (`archilog-app`) | Tauri setup, commands, typed events, app state, undo/redo stack, settings, the `archilog://` URI scheme, dialogs, exports, the linked Claude (`ask`, `claude`, `identify`, `keychain`), the link for the Claude app (`mcp`, `link`, `extension`), importing (`import`), premium (`premium`, with the membership server in `server/`, D-181), dev tools (synthetic library, latency switch). | everything |

## Data flow

1. **Edits are Commands.** The UI calls a command (`add_tags`, `create_region`, …). The app builds a `core::Command`, the store runs it in one SQLite transaction (FTS rows included) and returns the affected ids plus the inverse Command. The inverse goes on the undo stack (≥ 100 steps per session). Redo re-applies the original.
2. **Events.** After commit, the app emits `archilog://changed { entities: [{ kind, ids }] }`. The frontend maps entity kinds to TanStack Query keys and invalidates only those.
3. **Jobs.** Scan, thumbnails, hashes, relink are rows in `jobs`, so they resume after restart. Progress events go out on `archilog://jobs`. Pause and cancel are commands. CPU work runs on a bounded rayon pool (cores − 2, min 1) at low thread priority; IO on tokio. IPC never waits on a job.
4. **Reads are view models.** `get_viewer_item` returns the asset, its locations, buildings, people, direct and inherited tags by facet, boxes with tags, and next/previous ids in the current result set. The UI does not join data.
5. **Images go through the URI scheme.** `archilog://thumb/<asset_id>?s=<size>`, `archilog://preview/<asset_id>`, `archilog://crop/<region_id>?v=<version>&s=<size>&p=<padding>`, `archilog://original/<asset_id>`, `archilog://piece/<asset_id>?v=<version>&s=<size>` (art framed on the piece), `archilog://card/<id>` (a photo on a memory card, only while it is listed). URLs carry ids only. Rust resolves the id, reads through `source` (originals) or the cache, and responds with `Cache-Control` and `ETag`. On Windows WebView2 the scheme is served as `http://archilog.localhost/…` (see D-017). Roots are never added to the asset protocol scope.
6. **Identifying** (D-171, D-172). New images go in a queue (`identifications`, one row per image) and are asked about one after the other with the user's API key; or the Claude app asks for them over MCP: it starts `archilog.exe mcp`, which passes each message to the running app on 127.0.0.1. Both end in the same `applyIdentification` command, or in a suggestion for the Inbox.
7. **Files follow edits** (D-173). Every change set that goes out is also noted by the follower in `import.rs`. When edits pause, `homes` works out where each imported file belongs now, and `filing` moves it. This runs in the same lane as scans, so a scan never sees a file halfway.
8. **Errors** cross IPC as `AppError`, a tagged union (`kind`). The UI has a message for each kind.

## Frontend

- `src/ipc/bindings.ts` generated; `src/ipc/` adds Query keys, event subscription, invalidation map, image URL builders, and the dev latency wrapper.
- `src/mocks/` browser-mode adapter: `mockCommands` handlers backed by fixture data in `src/mocks/fixtures` and images in `public/fixtures`.
- `src/styles/tokens.css` all visual values; `src/styles/app.css` maps them into Tailwind.
- `src/components/ui/` shadcn-based primitives, restyled. `src/components/` composite parts. `src/screens/` screens (compose only).
- `src/lib/motion.ts` motion tokens for Motion (springs read from CSS variables).
- `src/strings.ts` all UI copy.

## Browser mode and dev switches

- `pnpm dev` without Tauri installs `mockCommands` with fixture handlers; the same screens run with the same types. UI tests use the same adapter.
- Dev latency: Settings → Developer adds 0 / 300 / 800 / 2000 ms to every IPC call and image request (frontend wrapper + a delay in the URI handler).

## Seams for later (designed, not built)

`Suggester` (local model suggestions, approval required), similarity tables (`embeddings`), `AssetSource` (PDF pages), polygon `shape`, sidecar writer (opt-in per root), capture into one inbox folder, sync (UUID v7 ids, `change_seq`, soft deletes, content-hash matching), multiple libraries (`library_id`).
