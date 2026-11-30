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