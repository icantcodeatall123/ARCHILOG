# Plan

Every phase ends with: `pnpm check` passing, PROGRESS.md updated, a commit, a short summary with what to test by hand. Work is in vertical slices (Rust logic + Rust tests + IPC command + UI + UI test).

## Phase 0: Setup
Tasks: tool check; git; Cargo workspace; Tauri 2 + React + Vite + strict TS; Tailwind v4, shadcn config, Motion, bundled fonts; skills (apple-design, review-animations, animation-performance, break-ui); docs; FTS5 test; `pnpm check`.
Accept: the window opens with a placeholder shell; `pnpm check` passes.

## Phase 1: Core and store
Tasks: domain types and ids; taxonomy seed + upgrade logic; starter catalog (verified facts); schema + migrations; repositories; closure table; query language (lexer, parser, AST, spans, golden tests); query execution and facet counts; inheritance; FTS5 with accent folding; Command layer with inverses and undo/redo; typed events; bindings; backups; mock adapter and browser mode; dev latency switch.
Accept: integration tests create a library, add buildings, people, tags, and boxes, run queries with facets and inheritance, and undo and redo all of it.

## Phase 2: Index and media
Tasks: roots; scanner; watcher with debounce and polling fallback; file identity (file IDs, volume serials); relink; cloud placeholder detection; decode incl. WIC; EXIF/XMP; thumbnails, previews, crops; hashes; `archilog://` scheme; persistent job queue with progress, pause, cancel; synthetic library generator (small/medium/stress); read-only test.
Accept: file identity matrix, orientation crop tests, and read-only test pass; a medium scan reports throughput.

## Phase 3: Shell and design system
Tasks: tokens (light Orderful default + dark); title bar; top bar; index menu (safe triangle, keyboard); grid (justified, uniform, list) virtualized; card actions; Show in Explorer; viewer basics (zoom, pan, next/prev, info panel); skeletons; toasts with undo; command palette; shortcuts and hints; /dev/ui and /dev/motion.
Accept: add a real folder, see images, open one, reveal it in Explorer.

## Phase 4: Tagging, buildings, people, inbox, folder rules
Tasks: 11.4 tagging (panel, batch tri-state, drag to tag, recents/pins, set building, tag and facet managers, folder rules with preview), 11.7 entity pages, 11.10 inbox and triage.
Accept: tag a selection, set buildings, add architects, apply folder rules with a preview, see entity pages, triage with the keyboard.

## Phase 5: Boxes and snips
Tasks: 11.5 annotate mode, box editing, snips in results, snip cards, crop padding, snip → viewer transition, snip actions; section 12 geometry; overlay (11.3).
Accept: draw boxes tagged Beam, Door, Overhang; toggle the overlay; INDEX › ELEMENTS › BEAM shows only beam snips; a click lands on the full photo zoomed to that beam.

## Phase 6: Search, collections, duplicates, index
Tasks: 11.8 search and facet sidebar, 11.9 collections and present mode and export, 11.11 duplicates, 11.13 index menu complete (combination entries, general index, favorites).
Accept: query syntax works; facet counts update per filter; smart collections save and reopen; GENERAL INDEX lists all values.

## Phase 7: Settings, data safety, import/export, packaging
Tasks: 11.12 settings, backups and restore, integrity check, keyword mapping, JSON export/import, CSV export, open folders; NSIS per-user installer with WebView2 bootstrapper.
Accept: installer builds and installs; backup, restore, JSON export and import work.

## Phase 8: Polish and handoff
Tasks: review-animations, animation-performance, break-ui on all screens; accessibility pass; performance pass with the stress profile; compare mode; DESIGN_HANDOFF.md.
Accept: all gates pass; performance targets met; PROGRESS.md lists known gaps.

## Performance targets
100k assets: grid at display refresh rate; search + facet counts < 150 ms; cached preview < 100 ms. 300 boxes smooth. Responsive during scan; throughput logged. Idle CPU ≈ 0. Cold start to grid < 1.5 s. Cache under its limit.
