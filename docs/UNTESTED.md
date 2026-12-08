# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** 2026-12-05, a second run the same day, in the same commit as this note (the design pass, D-143). 88 frontend tests and every Rust test passed, with fmt, clippy, typecheck, lint, bindings, a debug build and the smoke start. It covered D-122 to D-143; nothing needed fixing.
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

### Title image; palettes that include what the eye sees (D-144)
- Changed: `archilog-media/src/colors.rs` (rewritten), `pipeline.rs` and `lib.rs` (`palette`), `archilog-core/src/color.rs` (`PALETTE_VERSION`), `store/migrations/0006_palette_version.sql` (new), `store/src/colors.rs` (versions, `palette_stale`, `palette_refresh`), `store/src/search.rs` (the title image leads its work), `src-tauri/src/indexing.rs` (`refresh_palettes`), `grid/CardMenu.tsx`, `strings.ts`, mocks.
- Tests written or changed and not run: `colors.rs` (`a_mottled_brown_wall_is_in_the_palette`, `a_red_door_in_a_gray_photo`, and the three older ones against the new picker), `library.rs` (`title_image_leads_its_work`, `color_and_tone` now covers versions and refresh). `formats.rs` in archilog-media compares a first dominant color and may need a look. Everything compiles under clippy. The new SQL was run by hand on an in-memory SQLite (migrations 0004 and 0006, the palette rows, the ordering).
- **A schema change and a change to the main search: ask for a run.**
- To check in the real app: the first start after the update (palettes refresh in the background; open the photo of the stone wall again); a photo at night, in snow, of foliage; `color:brown` after the refresh; the title image on a work with many images, on the timeline and the map; undo of a title image from the Edit menu; a work whose title image is later removed from the library.

### Arranging the library sidebar (D-145)
- Changed: `src-tauri/src/settings.rs` (`sidebar_order`, `sidebar_hidden`), `src/ipc/bindings.ts` (regenerated), `components/grid/FacetSidebar.tsx` (new, moved out of `BrowseScreen.tsx`, with the arranging rows), `components/ui/editToggle.tsx` (new, now also the pencil in `viewer/InfoPanel.tsx`), `lib/sidebarLayout.ts` (new), `strings.ts`, mock settings.
- Checked in the browser preview: turning Elements off, moving Cities up and turning Works on change the sidebar; Esc and the check end arranging; "Back to the default" restores the old order and is then disabled; the viewer's pencil still has T and sits in its corner. Typecheck, lint and clippy pass. No test written: `sidebarLayout.ts` is pure and worth one. Locations was then taken off the list (it is in Cities and Countries).
- To check in the real app: the arrangement is still there after a restart; the BrowseScreen and EditPanel tests, which read the sidebar and the viewer's pencil.

### Colors set by hand; thumbnails that always show (D-146)
- Changed: `archilog-core` (`color.rs` removed, `facets.rs`, `query/ast.rs`, `query/resolve.rs`, `taxonomy.rs`), `seed/taxonomy.toml` (version 5, the Color facet), `archilog-media` (`colors.rs` removed, `decode.rs`, `pipeline.rs`, `lib.rs`), `archilog-index/src/scanner.rs`, `archilog-store` (`colors.rs` removed, `assets.rs`, `read.rs` (no palette; colors never name anything), `search.rs`, `lib.rs`, migration 0007), `src-tauri/src/indexing.rs`, `edit/EditPanel.tsx` (Colors section), `viewer/InfoView.tsx`, `grid/Thumb.tsx`, `grid/FacetSidebar.tsx`, `grid/FilterTokens.tsx`, `shell/IndexMenu.tsx`, `lib/querySuggest.ts`, strings, mocks, bindings.
- Tests changed and not run: `library.rs` (`colors_are_set_by_hand` replaces `color_and_tone`), `formats.rs` (the palette checks taken out), `taxonomy.rs` (seed version 5). Everything compiles under clippy with every target. Migration 0007 was run on a copy of the installed library: all 30 palettes cleared, no change marks or undo rows written, `asset_colors` gone. Checked in the browser preview: no Color section until a color is set; the swatches set and take off colors; the sidebar then shows Color; `color:red` finds the image; its name does not change; no palette in the viewer.
- **A migration, a seed upgrade and the main search: ask for a run.**
- To check in the real app: the first start (migration 0007, seed version 5 adding Color); setting colors on a selection in bulk edit; a color on a snip; the blank cards under a search (open and close the viewer a few times).

