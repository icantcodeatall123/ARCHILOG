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

## A test that is sensitive to load

`Annotator.test.tsx` "stays light with 300 boxes" times 200 pointer moves and expects under 2000 ms. With the whole suite running it took 2027 ms once and failed; it passed three times alone and on the next full run. If it fails by a few percent, run it again before looking for a slowdown.

## Still to check by hand in the installed app

The suite passed, but these were only seen in the browser preview, which runs on sample data:

- The library loads grouped by work (the new sort runs a window function in the bundled SQLite).
- Works as covers on a real library: the motion itself (it was verified by state, not by eye), a work with thousands of images, many works, opening a cover while another tray is still closing, reduced motion, dark mode, the uniform grid view inside a tray.
- The viewer's bar under the image at a narrow window, and with a toast or the tag popover near the bottom.
- Settings, Unused People and Works: deleting a real unused person and a real unused work (the backend commands had no UI before), and that someone credited only as a photographer is not listed.
- The jobs indicator appearing in the top bar during a scan, now that it is hidden when idle.
- "Make the whole photo a snip": the backend accepts the full-photo rect, and the snip's thumbnail, copy and export are the whole photo.
- Look up (D-082) against live Wikidata.
- The works gallery on a real library: covers, counts, and a kind typed by hand (not one of the listed kinds).
