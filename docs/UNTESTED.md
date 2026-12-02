# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** `a574e93` Works are reached through a gallery (2026-12-02). It covered D-083 to D-091.
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

### One box per work, packed (D-092)
- Changed: `lib/layout.ts` (`computeJoined` rewritten as a packer; `neighbor`, `positions` and `hitTest` read each item's own place), `grid/Grid.tsx` (items placed by x and y, captions per box, the span of visible items), `grid/Card.tsx` (`Caption` exported, title 15 px), `BrowseScreen.tsx` (sidebar width, padding, heading size), `viewer/InfoView.tsx`, `edit/shared.tsx`, `WorksScreen.tsx` (heading size).
- Tests rewritten but not run: `layout.test.ts` "draws every group as one block with one caption, however it has to be packed". The same checks were run by hand in a script (every image once, one box and one caption per work, no two photos closer than 6 px) at 640, 1000 and 1480 px.
- Likely to fail: `layout.test.ts` "moves up and down by column" if the new `neighbor` picks differently; tests that expect a caption under each card with Group: Work on.
- To check in the real app: a large library (thousands of photos in one work, and many works of one photo); scrolling speed; arrow keys across boxes of different heights; the marquee; captions off; dark mode; the uniform grid view.

## Still to check by hand in the installed app

The suite passed, but these were only seen in the browser preview, which runs on sample data:

- The library loads grouped by work (the new sort runs a window function in the bundled SQLite).
- "Make the whole photo a snip": the backend accepts the full-photo rect, and the snip's thumbnail, copy and export are the whole photo.
- Look up (D-082) against live Wikidata.
- The works gallery on a real library: covers, counts, and a kind typed by hand (not one of the listed kinds).
