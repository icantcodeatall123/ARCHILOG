# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** `8d94ec2` Works are covers that open (2026-12-02), with one test's setup fixed after it. It covered D-095, D-096 and D-097.
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

### One place to edit a work (D-098)
- Changed: `edit/WorkEditor.tsx` (new), `edit/WorkSection.tsx` (Edit work button on the work card), `screens/entities.tsx` (Edit work on the work page), `strings.ts` (`workEditor`).
- No test written. Worth adding: edit the year and name and see them saved; a start year after the finish year is refused; delete leaves the images with no work.
- To check in the real app: renaming a work (search, covers and the map follow the new name); deleting a work with images.

### Back and forward; Works and People in Settings (D-099)
- Changed: `shell/HistoryButtons.tsx` (new), `shell/TopBar.tsx`, `screens/settings/Manage.tsx` (new), `screens/SettingsScreen.tsx`, `mocks/engine.ts` (`updatePerson`, `deletePerson`, `deleteProject`), `strings.ts`.
- No test written. Worth adding: back is disabled on the first page; a person renamed in Settings shows the new name; the filter narrows both lists.
- Tests that may need a look: `SettingsScreen.test.tsx` (two more sections; section headings are found by name), `App.test.tsx` (the top bar has more links and buttons).
- To check in the real app: Alt+Left and the mouse's back button; deleting a person who is still credited takes their credits off those works (the dialog says how many).

### Links everywhere; city with its state; the work's page (D-100)
- Changed: `components/Links.tsx` (new), `lib/useCityLabel.ts` (new), `screens/WorkFacts.tsx` (new), `grid/Card.tsx`, `grid/Cover.tsx`, `grid/Grid.tsx`, `screens/WorksScreen.tsx`, `screens/BrowseScreen.tsx`, `shell/IndexMenu.tsx`, `screens/MapScreen.tsx`, `screens/entities.tsx` (the team block removed).
- Tests that may need a look: anything that finds a caption, a cover or a sidebar city by its exact text (a city now reads "City, State"), and anything that looked for the team block or its Edit team button on the work's page (`TeamEditor.test.tsx`, `App.test.tsx`, `BrowseScreen.test.tsx`).
- No test written. Worth adding: a click on a name in a caption opens the person and leaves the selection alone.
- To check in the real app: a click on a link inside a card does not start a drag or change the selection; two cities of the same name.

### Cover motion (D-101)
- Changed: `grid/Grid.tsx` (the tray is drawn inside its row of covers; `SlideRow`; the page offset; rows kept while the page moves), `lib/layout.ts` (`LayoutTray.row`).
- Tests that may need a look: `BrowseScreen.test.tsx` covers test and `layout.test.ts` (the tray has one more field). The tray is still a `region` named after the work; it now sits inside the row's element rather than beside the rows.
- No test written for the motion.
- To check in the real app, by eye: open, same-row swap, close, a cover in a lower row while a tray is open above (the pressed cover should not move), Esc from far down a long tray, quick clicks on several covers, reduced motion.

### Cover motion 15% slower (D-102)
- Changed: `grid/Grid.tsx` (`SLOW`, `coverMotion`).
- No test needed beyond the covers test; nothing waits on these timings.
- To check in the real app, by eye: that the slower pace feels right, and quick clicks on several covers still turn around smoothly.

### An opened work goes to the top (D-103)
- Changed: `grid/Grid.tsx` (the scroll on open, `openRowTop`, the window height kept in state).
- No test written. Worth adding: opening the last cover leaves its row at the top, with the page taller than its content.
- To check in the real app, by eye: the slide to the top from a cover low in the window, opening the last row, closing at the bottom of a short library.

### Country list with the five most used first (D-104)
- Changed: `edit/CountrySelect.tsx` (new), `edit/PlaceFields.tsx`, `screens/settings/Manage.tsx` (Edit person), `strings.ts`.
- Tests that may need a look: `EditPanel.test.tsx` picks "United States" and "Canada" by name; a country in the top five now appears twice in the list (user-event picks the first, which is fine). Any test that typed into the person country box.
- No test written. Worth adding: the top five follow the counts; a person with "USA" opens as United States.
- To check in the real app: the order of the top five on the real library.

### Library in the top bar (D-105)
- Changed: `shell/TopBar.tsx`.
- Tests that may need a look: any test that finds the link named "Library" (the logo link and this one may now both match) or counts the top bar links.

