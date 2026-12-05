# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** 2026-12-02, in the same commit as this note (no pages, the tray's box, the code pass). 82 frontend tests and every Rust test passed, with fmt, clippy, typecheck, lint, bindings, a debug build and the smoke start. It covered D-115a to D-121.
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

### Unslop pass: Insights and the sidebar's empty values (D-122)
- Changed: `screens/InsightsScreen.tsx` (rewritten: lead chart, coverage, ranked lists as an index), `screens/BrowseScreen.tsx` (the sidebar hides values with a count of 0), `strings.ts` (insights).
- Tests that may need a look: `InsightsScreen.test.tsx` was rewritten with the screen and has not been run (it opens the decade chart's table, then clicks the first name in the Elements list); `BrowseScreen.test.tsx` if it expects a sidebar value with a count of 0.
- To check in the real app: Insights on the real library (many decades, many years taken, long names in the lists, a facet with no values), at a narrow window and in dark mode; the Inbox sidebar.

### Spacing is a 4 px grid (D-123)
- Changed: `styles/app.css` (`--spacing: 4px`), `shell/TopBar.tsx` (gaps below 1280 px), `screens/TagManagerScreen.tsx` (swatch size).
- Tests that may need a look: any test that measures a size in pixels; none is known to.
- To check in the real app: every screen at the smallest window (1000 x 640) with the window buttons in the top bar, and during a scan when the jobs indicator is there too; the viewer's bar and details panel; dialogs with long content (edit work, the team editor); 125% and 100% display scaling.

### One red line; raised counts on covers; the search field clears (D-124)
- Changed: `styles/tokens.css` and `styles/app.css` (the token and the three utilities), `grid/Tray.tsx` (the arrow), `grid/Cover.tsx`, `grid/Card.tsx`, `grid/Grid.tsx`, `ui/count.tsx` (one form), `shell/TopBar.tsx` (clear button), and the focus classes in `ui/button.tsx`, `ui/controls.tsx`, `Links.tsx`, `edit/EditPanel.tsx`, `edit/BulkEdit.tsx`, `viewer/InfoPanel.tsx`, `CollectionsScreen.tsx`, `TagManagerScreen.tsx`, `shell/DropHandler.tsx`, `shell/GettingStarted.tsx`, `shell/UpdateButton.tsx`.
- Tests that may need a look: any that finds a cover's count by its place in the caption; none is known to read a ring class.
- To check in the real app: the tray's line against the open cover's and a selected image's at 100% and 125% scaling, in dark mode; the arrow against the first image of a tray; focus on a field, a button and a link with the keyboard; the clear button with a long query and with the suggestions open; a plain work name of two words.

### A quick switch between light and dark (D-125)
- Changed: `lib/theme.ts` (new), `shell/TopBar.tsx`, `shell/GlobalKeys.tsx`, `shell/CommandPalette.tsx`, `lib/shortcuts.ts`, `icons.tsx`, `styles/app.css`, `strings.ts`.
- Tests that may need a look: `IndexMenu.test.tsx` or others that count top bar buttons; the shortcut list in `SettingsScreen.test.tsx`.
- The switch now sweeps out from its button (D-126, D-127; 1400 ms, eased out): `lib/theme.ts`, `styles/app.css`, `styles/tokens.css`, `shell/TopBar.tsx`.
- To check in the real app: the sweep in WebView2 with real photos on screen, at 100% and 125% scaling and with the interface scale changed in Settings; the setting is saved and comes back after a restart; the viewer stays black; Ctrl+Shift+L does nothing unwanted in WebView2.

### "Make the whole photo a snip" is removed (D-128)
- Changed: `viewer/InfoPanel.tsx`, `viewer/InfoView.tsx`, `lib/snips.ts`, `annotate/Annotator.tsx` (comment), `strings.ts`.
- Run: the viewer, edit and annotate tests (14 passed).
- To check in the real app: a photo that already has a whole-photo snip: it is listed as "Whole photo", has no outline, does not block drawing, and can be deleted.

### Look up in Edit work (D-129)
- Changed: `edit/WorkLookup.tsx` (new), `edit/WorkEditor.tsx`, `edit/WorkSection.tsx` (uses the shared lookup), `ui/dialog.tsx` (height cap), `strings.ts`.
- Tests that may need a look: `TeamEditor.test.tsx` (opens Edit work), any test of the new-work form's lookup.
- To check in the real app: Look up against live Wikidata from Edit work; saving a found work with no team adds the people; a work that has a team keeps it; the map position moves; a long dialog at the smallest window.

### The work in the image editor is changed only in Edit work (D-132, replaces D-130)
- Changed: `edit/WorkSection.tsx` (WorkCard read-only; Credits and PlaceForm removed; KindSelect back to two sizes), `edit/shared.tsx` (Section actions), `strings.ts`.
- Tests that may need a look: `EditPanel.test.tsx` and `TeamEditor.test.tsx` if they add a person, change a role, or edit the place from the card.
- To check in the real app: the heading line at the panel's narrowest with a long kind name; Edit work then Edit team adds a person and the card shows it.

### Look up uses the place in the form (D-131)
- Changed: `src-tauri/src/lookup.rs` (wider search, ranking by place, the second search, label and description in the details query), `ipc/bindings.ts` (regenerated), `ipc/index.ts`, `edit/WorkLookup.tsx` (`placeHint`), `edit/WorkEditor.tsx`, `edit/WorkSection.tsx`, `mocks/handlers.ts`, `strings.ts`.
- Run: the lookup's Rust tests (4 passed, two of them new) and clippy on the app crate.
- To check in the real app, against live Wikidata: "Union Station" with Saint Louis, MO; a name with a city that is not in the first 50 (the second search); a name with only a country; a name with no place (unchanged); the time it takes with 50 names.

### Transportation in the taxonomy (D-133)
- Changed: `seed/taxonomy.toml` (version 3), `archilog-core/src/taxonomy.rs` (`seed_key` on a tag), `mocks/fixtures.ts`, `docs/TAXONOMY.md`.
- Checked: the embedded taxonomy loads (496 tags, no duplicate keys) in a scratch program; not by the test suite.
- Tests that may need a look: `archilog-core` taxonomy tests that count tags or groups; `archilog-store` seed upgrade tests.
- To check in the real app after the update: Types shows Transportation; images tagged Airport, Station, Bridge or Parking before keep the tag, now under Transportation (Station as Train station); the starter catalog's TWA Flight Center is an Airport; a backup was taken before the upgrade.

### A cleaner taxonomy, three levels deep (D-134)
- Changed: `seed/taxonomy.toml` (version 4), `archilog-core/src/taxonomy.rs` (nesting, group aliases, retire), `archilog-store/src/seed.rs` (retiring, free-text rebuild after an upgrade), `mocks/fixtures.ts`, `InsightsScreen.tsx`.
- Run: the taxonomy tests and the seed upgrade tests (a new one covers nesting and retiring).
- To check in the real app after the update: a backup named seed-upgrade is made; images tagged Glass facade are now Curtain wall, Brick facade is Envelope and facade plus Brick; Window lists its variants in the tag manager; `element:window` finds bay windows; a tag you had renamed is untouched.

### The Index, arranged by question (D-135)
- Changed: `shell/IndexMenu.tsx` (rewritten), `lib/indexShape.ts` (new), `screens/IndexScreen.tsx` (new), `archilog-store/src/search.rs` (Places facet, `state:`), `archilog-core` (`FixedFacet::Places`, `EntityField::State`), `state/recent.ts`, `ipc/queries.ts`, `mocks/engine.ts`, `querySuggest.ts`, `FilterTokens.tsx`, `strings.ts`, the router.
- Run: the Index tests (one new: places and decades) and a new store test for the places tree.
- To check in the real app: Places on the real library (US states, regions elsewhere, a city typed with its state); the rail at the smallest window; the Index page with a long Elements list; narrowing over a search with many results; dark mode.

### A work's tags in Edit work, and types from Look up (D-136)
- Changed: `edit/WorkEditor.tsx`, `edit/WorkSection.tsx` (new-work form), `edit/WorkLookup.tsx` (`suggestTypes`), `strings.ts`.
- To check in the real app: Look up against live Wikidata on a station, a museum, a church and a bridge; the suggested types are right and are added on Save; tags added in the dialog show on the work's images.

### Facts on a filtered work or person; more from; firm members (D-137)
- Changed: `screens/SubjectFacts.tsx` (new), `screens/FilterActions.tsx`, `screens/MapScreen.tsx` (`work` search param), `components/viewer/InfoView.tsx` (MoreFrom), `screens/settings/Manage.tsx` (members), `mocks/engine.ts`, `mocks/fixtures.ts`, the router, `strings.ts`.
- To check in the real app: the strip on a work with several authors and no place; On the map flies to the work on a cold start; Safdie Architects with Moshe Safdie as a member, and the strip on each; More by on a work by two people.

### The details atlas (D-138)
- Changed: `screens/AtlasScreen.tsx` (new), `archilog-store/src/search.rs` (`GroupBy::Element`), `components/grid/Grid.tsx` (`view`), `mocks/engine.ts`, `lib/indexShape.ts`, the router, `strings.ts`.
- Run: a new store test for grouping by element.
- To check in the real app: the atlas on a library with hundreds of snips (speed of the grouped search); a snip tagged two elements; the Group menu's Element on the library.

### The timeline (D-139)
- Changed: `screens/TimelineScreen.tsx` (new), `screens/SubjectFacts.tsx` (Timeline link), `lib/indexShape.ts`, the router, `strings.ts`.
- To check in the real app: a library spanning centuries (many empty decades); two works of one name; an architect's timeline from their facts line; dark mode.

### Search an area; photos on clusters (D-140)
- Changed: `query/ast.rs`, `query/resolve.rs` (`area:`), `store/search.rs` (area SQL), `components/map/BuildingMap.tsx` (drawing, cluster markers), `screens/MapScreen.tsx`, `grid/FilterTokens.tsx`, `mocks/engine.ts`, `styles/app.css`, `strings.ts`. Tests: `area_and_state` (core), `area_finds_works_in_a_box` (store) pass.
- To check in the real app: drawing over the floating panel; letting go outside the window; a box across the date line in the Pacific; cluster photos after zooming and panning a lot (markers added and removed); dark mode; reduced motion.

### Colors and tones (D-141)
- Changed: `archilog-core/src/color.rs` (new), `query/ast.rs`, `query/resolve.rs`, `facets.rs` (Colors), `store/migrations/0004_asset_colors.sql` (new), `store/src/colors.rs` (new), `store/src/lib.rs` (fill on open), `assets.rs`, `search.rs` (SQL and facet), `read.rs` (color names and tones on the viewer item), `ui/swatch.tsx` (new), `viewer/InfoView.tsx` (palette), `shell/IndexMenu.tsx`, `screens/IndexScreen.tsx`, `screens/BrowseScreen.tsx`, `grid/FilterTokens.tsx`, `lib/indexShape.ts`, `lib/querySuggest.ts`, `tokens.css`, `app.css`, mocks. Tests: `color::tests` (core) and `color_and_tone` (store) pass.
- To check in the real app: the first open of a large library (fill time); whether the names match what you would say for your own photos (night shots, sepia, snow, foliage); the palette in dark mode; a color filter combined with an element.

### Measure on drawings (D-142)
- Changed: `archilog-core/src/model.rs` (DrawingScale, LengthUnit), `command.rs` (setDrawingScale), `store/migrations/0005_drawing_scale.sql` (new), `commands.rs`, `read.rs`, `interchange.rs`, `viewer/Measure.tsx` (new), `viewer/Viewer.tsx`, `state/ui.ts`, `lib/length.ts` (new), `lib/shortcuts.ts`, `ipc/types.ts`, `strings.ts`, mocks. Tests: `drawing_scale` (store) and `length.test.ts` pass; measured in the browser preview.
- To check in the real app: a large scan zoomed past the preview (the original loads; lengths must not change); a rotated phone photo (EXIF orientation); undo of Set scale from the menu; the export and import of a library with a scale; Space to pan while measuring.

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
