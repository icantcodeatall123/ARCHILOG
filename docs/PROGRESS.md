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

## Phase 8: Polish and handoff (done)

- Reviews: review-animations and break-ui ran after every UI phase (annotate, collections, present, duplicates, search, index, settings); their findings are fixed (D-036, D-039, D-047) or listed below.
- Compare mode (C with 2 to 4 selected, or the card menu): side by side on black, linked zoom and pan (L), wheel at the cursor, double-click 3×, 0 fits (D-048).
- Accessibility: modal overlays trap focus and return it; live announcements for result counts, the selected box, and slides; every action reachable by keyboard; visible focus on note fields; label contrast on box colors.
- Performance pass on the 100k stress library (D-049): planner statistics at open and after scans, set-based tag filters, result-driven entity counts, and a cache for whole-library results. Timings on this PC (best of three; `pnpm demo stress`):

| Query | Before | After |
| --- | --- | --- |
| Search: element + building type | 4,590 ms | 1 ms |
| Search: element (snips) | 77 ms | 5.5 ms |
| Search: text | 26 ms | 26 ms |
| Facet counts: filtered | 4,743 ms | 87 ms |
| Cards for one screen (300) | 2,441 ms | 3.7 ms |
| Whole library: search / facet counts / index counts (unchanged library) | 298 / 783 / 774 ms | 13 / 2 / 3 ms |
| Whole library, first time after a change | | ~300 / ~830 / ~810 ms |
| Start-up check of 100,000 files | | 1.0 s |
| Scan of 100,000 new images | | 242 s (413 files/s) |

- Settings and compare reviewed (break-ui, review-animations); fixes in D-050.
- `docs/DESIGN_HANDOFF.md`: tokens, layers, screens and states, motion rules, accessibility, how to change the look.

## Phase 9: Refinement, team, walkthrough, map, insights (done)

- UI pass: rounded corners by size across controls, cards, and overlays; more room in menus, popovers, dialogs, the palette, the tagger, toasts, and the index menu; a Select primitive. Context menus open on cards again and have menu keyboard behavior (D-051).
- Project team on building pages: 14 roles, an editor with search, inline create, reorder, and one-step undo (D-052).
- Getting started: a six-step walkthrough on first run, reopenable from the palette and Settings (D-053).
- Map (Ctrl+7): the offline Protomaps basemap bundled with the app, building pins, and pinning by click (D-054).
- Insights (Ctrl+8): counts, coverage, decades built, years taken, and the top elements, materials, styles, types, buildings, architects, and countries, each with a table view (D-055).
- Proposed and not built (not approved): timeline, find similar, search by color, OCR, measure, mood boards, PDF sheets, markup.

## Phase 10: Title bar, single photos, design pass (done)

- The top bar is the title bar: logo, search, navigation, status, and the caption buttons in one row; the viewer has its own black caption strip (D-056).
- Single photos can be dropped in or picked from a dialog; only those files join the library, and the folder can be widened or absorbed later (D-057).
- Design pass: one page gutter, a toolbar that wraps as a group, Insights counts in the header, a two-column team block, aligned overlays, and decoration removed (D-058).

## Phase 11: Icon, sub-tag search, Add dialog, tags in Settings (done)

- The app icon is the plain red square (D-059).
- Typing a box's tag as plain text returns the box, not its photo (D-060).
- One Add dialog for folders and single photos: preview with counts, optional building and tags for everything added, a drop overlay that explains itself (D-061).
- Settings has a Tags section that opens the tag manager; the window itself can no longer scroll (D-062).

## Phase 12: In-app updates (done)

- `pnpm push:update` stages a build for the installed app; the app shows "Update ready" and applies it on restart or at its next start, with no installer and no network (D-063).

## Phase 13: Several values per field, two arches (done)

- `element:arch+ceiling`: a plus inside a field means both. Sidebar picks join the field's clause; the title and the chips name each field once (D-064).
- Arch (structural) and Ornamental arch are separate seed tags; typing "arch" finds both (D-065).

## Phase 14: Annotate strip, title case (done)

- The annotate key strip is a bar under the image; page titles show in their own case (D-066).

## Phase 15: Pop-ups sized to their text (done)

