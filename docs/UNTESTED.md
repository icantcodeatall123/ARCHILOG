# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** 2026-12-02, after `633fde3` Small text 10% larger, with two tests brought up to date in the same commit as this note. 80 frontend tests and every Rust test passed, with fmt, clippy, typecheck, lint, bindings, a debug build and the smoke start. It covered D-098 to D-110.
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

### Level count under image tiles (D-111)
- Changed: `ui/count.tsx` (`level`), `grid/Cover.tsx`, `WorksScreen.tsx`, `CollectionsScreen.tsx`.
- No test needed; no test reads the count's position.

### A work's page opens on its banner; choosing the banner (D-112)
- Changed: `BrowseScreen.tsx` (`fill`), `grid/Grid.tsx` (`top`, `scrollMargin`, marquee from the list's box, keys), `screens/entities.tsx` (`Hero`, `BannerPicker`), `edit/WorkSection.tsx` (Use as the work's banner), `mocks/engine.ts` and `fixtures.ts` (`setHeroAsset`), `strings.ts`.
- Tests that may need a look: anything on the work page that expects the header outside the grid, or finds the hero as a single button; box selection tests (now measured from the list).
- No test written. Worth adding: choosing a banner sets it and the dialog closes; Use as the work's banner.
- To check in the real app: a work with many images scrolls smoothly from the banner into the photos; box selection and arrow keys on a work's page; the banner at a short window; the set-hero command on the real database.

### Pages about one thing open on a hero (D-113)
- Changed: `components/PageHero.tsx` (new), `BrowseScreen.tsx` (`hero` replaces `fill`), `screens/entities.tsx` (work, person, tag, place), `CollectionsScreen.tsx` (smart and manual), `styles/app.css` (`.al-hero-fade`), `styles/tokens.css`, `strings.ts` (`entities.kinds`).
- Tests that may need a look: tests that find the page heading at its old size or the banner as a button; the tag page test if it reads the facts line (the facet key is gone from it); collection tests that find the header above the grid (it is inside the grid's scroll when there are items).
- To check in the real app: the hero on real photos (a dark image, a bright one, a tall one), dark mode, a long work name over two lines, a short window, a person with no images of their own.

### Polish: move controls, rails, chips, closes, caret (D-114)
- Changed: `ui/rail.tsx` (new: `MoveButtons`, `railItem`), `team/TeamEditor.tsx`, `CollectionsScreen.tsx` (arrange list), `TagManagerScreen.tsx`, `SettingsScreen.tsx`, `shell/IndexMenu.tsx`, `intake/AddDialog.tsx`, `RulesScreen.tsx`, `grid/FilterTokens.tsx`, `compare/Compare.tsx`, `present/PresentMode.tsx`, `styles/app.css`.
- Tests that may need a look: `TeamEditor.test.tsx` (move buttons keep their names), collection arrange tests that click "Remove" by text (now a button named Remove with an icon), Add dialog tests that find a chosen item's remove button (now "Remove …" on the chip), tag manager tests that find Move up/down (now always present, shown on hover).
- To check in the real app: Settings rail and the tag manager's rail in dark mode; the caret colour in inputs.

## Tests worth writing

The suite passes, but these behaviours have no test of their own yet:

- Edit work: the year and name are saved; a start year after the finish year is refused; delete leaves the images with no work (D-098).
- Back is disabled on the first page; a person renamed in Settings shows the new name; the filter narrows both lists (D-099).
- A click on a name in a caption opens the person and leaves the selection alone (D-100).
- Opening the last cover leaves its row at the top, with the page taller than its content (D-103).
- The country list's top five follow the counts; a person with "USA" opens as United States (D-104).
- `usePlaceText` borrows a state from another work in the same city; `workFacts` order (D-106).

## A test that is sensitive to load

`Annotator.test.tsx` "stays light with 300 boxes" times 200 pointer moves and expects under 2000 ms. With the whole suite running it took 2027 ms once and failed; it passed three times alone and on the next full run. If it fails by a few percent, run it again before looking for a slowdown.

## Still to check by hand in the installed app

The suite passed, but these were only seen in the browser preview, which runs on sample data:

- The library loads grouped by work (the new sort runs a window function in the bundled SQLite).
- Works as covers on a real library: the motion itself (measured by position in the preview, not watched at full frame rate), a work with thousands of images, many works, opening a cover while another tray is still closing, Esc from far down a long tray, the slide to the top when a low cover opens, reduced motion, dark mode, the uniform grid view inside a tray.
- The strong ease-out (D-107) by eye: covers, the viewer's open and zoom-to-fit, panels and popovers, the page title's move between screens.
- The hover (D-109) across a busy grid (no flicker at row edges), on a selected card, while dragging a card, in dark mode and with reduced motion.
- The larger small text (D-110): long names in the sidebar and Settings rows truncate cleanly; the viewer's details panel at its narrowest; the command palette and menus.
- Counts in the sidebar at four digits; Edit person on a person's page; links inside the viewer close it and go to the page (D-106).
- Renaming a work (search, covers and the map follow the new name); deleting a work with images; deleting a person who is still credited (D-098, D-099).
- A click on a link inside a card does not start a drag or change the selection; two cities of the same name (D-100).
- Alt+Left and the mouse's back button (D-099).
- The country list's top five on the real library (D-104).
- The viewer's bar under the image at a narrow window, and with a toast or the tag popover near the bottom.
- Settings, Unused People and Works: deleting a real unused person and a real unused work, and that someone credited only as a photographer is not listed.
- The jobs indicator appearing in the top bar during a scan, now that it is hidden when idle.
- "Make the whole photo a snip": the backend accepts the full-photo rect, and the snip's thumbnail, copy and export are the whole photo.
- Look up (D-082) against live Wikidata.
- The works gallery on a real library: covers, counts, and a kind typed by hand (not one of the listed kinds).