### Like things look alike (D-106)
- Changed: `ui/count.tsx` (new), `ui/button.tsx` (`dangerQuiet`), `Links.tsx` (close the viewer, `LocationLinks`), `lib/useCityLabel.ts` (`usePlaceText`), `lib/works.ts` (`workFacts` takes the place writer), and about thirty screens and components (see the commit).
- Tests that may need a look: anything that reads a count as text beside a name ("Openings 12" is now two elements with the number in a raised span), finds a facet row by its whole text, expects "Edit" in Settings (now "Edit work" / "Edit person"), expects a place without its state, or finds the work name in the viewer's details as a plain button. `EditPanel.test.tsx`, `BrowseScreen.test.tsx`, `SettingsScreen.test.tsx`, `App.test.tsx`.
- No test written. Worth adding: `usePlaceText` borrows a state from another work in the same city; `workFacts` order.
- To check in the real app: counts in the sidebar at large numbers (four digits); Edit person on a person's page; links inside the viewer close it and go to the page.
- Known and left (larger changes): removable chips have three looks; move up/down three; compare and present close buttons top left; side rails mark the current item differently.

### Strong ease-out on every transition (D-107)
- Changed: `styles/tokens.css`, `styles/app.css`, `lib/motion.ts` (`glide*`), every user of the old spring tokens, `charts/animation.ts` and a few chart transitions.
- Tests that may need a look: `motion` token tests, if any read `springMove` or the spring CSS variables; the dev motion screen.
- To check in the real app, by eye: covers, the viewer's open and zoom-to-fit, panels and popovers, the page title's move between screens.

### A cover is its image alone (D-108)
- Changed: `grid/Cover.tsx`, `lib/layout.ts` (`COVER_STACK` removed; a row of covers is 8 px shorter).
- Tests that may need a look: `layout.test.ts` if it checks cover row heights or tray positions.

### One hover for everything (D-109)
- Changed: `styles/app.css` (base colour transition; `.al-tile`, `.al-tile-frame`), `styles/tokens.css` (`--al-hover-scale`, `--al-hover-dim`), `grid/Cover.tsx`, `grid/Card.tsx`, `WorksScreen.tsx`, `CollectionsScreen.tsx`, `DuplicatesScreen.tsx`, `entities.tsx`.
- No test needed beyond the existing ones; tests that check a class list on a cover or card may see the new classes.
- To check in the real app, by eye: hover across a busy grid (no flicker at row edges), a selected card under hover, dragging a card (it stays pressed in), dark mode, reduced motion.

### Small text 10% larger (D-110)
- Changed: `styles/tokens.css` (2xs, xs, sm, base), `styles/app.css` (html 13 px, body base), `grid/Grid.tsx` (`CAPTION_H` 64), `shell/TopBar.tsx` (Inbox count).
- Tests that may need a look: `layout.test.ts` and any test that computes positions from a 60 px caption.
- To check in the real app: long names in the sidebar and Settings rows truncate cleanly; the viewer details panel at its narrowest; the command palette and menus.

## A test that is sensitive to load

`Annotator.test.tsx` "stays light with 300 boxes" times 200 pointer moves and expects under 2000 ms. With the whole suite running it took 2027 ms once and failed; it passed three times alone and on the next full run. If it fails by a few percent, run it again before looking for a slowdown.

## Still to check by hand in the installed app

The suite passed, but these were only seen in the browser preview, which runs on sample data:

- The library loads grouped by work (the new sort runs a window function in the bundled SQLite).
- Works as covers on a real library: the motion itself (measured by position in the preview, not watched at full frame rate), a work with thousands of images, many works, opening a cover while another tray is still closing, reduced motion, dark mode, the uniform grid view inside a tray.
- The viewer's bar under the image at a narrow window, and with a toast or the tag popover near the bottom.
- Settings, Unused People and Works: deleting a real unused person and a real unused work (the backend commands had no UI before), and that someone credited only as a photographer is not listed.
- The jobs indicator appearing in the top bar during a scan, now that it is hidden when idle.
- "Make the whole photo a snip": the backend accepts the full-photo rect, and the snip's thumbnail, copy and export are the whole photo.
- Look up (D-082) against live Wikidata.
- The works gallery on a real library: covers, counts, and a kind typed by hand (not one of the listed kinds).