- Pop-up lists are as wide as their longest row needs, up to the window (D-067).

## Phase 16: Snips (done)

- The box feature is called a snip everywhere; the word Annotate is gone; `has:snips` (D-068).

## Phase 17: Names, not file names (done)

- Photos go by a title or a generated name (what they show, and where); file names moved to quiet places; Rename in the info panel (D-069).

## Phase 18: Sidebar selection (done)

- Rail values are toggles: selected ones are marked, and a second click removes just that filter (D-070).

## Phase 19: Filter tokens (done)

- A search shows its filters as icon tokens instead of a long title; named pages keep their title (D-071).

## Phase 20: Snips in their photo (done)

- Snip cards show the snip inside its faded photo; the viewer focuses a snip and has Show full image; Context replaces Padding in results (D-072).

## Phase 21: Draw bar buttons (done)

- The draw bar under the image has a button for every command, with its key after its name; Pan is a switch (D-073).

## Phase 22: Works, the details panel, bulk edit (done)

- A work has a kind (building, folly, installation, sculpture, or any word) and can be by an artist or designer; `kind:` filter and facet (D-074).
- The panel beside an open image is the one place to change it; right-click only opens and copies; triage has the same panel (D-075).
- Bulk edit: the selection on a black wall with the same panel, showing what all or only some of it carries (D-076).

## Phase 23: Places, keys on hover, captions (done)

- Country from a list, a US state from a list, and a work's year and place editable in the panel (D-077).
- Keys show in the tooltip of each button; triage's keys are buttons (D-078).
- Two-line captions (work and who it is by, then city and state); rows 12 px further apart (D-079).

## Phase 24: Details panel reads first (done)

- The panel beside an image shows formatted details; the pencil at its bottom right opens the editor; Country leads the work forms (D-080, D-077).

## Phase 25: Look up a work online (done)

- Look up in the new-work form asks Wikidata and fills in year, who it is by, city, state, country and map position (D-082).

## Phase 26: Captions and sidebars in two voices (done)

- Captions are the work (black), who it is by (gray, same size), then the place (smaller gray caps) (D-083).
- Headings in the display face, what is under them in a smaller gray: captions, the facet list, the details panel and editor (D-085).
- The details panel opens on the work: kind as the heading, name, the snip in focus, Location, then Opened and who it is by; File at the foot (D-086).

## Phase 27: Space Mono and Plus Jakarta Sans, no capitals (done)

- Headings and the wordmark in Space Mono, the rest in Plus Jakarta Sans; no text in capitals anywhere; the facet list's first heading level with the page title; an image with no work reads "Not ingressed" (D-087).

## Phase 28: A work's images joined in one block (done)

- Grouped by work (now the default), a work's images sit together inside one outline with one caption; works follow the sort (D-088).

## Phase 29: A whole photo as a snip (done)

- "Make the whole photo a snip" files a close-up under its element with no box to draw; it works as any snip does (D-089).

## Phase 30: Polish pass (done)

- An audit of the whole UI against the unslop checklist found light signs only; fixed: charts in neutral ink, one accent button per screen, two text weights, drawn arrows, no trailing periods, roomier facet rows (D-090).

## Phase 31: Works gallery (done)

- The facet list no longer lists works; a kind of work opens a gallery with one cover for each of its works (D-091).

## Phase 32: One box per work, packed (done)

- A work's images are always one connected box; boxes are packed like interlocking pieces with the same space on every side; headings and work titles are one larger size (D-092).
- Photos in a box stand 10 px apart so selection rings don't overlap; boxes have a darker fill and a stronger border (D-093).

## Phase 33: Title case headers, quiet header, unused entries (done)

- Headers are in title case; the top bar says nothing when nothing is running; a double-click on the size slider goes back to the usual size; Settings lists unused people and works with a way to delete each (D-094).
- A box's title is at its top, over its first photos; the box's corner is the photo's corner plus the padding (D-095).
- The viewer's bar is under the image, its commands drawn as buttons; the draw bar sits on top of it in the same shape (D-096).

## Phase 34: Works as covers that open (done)

