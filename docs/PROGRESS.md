# Progress

## Phase 0: Setup (done)

- Tools on this PC: Rust 1.99.1 stable MSVC, VS Build Tools 2022 (C++), WebView2 158, Node 24.19, pnpm 12.10, git 2.53. Nothing missing.
- Repo, Cargo workspace (`archilog-core`, `-store`, `-media`, `-index`, `src-tauri`), Tauri 2.12 + React 19.3 + Vite 8 + TypeScript 6.0 strict, Tailwind v4, shadcn config, Motion 14, bundled Inter and Outfit.
- Skills installed in `.claude/skills`: apple-design, review-animations, animation-performance, break-ui. apple-design read; motion tokens follow it (D-012).
- Design: Orderful visual language (D-004) in `src/styles/tokens.css`; light default, dark alternate.
- Typed IPC with tauri-specta; a test fails when bindings are stale. Browser mode uses the generated `mockCommands`.
- FTS5 test passes (accent folding included).
- `pnpm check` runs fmt, clippy -D warnings, cargo test, typecheck, lint, vitest, and a smoke start of the built app. Passing.
- Seed: `seed/taxonomy.toml` (full default taxonomy).

Known gaps: full Orderful DESIGN.md not read (sign-in needed); tokens use the public values plus derived ones.

## Phase 1: Core and store (done)

