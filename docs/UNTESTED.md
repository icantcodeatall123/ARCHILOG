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