- Grouped by work, the library is one cover for each work; a click opens its images in a tray under the row, with motion that keeps the page readable (D-097). Replaces the packed boxes (D-088, D-092, D-093, D-095).
- Edit work: one dialog for a work's name, kind, years, place, website and note, with its team and a way to delete it; on the work's page and in the photo editor (D-098).
- Back and forward in the top bar (Alt+Left, Alt+Right, mouse side buttons); Settings has Works and People sections for editing and deleting them (D-099).
- Names and places are links wherever they are shown; a city is always written with its state; the work's page sets its facts out like the details panel (D-100).
- No pages for a work, person, place or tag: every name leads to the library filtered by it, with Edit work / Edit person there (D-119). The tray wraps its images under its cover, outlined in the accent, and grows out of the cover (D-120). Code pass (D-121). Unslop pass: Insights leads with one chart and lists the rest as an index; the sidebar hides empty values (D-122). Spacing is a 4 px grid (D-123). One width for every red line, the count raised on covers, a clear button in the search field (D-124). A quick light and dark switch in the top bar (D-125); the new theme sweeps out from it (D-126). "Make the whole photo a snip" removed (D-128). Look up in Edit work (D-129). The work in the image editor is changed only in Edit work (D-132). Transportation in the taxonomy (D-133). Look up uses the place in the form (D-131).
- Like things look alike: one red count, "City, State" everywhere, one set of name links, three heading levels, one quiet danger button, Edit work / Edit person (D-106). Every transition eases out strongly (D-107).
- Cover motion: images come out of the cover, the tray swaps across a row, closes back into it, and a cover in another row opens while the old tray closes with the pressed cover held still; rows, tray and page keep one clock (D-101).

## Phase 35: Finding things: the Index by question, colors, the map, measuring (done)

- The taxonomy is three levels deep and cleaner: 59 near-duplicates folded into their neighbours (a rail depot is a train station), the tags on images carried over by the upgrade; Transportation has nine types (D-133, D-134). The tag picker shows a tag's path on its own line.
- The Index is arranged by the question it answers (parts, what, who, where, when, how, yours, across), with places as a tree of country, state and city, decades as a strip, an A to Z rail, recent values, and a switch between this search and the whole library; it is also a full page (D-135). `state:` is a query field.
- Look up suggests type tags; a work's tags are edited in Edit work (D-136). The library filtered to one work or person shows its facts in a line; the viewer offers more by the same hand and in the same city; firms list their members (D-137).
- The details atlas: every snip, grouped by element (D-138). The timeline: works by decade, each by its first image, for the library or one architect (D-139).
- The map searches an area drawn on it (`area:`) and shows a photo on each cluster (D-140).
- Every image has a palette; `color:` and `tone:` search it, with a Color facet (D-141). Replaced by colors set by hand, as tags of a Color facet (D-146).
- Measure on drawings: set the scale once from a known length, then read any length (D-142).
- Full check passed on 2026-12-05 (88 frontend tests, every Rust test).

- The left sidebar is gone; Elements (the Index renamed) picks any number of values and shows them with ✓ or clears them with ✕; counts stand on the baseline, as tall as their names (D-147).

- Prominent architecture: a work marked by hand wears a medal on its title image, and `is:prominent` or Elements → Prominent works shows them (D-151).

- Quick tags on the keys 1 to 9, with a bar under a selection (D-152). Works can have a nickname, shown everywhere, with the full name kept and searchable (D-153). Images can be of no named work: Anonymous, out of the Inbox, grouped apart (D-154).

## Phase 36: Art, the linked Claude, importing (done, not yet tried on a PC)

- Art beside architecture: every image, work and folder is one or the other, with a switch in the top bar that scopes every screen; medium, dimensions and museum for works of art; Medium, Subject and Movements facets; seed version 10 (D-169).
- Art is framed on the piece: found on this PC when a photo comes in, set by hand in the viewer, or told by Claude. The photo is not changed (D-170).
- The user's own Claude says which work a photo shows: with an API key as images arrive, or from the Claude app over MCP. Sure answers are filed, the others are suggestions in the Inbox (D-171, D-172).
- Import photos from a memory card into a folder for art or for architecture; files take the name and the folder of their work, by a pattern the user sets, and follow every edit (D-173).
- Checked on Linux: every Rust test but two that need Windows paths, every web test, and the real app in a virtual screen with a folder standing for a card (import, frame, file, undo, rename, a file moved by hand). `docs/UNTESTED.md` lists what only Windows can show.

