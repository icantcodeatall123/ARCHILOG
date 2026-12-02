# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** 2026-12-02, after `0e2e55b` Polish (D-114), with one test brought up to date and the present/compare Escape fix in the same commit as this note. 80 frontend tests and every Rust test passed, with fmt, clippy, typecheck, lint, bindings, a debug build and the smoke start. It covered D-111 to D-114.
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

### Wheel scrolling glides; titles keep their descenders (D-115)
- Changed: `lib/momentumScroll.ts` (new), `app/providers.tsx` (installs it), `lib/motion.ts` and `styles/tokens.css` (wheel tokens), `styles/app.css` (overscroll), `components/PageHero.tsx` and `BrowseScreen.tsx` (title room).
- No test written. Worth adding: a notch glides and stops; at the end it springs back; a touchpad-sized event is left alone; reduced motion leaves the wheel alone.
- To check in the real app, by feel: a real mouse wheel in the library, the sidebar, the details panel, Settings and a menu; a touchpad (it should feel as before); scrolling inside a note box; the viewer's wheel zoom and the map still work; the cover tray opening while a glide runs.

### The tray has no heading line; larger arrow (D-116)
- Changed: `lib/layout.ts` (`TRAY_ARROW`, `TRAY_HEAD` 34, `TRAY_LIFT` 16), `grid/Grid.tsx` (the tray's heading removed, the arrow, the button tab).
- Tests that may need a look: `layout.test.ts` (tray positions), `BrowseScreen.test.tsx` covers test if it finds the tray's name in a heading line or its count.
- To check in the real app: the arrow against the open cover at every width; the button tab against a tall first image; dark mode.

### The hero is a hard-edged cut-out (D-117)
- Changed: `components/PageHero.tsx` (stage, white tab, CSS entrance), `styles/app.css` (`al-hero-in`; the fade removed), `styles/tokens.css` (`--al-hero-notch`), `BrowseScreen.tsx` and `CollectionsScreen.tsx` (title width, buttons wrap).
- To check in the real app: the tab against dark and bright photos; dark mode (the tab is the page's colour); a long two-line name; a collection's buttons at a narrow window; going back to a work page shown before (the image must appear).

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

- The hero pages (D-113) on real photos: a dark image, a bright one, a tall one; dark mode; a long work name over two lines; a short window; choosing a banner on the real database (D-112).
- Scrolling from a work's banner into its photos on a work with many images; box selection and arrow keys on a work's page.
- The side rails (D-114) and the caret colour in dark mode.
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