The suite passes, but these behaviours have no test of their own yet:

- Edit work: the year and name are saved; a start year after the finish year is refused; delete leaves the images with no work (D-098).
- Back is disabled on the first page; a person renamed in Settings shows the new name; the filter narrows both lists (D-099).
- A click on a name in a caption opens the library filtered by it and leaves the selection alone (D-100, D-119).
- Opening the last cover leaves its row at the top, with the page taller than its content (D-103).
- The country list's top five follow the counts; a person with "USA" opens as United States (D-104).
- `usePlaceText` borrows a state from another work in the same city; `workFacts` order (D-106).
- Edit work and Edit person appear only when the filter is exactly one work or one person (D-119).
- The tray's box is tested by position (`layout.test.ts`); its growing and shrinking (`grid/Tray.tsx`) is not (D-120).
- A card's menu acts on the whole selection when the card is part of it, and on the card alone when it is not (D-121).
- The Index page (`IndexScreen.tsx`), the atlas and the timeline have no screen test; the map's box drawing and cluster photos (`BuildingMap.tsx`) run only in a real WebGL map (D-135, D-138 to D-140).
- The viewer's palette opens the library by a color; a color filter shows its swatch (D-141).
- Measure: a line sets the scale through the prompt, the next reads its length, Shift straightens, Esc leaves (`viewer/Measure.tsx`, D-142). Only `lib/length.ts` and the store command are tested.
- Look up's suggested types are added on save; a work's tags are added and removed in Edit work (D-136).

## A test that is sensitive to load

`Annotator.test.tsx` "stays light with 300 boxes" times 200 pointer moves and expects under 2000 ms. With the whole suite running it took 2027 ms once and failed; it passed three times alone and on the next full run. If it fails by a few percent, run it again before looking for a slowdown.

## Still to check by hand in the installed app

The suite passed, but these were only seen in the browser preview, which runs on sample data:

