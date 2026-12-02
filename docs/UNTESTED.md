# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** `5a8e6e7` Look up a work online (2026-12-01).
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

### Three-line captions (D-083)
- Changed: `src/components/grid/Card.tsx` (`captionLines` returns title, by, place; `Caption` draws three lines), `src/components/grid/Grid.tsx` (`CAPTION_H` 40 → 58).
- Tests touched but not run: `src/components/edit/EditPanel.test.tsx` expects `["Fly's Eye Dome", "", "Bentonville, Arkansas"]`.
- To check: vitest for EditPanel and the grid tests; a snip's line three puts the element before the place; an image with no work reads "No work set"; long names end in an ellipsis; the list view has no caption.

### Headings and captions in two voices (D-085)
- Changed: `Card.tsx` (line one Outfit 13 px; lines two and three Inter 12 px gray, no caps), `Grid.tsx` (`CAPTION_H` 58 → 56), `BrowseScreen.tsx` (facet headings Outfit 13 px caps ink; values 13 px `ink-2`, ink when picked), `edit/shared.tsx` (editor section headings), `viewer/InfoView.tsx` (section headings; small labels 12 px gray, no caps), `EditPanel.tsx` (`Fact` labels).
- Styling only; no test asserts these classes, but run BrowseScreen, EditPanel and Viewer tests.
- To check: a picked facet value is ink and medium, an excluded one red and struck; facet headings don't wrap in the 248 px sidebar (long names like "Architects and artists"); dark mode headings read as ink; the caption's three lines fit 56 px with no clipping of descenders.

### The details panel opens on the work (D-086)
- Changed: `viewer/InfoView.tsx` (no title; `WorkPart` headed by the kind with Location / Opened / role rows; `SnipLine` under the name; `SnipActions` under the Snips list; File at the foot), `lib/works.ts` (`yearLabel`), `edit/WorkSection.tsx` (section headed by the kind for one work), `strings.ts` (`info.location`, `opened`, `made`, `year`).
- Tests touched but not run: `src/lib/names.test.tsx` now expects no heading with the image name in the reading view (the dialog carries it).
- Likely to fail if they assert the old view: any test looking for the "Snip" heading, "Building / 1996", or a heading named "Work" in the viewer or editor (Viewer, EditPanel, Annotator tests).
- To check: a work with a year range; two architects under one "Architect" row; a sculpture reads "Made" and "Artist"; an image with no work and a snip in focus; an untagged snip; File sits at the bottom with a short panel and scrolls with a long one; the pencil never covers a file row.

### Space Mono and Plus Jakarta Sans, no capitals (D-087)
- Changed: `main.tsx` and `package.json` (font packages), `styles/tokens.css` and `styles/app.css` (faces, 2xs 11 px, `caps` utilities removed), 44 component files (the `caps`, `caps-wide`, `uppercase` classes removed by a script; display headings `font-bold`), `ui/button.tsx` (variant `caps` → `plain`), `BrowseScreen.tsx` (sidebar top padding), `strings.ts` ("Not ingressed"), `Annotator.tsx` (`data-box-label`).
- Tests touched but not run: `Annotator.test.tsx` counts `[data-box-label]` instead of `span.caps`.
- Likely to fail: any test that reads "No work set" (now "Not ingressed"); the bundle smoke test if it names the old font files.
- To check: every screen for text that now wraps or is cut (Plus Jakarta Sans sets wider than Inter, Space Mono much wider than Outfit): the top bar at narrow widths, the index menu columns, dialog titles, Settings, Insights chart labels; the wordmark; dark mode.

### A work's images joined in one block (D-088)
- Changed: `crates/archilog-store/src/search.rs` (ORDER BY for Group: Work uses `max/min(s) OVER (PARTITION BY grp)`), `lib/layout.ts` (`computeJoined`, `outline`), `grid/Grid.tsx` (block outlines, per-row caption band), `grid/Card.tsx` (`captionWidth`, `captionMark`), `BrowseScreen.tsx` (`joined`), `state/ui.ts` (default group `building`), `mocks/engine.ts` (work groups).
- Tests added but not run: `layout.test.ts` "joins a group's items in one outlined block".
- Likely to fail: Rust search tests that expect Group: Work in alphabetical order with no-work images last; UI tests that assume the library's default order or that every card has its own caption (BrowseScreen, EditPanel, names, Viewer tests that open "the first card").
- To check in the real app: the library loads (the window function runs in the bundled SQLite); a work with one image; a work that wraps across rows; 100k images (the sort has a window pass now); selection ring against the outline; marquee selection; arrow keys; captions off; dark mode.

### A whole photo can be a snip (D-089)
- Changed: `lib/snips.ts` (new: `WHOLE_RECT`, `isWhole`, `wholeSnip`), `viewer/InfoPanel.tsx` (the button, the list note), `viewer/InfoView.tsx` (the snip line for a whole-photo snip, the list note), `viewer/Viewer.tsx` and `annotate/Annotator.tsx` (no box for it), `strings.ts`.
- No tests written for it. Worth adding: `isWhole` on edge rects; the button creates one region and hides once it exists.
- To check in the real app: the backend accepts the rect 0, 0, 1, 1 (the preview's mock does); the snip's crop and thumbnail are the whole photo; a search for its tag shows it once, as a snip; export and copy give the whole photo; the annotator's snip count and Tab order skip it; deleting it from the editor.

### Polish pass over the whole UI (D-090)
- Changed: `styles/app.css` (`--chart-1`), `styles/tokens.css` (display tracking), `strings.ts` (56 trailing periods removed, search placeholder), `SettingsScreen.tsx` (secondary buttons, arrows), `icons.tsx` (`IconArrow`), `drag.tsx`, `RulesScreen.tsx`, `CollectionsScreen.tsx`, `entities.tsx`, `TagManagerScreen.tsx` (arrows), `BrowseScreen.tsx` (facet rows), `JobsPanel.tsx`, and `font-semibold` → `font-medium` in 15 files.
- Tests touched but not run: `AddDialog.test.tsx` and `SettingsScreen.test.tsx` expect the messages without a final period.
- Likely to fail: other tests that quote a hint or toast with its period, or find the search field by its old placeholder ("Search or filter, e.g. …"); `UpdateButton.test.tsx` quotes a two-sentence message, which kept its periods.
- To check: Insights in dark mode (bars are `ink-2`); the move up and down buttons in a collection and in the tag manager; the drag hint's arrow.