- `archilog-core`: ids (UUID v7), text folding and slugs, domain enums, taxonomy seed parsing with stable seed keys and edit hashes, starter catalog parsing, region geometry (normalized boxes, EXIF orientation transforms, padding, pixel mapping with proptest), the `Command` enum, change sets, facet catalog, query language (hand-written parser and resolver, 93 golden tests and proptests), seams (`Suggester`, `AssetSource`).
- `archilog-store`: schema v1, generated triggers (undo capture, change sequence, tombstones), closure table, FTS5 index with accent folding, seed apply and upgrade rules, starter catalog loader, command executor with undo and redo, search (inheritance, hierarchy, snips, sort, group), facet counts, index counts, read models (cards, viewer item, people, buildings, tags), backups and integrity check.
- `seed/catalog.toml`: 72 people, 7 firms, 110 buildings; unverified fields left empty (for example several completion years and Fallingwater's city).
- App: typed commands (execute, undo, redo, search, facet counts, cards, viewer item, facets, tags, people, projects, starter catalog, settings), typed events `archilog://changed` and `archilog://jobs`, launch backups (keep 30), integrity check, dev latency switch (settings `devLatencyMs`).
- Frontend: typed `api` client with error messages per kind, query keys and an invalidation map, image URL builders, browser mode with fixture images and an in-memory engine (snips, inheritance, undo/redo).
- Tests: store integration tests (library + buildings + people + tags + boxes, queries with facets and inheritance, undo and redo for every command, seed upgrade, catalog load and removal), mock adapter tests.
## Phase 2: Index and media (done)

- `archilog-media`: format sniffing, decode (image crate; WIC for HEIC/HEIF/AVIF with "codec not installed"), EXIF (orientation, date, camera, lens, GPS), XMP (subjects, hierarchical subjects, title, creator, credit, source), orientation applied in memory, thumbnails/previews/crops (fast_image_resize), BLAKE3, gradient perceptual hash, dominant colors, the disk cache with write guards. 39 tests, committed fixtures (41.5 KB) including all 8 EXIF orientations with markers.
- `archilog-index`: the read-only `source` module (share flags, attribute-only stat, Windows file IDs, cloud placeholder detection, long Unicode paths), walking with exclusions, reconcile (new, unchanged, renamed, moved, moved across volumes by hash, copied, edited, resized → boxes need review, missing, offline, remapped), relink (by file, by folder search, by prefix), watcher with debounce, jobs with pause/cancel, low-priority CPU pool.
- App: indexing service (start-up fast check, watcher loop, polling fallback for network drives and offline roots, throttled events), the `archilog://` scheme (thumb, preview, crop, original; cache first), commands for roots, jobs, Show in Explorer (falls back to the nearest folder), open with default app, copy path, copy image, missing files, relink, drops from Explorer. Synthetic demo libraries (`pnpm demo small|medium|stress`).
- Tests: identity matrix (5 tests), read-only guarantee, watcher debounce, orientation crops, format fixtures. Medium scan: 5,000 files in 16.8 s (297 files/s).

## Phase 3: Shell and design system (done)

- Tokens: Orderful light (default) and dark sets, element group colors, motion tokens read by `src/lib/motion.ts`.
- Shell: custom title bar, top bar (search with live query errors, INDEX, inbox count, jobs indicator with a jobs panel), index menu (facet rail, values in flowing columns, A to Z / grouped, type to filter, keyboard, safe triangle, hover preview), keep-alive screens with per-screen error boundaries.
- Grid: justified rows, uniform tiles, list; virtualized; captions; hover actions (favorite, Show in Explorer, box count, select); click, Ctrl, Shift, Ctrl+A, marquee selection; keyboard navigation; quick look; right-click menu; facet sidebar; filter chips; snips switch; sort and group.
- Viewer: zoom at cursor, 1:1 pan with momentum and rubber-banding, double-click fit/100%, preview then original, transitions from cards and snips, next/previous with prefetch, info panel, box overlay with group colors and dimming.
- Command palette, shortcut sheet, hold-Ctrl hints, toasts with undo, welcome screen, starter catalog prompt, `/dev/ui`, `/dev/motion` (live token editing, latency switch).

To test by hand (Phase 2 + 3): `pnpm tauri dev`, add a real folder, watch the jobs indicator, open an image (Enter or double-click), zoom and pan, press E (Show in Explorer), I (info), rename a file in Explorer and see it stay linked.
## Phase 4: Tagging, buildings, people, inbox, folder rules (done)

- Tagger (T): fuzzy search across facets, tri-state checkboxes for a mixed selection, recents and pins, create a tag in place, keyboard only. Building picker (B) with create.
- Drag cards onto index values, sidebar facets and buildings to tag them (pointer events, D-034).
- Entity pages: building (images, credits, tags that every image inherits), person (works and roles), firm.
- Inbox: untagged and needs-review counts; triage screen with one image at a time, keyboard keys for tags and building, skip and undo.
- Tag manager: rename, merge (backup first), move in the hierarchy, aliases, hide; facet manager.
- Folder rules: create per root with a glob, preview the matching files, apply to existing (undoable) or to new files during scans; suggestions from folder names; keyword mapping from XMP.
- Review fixes (D-036) for animation and layout issues found by review-animations and break-ui.
- Tests: folder rules in the identity suite, tagger tri-state test, store tests for merge and rules.

To test by hand: select several images, press T, tick a tag, untick it for some; press B and set a building; drag a card onto a value in the index; open Inbox and triage with the keyboard; add a folder rule and check the preview.

## Phase 5: Boxes and snips (done)

- Annotate mode (A in the viewer): drag to draw (Shift for a square), click to select, drag to move, 8 handles to resize, arrows to nudge (Shift ×10), Delete, Ctrl+D duplicate, [ and ] for z-order, Tab to cycle boxes, Enter or T to tag, Space+drag to pan, Esc to deselect then leave. A key strip at the bottom lists them.
- After drawing, an element popover opens with the last element used first: Enter applies it.
- Snips in results with a crop padding control (None to 35%) in the toolbar when snips show; snip cards have their own menu (open, open full image, copy, export as PNG, tag, add to collection, edit box, delete box). The selected box in the viewer's info panel can be copied or exported.
- Export snip as PNG: save dialog in Rust, refused inside library roots (D-038).
- Tests: box geometry (6), the annotate flow end to end (draw, tag, move, nudge, duplicate, delete, preselected element, Esc), 300 boxes (one outline each, ≤ 2 labels, handles only when selected, hover hit-testing), overlay toggle with O, snips switch.

To test by hand: open an image, press A, draw a box, type "door" and Enter; draw another and press Enter (Door is preselected); drag a handle; right-click a snip card and export it as PNG (try saving inside a library folder: it is refused).

## Phase 6: Search, collections, duplicates, index (done)

- Search field: suggestions for fields and values as you type (Tab to accept), a syntax list when empty, live query errors.
- Collections: a page of covers; manual collections (order, notes per item, arrange mode, remove), smart collections (a saved search; edit the search), "Save search as collection" from any result page, rename, delete with undo, present mode (P; arrows, Space, Home/End, Esc), export to a folder with originals, snips as PNG and a CSV.
- Duplicates: exact (one image in several files) and similar (perceptual hash, strictness slider), Show in Explorer for each file, remove an extra image from the library; "Show duplicates" from a card filters to one image.
- Index: Combinations (Plans of museums…), the general index with letter headings, collections open their page.
- Annotate review fixes (D-039).
- Tests: store tests for collection order and notes, smart collections, exact and near duplicates, combination entries; UI tests for index keyboard navigation, general index and combinations, saving and reopening a smart collection, arranging and presenting a manual collection, query suggestions.

To test by hand: type "bea" in the search field and press Tab; open INDEX › COMBINATIONS; save a search as a collection and press P on it; open Duplicates and change the strictness.

## Phase 7: Settings, data safety, import/export, packaging (done)

- Settings screen with a section index: library folders (status, counts, rescan, remove with a clear explanation, watch mode, cloud reading, skip patterns, add), appearance (theme, motion, interface size, captions), browsing (crop padding, empty index values, index preview, duplicate strictness), keyboard (rebind app-wide actions, conflicts refused, reset), keyword mapping, storage (cache size, limit with trim, clear, open), backups and data (back up now, list, restore through a restart, database check, export/import library JSON, export CSV, open folders), about.
- UI preferences persist and load at start (D-044); the shortcut sheet shows changed keys.
- Backend: `backup.rs`, `cache.rs`, library JSON and CSV in `archilog-store::interchange`, export commands; restore marker applied before the store opens (D-043).
- Tests: JSON round trip into another library (and a second import adds nothing), CSV escaping, settings merge, shortcut recording and conflicts, shortcut conversion.
- Installer: `pnpm tauri build` produces the NSIS per-user installer with the WebView2 bootstrapper embedded (see below for the path).

To test by hand: Settings › Backups and data › Back up now, then Restore… on it (the app restarts); export the library JSON and import it again (nothing new is added); rebind the command palette and use the new keys.
