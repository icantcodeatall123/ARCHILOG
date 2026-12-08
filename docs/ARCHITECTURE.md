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

## Crates

| Crate | Owns | Depends on |
| --- | --- | --- |
| `archilog-core` | Domain types, ids, taxonomy + seed parsing, starter catalog parsing, query language (lexer, parser, AST, errors with spans), facet definitions, hierarchy and inheritance rules, region geometry (normalized boxes, orientation transforms, crop rects), `Command` enum and inverses, storage traits, `Suggester` and `AssetSource` traits (seams). No IO, no SQL, no Tauri. | serde, uuid, chrono, toml |
| `archilog-store` | Schema + embedded migrations, repositories, closure table, FTS5 index maintenance, query execution (AST → SQL), facet counts, inheritance in SQL, command execution in one transaction, backups. | core, sqlx |
| `archilog-media` | Decode (image crate; WIC for HEIC/HEIF/AVIF), EXIF (kamadak-exif), XMP (quick-xml), orientation, thumbnails/previews/crops (fast_image_resize), BLAKE3, perceptual hash, the disk cache. (No colors are picked from pixels: colors are tags set by hand, D-146.) | core, image, … |
| `archilog-index` | Roots, scanner, watcher (notify + debouncer, polling fallback), file identity (Windows file IDs, volume serials, attributes), relink, cloud placeholder detection, the job queue, `source` (read-only file access). | core, store, media, notify, windows |
| `src-tauri` (`archilog-app`) | Tauri setup, commands, typed events, app state, undo/redo stack, settings, the `archilog://` URI scheme, dialogs, exports, dev tools (synthetic library, latency switch). | everything |

## Data flow

1. **Edits are Commands.** The UI calls a command (`add_tags`, `create_region`, …). The app builds a `core::Command`, the store runs it in one SQLite transaction (FTS rows included) and returns the affected ids plus the inverse Command. The inverse goes on the undo stack (≥ 100 steps per session). Redo re-applies the original.
2. **Events.** After commit, the app emits `archilog://changed { entities: [{ kind, ids }] }`. The frontend maps entity kinds to TanStack Query keys and invalidates only those.
3. **Jobs.** Scan, thumbnails, hashes, relink are rows in `jobs`, so they resume after restart. Progress events go out on `archilog://jobs`. Pause and cancel are commands. CPU work runs on a bounded rayon pool (cores − 2, min 1) at low thread priority; IO on tokio. IPC never waits on a job.
4. **Reads are view models.** `get_viewer_item` returns the asset, its locations, buildings, people, direct and inherited tags by facet, boxes with tags, and next/previous ids in the current result set. The UI does not join data.
5. **Images go through the URI scheme.** `archilog://thumb/<asset_id>?s=<size>`, `archilog://preview/<asset_id>`, `archilog://crop/<region_id>?v=<version>&s=<size>&p=<padding>`, `archilog://original/<asset_id>`. URLs carry ids only. Rust resolves the id, reads through `source` (originals) or the cache, and responds with `Cache-Control` and `ETag`. On Windows WebView2 the scheme is served as `http://archilog.localhost/…` (see D-017). Roots are never added to the asset protocol scope.
6. **Errors** cross IPC as `AppError`, a tagged union (`kind`). The UI has a message for each kind.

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