## Phase 37: macOS (done, not yet tried on a real Mac)

- The same app on macOS 14 and newer, one file for Apple silicon and Intel, outside the App Store (D-176 to D-179). Both systems share the code; what differs is in `platform` modules and `src/lib/platform.ts`.
- Paths compare and join the same way on both systems, and a library from one opens on the other. **Find folder…** in Settings points a folder to its new place.
- iCloud files stay in the cloud, HEIC and AVIF open with what macOS has, memory cards come from `/Volumes`, and the API key goes in the Keychain.
- The system's window buttons in the top bar, a menu bar, ⌘ keys, pinch to zoom, and the system's full screen.
- A release builds both systems, and the app updates itself on a Mac too.

## Known gaps

- The full Orderful DESIGN.md was not read (getdesign needs a sign-in). Tokens use Orderful's public values; swap exact values in `src/styles/tokens.css`.
- Fonts are Space Mono and Plus Jakarta Sans (asked for, D-087), not Orderful's Telegraf and Modern Gothic.
- Arrange mode renders every item of a collection (fine up to a few hundred; the grid view is virtualized).
- Smart collection covers run one search each on the Collections page.
- Present mode and compare fill the window; they do not switch Windows to full screen.
- The viewer and bulk edit take focus and block grid keys but do not trap Tab.
- Bulk edit draws the first 240 images of a selection (the rest are still edited).
- Exact duplicates show every file but offer no "stop indexing this copy" action yet (remove from library works per image).
- Only app-wide shortcuts can be rebound; grid, viewer, and annotate keys are fixed.
- On a Mac, photos dragged straight out of the Photos app do not arrive: Photos gives a promise of a file, not a file. Export them first, or drag them to a folder.
- The Mac app is not notarized, so macOS refuses it once, until Open Anyway is pressed in System Settings (D-179).
- Raw files with no photo beside them, and films, are not shown on a card and are not imported.
- Finding the piece without Claude works for one piece that stands clear of its wall. A photo of a busy room keeps its whole frame.
- The Claude app identifies images only when it is asked to; it can't start by itself as images arrive.
- An imported photo that OneDrive has moved to the cloud keeps its name until it is back on the PC.
- Import (of a library file) never overwrites titles or notes that already exist (by design); there is no merge view.
- HEIC and AVIF need the Windows codecs (HEIF/AV1 extensions); without them those files show "codec not installed".
- The installer is not code-signed, so Windows SmartScreen warns on first run.
- Performance was measured on the synthetic stress library, not on real 100k photo collections. After a change, the first whole-library search and counts take ~0.3 s and ~0.8 s (previous results stay on screen meanwhile).
- A photo added on its own that is later renamed or moved in Explorer shows as missing until it is dropped in again.
- Without a system frame, hovering the maximize button does not show Windows 11 snap layouts (Win+Z and dragging to a screen edge still work).
- The work and tags chosen in the Add dialog are not on the undo stack (remove them like any other tag, or delete the folder rule).
- A folder that contains a library folder can't be added; add its subfolders instead.
- Look up depends on what Wikidata has: some works have no architect or place there, and the city can come back as a district or neighbourhood.
- Updates come from this PC only (the folder `pnpm push:update` writes to); there is no update server, by design.
- Shortcut letters follow the printed key; on non-Latin layouts (Cyrillic, Greek) letter shortcuts need the Latin layout.
- The offline map stops at zoom 5 data (cities, major roads); pins are placed by hand; non-Latin map labels lose the characters outside the bundled Latin glyphs.
- Insights' coverage figures are one aggregate over every image; not yet timed on the 100k stress library.
- Color names come from five dominant colors per image and simple rules; they will sometimes disagree with the eye (a pale sky can read as white). Tones are judged from the same five colors.
- A measured line is not kept with the image; only the scale is. The scale assumes a drawing with one scale and no perspective.
- An area search finds only works with a pin on the map.
- No link from a work to Wikidata or its website: the app goes online only for Look up (rule 8).
