# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** `22cb987` Title case headers; a quiet top bar; reset the size; delete what is unused (2026-12-02), with one test fixed after it. It covered D-093 and D-094.
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

### A box's title is at its top; corners nest (D-095)
- Changed: `lib/layout.ts` (caption at the head of the first part of a block, read from its first image; `inner` and `fit` take whether the part has the caption; `BLOCK_RADIUS` 18), `grid/Card.tsx` (caption padding under the text in a box), `grid/Grid.tsx` (comment).
- No test changed. `layout.test.ts` should still pass (one box and one caption per work, photos 10 px apart); the packing script was rerun by hand at three widths.
- To check: an L-shaped box and a step-shaped box in the real library (title over the first photos); a very long title in a narrow first part.

### The viewer's bar is under the image (D-096)
- Changed: `viewer/Viewer.tsx` (the bar moved after the stage and the draw bar; buttons use `viewerBar`; the draw bar's commands take the same shape), `ui/button.tsx` (`viewerBar` variant), `strings.ts` (`viewer.bar`).
- No test changed. Viewer and Annotator tests find these buttons by name, which did not change; a test that finds the draw bar as the only toolbar would now find two.
- To check: the bar at a narrow window (the name is cut first); a toast or the tag popover near the bottom; triage and bulk edit, which have their own bars.

### Works are covers that open (D-097)
- Changed: `lib/layout.ts` (`computeCovers`, `justify`; the packer removed; rows carry a `key`), `grid/Grid.tsx` (covers, the tray, the motion, cover cards fetched by group), `grid/Cover.tsx` (new), `grid/Card.tsx` (caption back to one form), `state/ui.ts` (`openGroup`), `BrowseScreen.tsx` (`covers`), `strings.ts`.
- Tests written or changed but not run: `layout.test.ts` "shows each group as one cover, and opens one group's images in a tray under its row" (replaces the packing test); `BrowseScreen.test.tsx` "works as covers" (new); `BrowseScreen.test.tsx` and `EditPanel.test.tsx` now switch grouping off before each test, since they work on the images themselves.
- Likely to fail: any other test that expects image cards in the library without opening a work (Annotator, names, IndexMenu and Collections tests open the viewer or other screens and should be fine).
- To check in the real app: the motion itself (it was verified by state, not by eye); a work with thousands of images; many works; opening a cover while another tray is still closing; reduced motion; dark mode; the uniform grid view inside a tray.

## Still to check by hand in the installed app

The suite passed, but these were only seen in the browser preview, which runs on sample data:

- The library loads grouped by work (the new sort runs a window function in the bundled SQLite).
- The packed boxes on a real library: a work with thousands of photos, many works of one photo, scrolling speed, arrow keys across boxes of different heights, the marquee, captions off, dark mode, the uniform grid view.
- Settings, Unused People and Works: deleting a real unused person and a real unused work (the backend commands had no UI before), and that someone credited only as a photographer is not listed.
- The jobs indicator appearing in the top bar during a scan, now that it is hidden when idle.
- "Make the whole photo a snip": the backend accepts the full-photo rect, and the snip's thumbnail, copy and export are the whole photo.
- Look up (D-082) against live Wikidata.
- The works gallery on a real library: covers, counts, and a kind typed by hand (not one of the listed kinds).
