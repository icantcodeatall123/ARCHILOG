# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** 2026-12-08, in the same commit as this note (colors set by hand, D-146). 88 frontend tests and all 214 Rust tests passed, with fmt, clippy, typecheck, lint, bindings, a debug build and the smoke start. It covered D-144 to D-146; two tests still counted eight seeded facets and now count nine (Color). An earlier run stopped on a corrupt build file (`miniz_oxide`, linker error LNK1103), cleared by rebuilding it.
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

### Counts on the baseline; no left sidebar; Elements picks (D-147)
- Changed: `ui/count.tsx` and every row with a count (`EditPanel`, `Cover`, `Grid`, `TopBar`, `InfoView`, `FilterTokens`, the Atlas, Browse, Collections, Duplicates, Index, Insights, Settings, Tag manager, Timeline and Manage screens); `grid/FacetSidebar.tsx` and `lib/sidebarLayout.ts` removed; `BrowseScreen.tsx`, `CollectionsScreen.tsx`; `src-tauri/src/settings.rs` (the sidebar fields out), bindings; `shell/IndexMenu.tsx` (picks, ✓ and ✕), `lib/queryText.ts` (`pickState`, `togglePick`); strings; mocks.
- Tests: `IndexMenu.test.tsx` rewritten for picking (keyboard pick and Ctrl+Enter; picks across lists and taking one out; ✕; places and decades; general index and combinations); the sidebar tests in `BrowseScreen.test.tsx` removed; `App.test.tsx` adjusted. New `queryText.test.ts` cases for picks were run once (7 passed); the rest was not run. Typecheck and lint pass. Checked in the browser preview: counts on the baseline in titles, covers, the top bar and Insights; picking Beam, Column and leaving out Door; ✓ gives `element:Beam,Column` (14 snips); no console errors.
- To check in the real app: counts in every place at the smallest window; Elements with a long list of picks (the chips row wraps); a search typed by hand, then Elements (its filters start picked); Ctrl+Enter.

### Elements: all values or only those in use (D-148)
- Changed: `shell/IndexMenu.tsx` (the toggle; picked values always listed), `strings.ts`.
- Not run: no test written. Checked in the browser preview: Elements went from 34 values to 15 with In use, none without a count; no console errors.
- To check in the real app: the choice after closing and reopening Elements, and after a restart; In use over a search (only that search's values); a picked value with no images in this search stays listed.

### Inbox only when it has images; Settings as a gear; a new light and dark icon (D-149)
- Changed: `shell/TopBar.tsx`, `icons.tsx` (`IconGear`, `IconContrast`; `IconSun` and `IconMoon` removed).
- Not run: no test written. Checked in the browser preview: the gear beside the light and dark button, red on Settings; the two icons side by side at large size; Inbox with its count (the sample library always has images waiting, so its hiding was not seen).
- To check in the real app: triage the inbox to empty and see Inbox leave the bar; Ctrl+3 then shows the empty inbox; the gear in dark mode.

### Remove from library by right-click (D-150)
- Changed: `grid/CardMenu.tsx`.
- Not run: no test written. Checked in the browser preview: two Inbox images selected, right-click, "Remove 2 images from library", the Inbox went from 3 to 1 with an Undo toast. Then shown in every image card's menu (asked for), seen in the library too.
- To check in the real app: Undo from the toast and from the Edit menu; a right-click on a card outside the selection removes only that card.

### Prominent architecture (D-151)
- Changed: `store/migrations/0008_prominent.sql` (new), `archilog-core` (`SetProminent`, `IsWhat::Prominent`, `is:prominent` and `is:famous`), `store` (`commands.rs`, `read.rs`: `ProjectInfo.prominent`, `CardView.prominent`; `search.rs`; `interchange.rs`), bindings; `icons.tsx` (`IconMedal`), `ui/medal.tsx` (new), `grid/Cover.tsx`, `grid/Card.tsx`, `grid/Grid.tsx`, `edit/WorkEditor.tsx`, `edit/WorkSection.tsx`, `TimelineScreen.tsx`, `lib/indexShape.ts`, `lib/querySuggest.ts`, strings, mocks.
- Tests written or changed and not run: `library.rs` (`prominent_works`: set, `is:prominent` and its negation, on the work and its cards, undo); two `query_resolve` snapshots (the `is:` message names prominent). Everything compiles under clippy with every target; typecheck and lint pass. Checked in the browser preview: the switch in Edit work; the medal on the cover, on the title image's card and on the timeline; Elements → Prominent works gives `is:prominent` and its images; no console errors.
- **A migration: ask for a run.**
- To check in the real app: the first start (migration 0008); a work marked prominent, then undone from the Edit menu; export and import of a prominent work.

## Tests worth writing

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
- Measure on drawings (D-142): a large scan zoomed past the preview (the original loads; lengths must not change); a rotated phone photo (EXIF orientation); undo of Set scale from the menu; the export and import of a library with a scale; Space to pan while measuring.
- Design pass (D-143): the top bar at the smallest window with the window buttons, during a scan (the jobs indicator) and with an update waiting; a very long group in the Index (taller than a column); a work and a person with the same name; the timeline and the decade strip on a library that spans centuries; dark mode.
- Title image (D-144): on a work with many images, on the timeline and the map; undo of a title image from the Edit menu; a work whose title image is later removed from the library.
- Arranging the sidebar (D-145): the arrangement after a restart; a facet you make later (it starts off, at the end).
- Colors set by hand (D-146): the first start (migration 0007 clears the old palettes; seed version 5 adds Color); colors on a selection in bulk edit, partly set (the dashed ring); a color on a snip; a card dropped on a color in the sidebar; the Color section absent until a color is set. The blank cards under a search: open and close the viewer a few times and watch for cards that stay empty.