- The tray's box (D-120) on real photos: a cover at the far right with one or two images (the box sits tight under it), a cover in the middle, the first cover, a work with many rows; the box growing out of the cover and shrinking back into it at each; opening one cover while another tray is closing; dark mode.
- Show only and Close on a cover: over a bright photo and a dark one; that neither starts a drag.
- The library filtered by a work, a person, a place and a tag (D-119): from a cover, the index, the palette, the map, the viewer's details and the tag manager; Edit work and Edit person there on the real database.
- Box selection and arrow keys inside an open tray.
- The side rails (D-114) and the caret colour in dark mode.
- The library loads grouped by work (the new sort runs a window function in the bundled SQLite).
- Works as covers on a real library: a work with thousands of images, many works, Esc from far down a long tray, the slide to the top when a low cover opens, reduced motion, the uniform grid view inside a tray.
- The strong ease-out (D-107) by eye: covers, the viewer's open and zoom-to-fit, panels and popovers, the page title's move between screens.
- The hover (D-109) across a busy grid (no flicker at row edges), on a selected card, while dragging a card, in dark mode and with reduced motion.
- The larger small text (D-110): long names in the sidebar and Settings rows truncate cleanly; the viewer's details panel at its narrowest; the command palette and menus.
- Counts in the sidebar at four digits.
- Renaming a work (search, covers and the map follow the new name); deleting a work with images; deleting a person who is still credited (D-098, D-099).
- A click on a link inside a card does not start a drag or change the selection; two cities of the same name (D-100).
- Alt+Left and the mouse's back button (D-099).
- The country list's top five on the real library (D-104).
- The viewer's bar under the image at a narrow window, and with a toast or the tag popover near the bottom.
- Settings, Unused People and Works: deleting a real unused person and a real unused work, and that someone credited only as a photographer is not listed.
- The jobs indicator appearing in the top bar during a scan, now that it is hidden when idle.
- Look up (D-082) against live Wikidata.
- A kind of work typed by hand (not one of the listed kinds) in the sidebar and on a cover.
- Unslop pass: Insights and the sidebar's empty values (D-122): Insights on the real library (many decades, many years taken, long names in the lists, a facet with no values), at a narrow window and in dark mode; the Inbox sidebar.
- Spacing is a 4 px grid (D-123): every screen at the smallest window (1000 x 640) with the window buttons in the top bar, and during a scan when the jobs indicator is there too; the viewer's bar and details panel; dialogs with long content (edit work, the team editor); 125% and 100% display scaling.
- One red line; raised counts on covers; the search field clears (D-124): the tray's line against the open cover's and a selected image's at 100% and 125% scaling, in dark mode; the arrow against the first image of a tray; focus on a field, a button and a link with the keyboard; the clear button with a long query and with the suggestions open; a plain work name of two words.
- A quick switch between light and dark (D-125): the sweep in WebView2 with real photos on screen, at 100% and 125% scaling and with the interface scale changed in Settings; the setting is saved and comes back after a restart; the viewer stays black; Ctrl+Shift+L does nothing unwanted in WebView2.
- "Make the whole photo a snip" is removed (D-128): a photo that already has a whole-photo snip: it is listed as "Whole photo", has no outline, does not block drawing, and can be deleted.
- Look up in Edit work (D-129): Look up against live Wikidata from Edit work; saving a found work with no team adds the people; a work that has a team keeps it; the map position moves; a long dialog at the smallest window.
- The work in the image editor is changed only in Edit work (D-132, replaces D-130): the heading line at the panel's narrowest with a long kind name; Edit work then Edit team adds a person and the card shows it.
- The Index, arranged by question (D-135): Places on the real library (US states, regions elsewhere, a city typed with its state); the rail at the smallest window; the Index page with a long Elements list; narrowing over a search with many results; dark mode.
- A work's tags in Edit work, and types from Look up (D-136): Look up against live Wikidata on a station, a museum, a church and a bridge; the suggested types are right and are added on Save; tags added in the dialog show on the work's images.
- Facts on a filtered work or person; more from; firm members (D-137): the strip on a work with several authors and no place; On the map flies to the work on a cold start; Safdie Architects with Moshe Safdie as a member, and the strip on each; More by on a work by two people.
- The details atlas (D-138): the atlas on a library with hundreds of snips (speed of the grouped search); a snip tagged two elements; the Group menu's Element on the library.
- The timeline (D-139): a library spanning centuries (many empty decades); two works of one name; an architect's timeline from their facts line; dark mode.
- Search an area; photos on clusters (D-140): drawing over the floating panel; letting go outside the window; a box across the date line in the Pacific; cluster photos after zooming and panning a lot (markers added and removed); dark mode; reduced motion.
- Colors and tones (D-141): the first open of a large library (fill time); whether the names match what you would say for your own photos (night shots, sepia, snow, foliage); the palette in dark mode; a color filter combined with an element.
- Measure on drawings (D-142): a large scan zoomed past the preview (the original loads; lengths must not change); a rotated phone photo (EXIF orientation); undo of Set scale from the menu; the export and import of a library with a scale; Space to pan while measuring.
- Design pass (D-143): the top bar at the smallest window with the window buttons, during a scan (the jobs indicator) and with an update waiting; a very long group in the Index (taller than a column); a work and a person with the same name; the timeline and the decade strip on a library that spans centuries; dark mode.
