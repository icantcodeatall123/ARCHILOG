# Untested changes

Changes are committed and installed right after each edit without a test run (D-084). This file lists everything that has gone in since the last `pnpm check` that passed, so that when the suite does run, it is clear what each failure belongs to and what to check by hand.

- **Last full pass:** `4ddba75` One box per work, packed like interlocking pieces (2026-12-02). It covered D-092.
- **When to ask for a run:** after about five entries here, or straight away for a change to data safety (roots, `read_only.rs`), the database schema or migrations, the scan, or the updater.
- **After a passing run:** empty the list below and update the last full pass.

## Since the last full pass

### More room between photos; firmer boxes (D-093)
- Changed: `lib/layout.ts` (`BLOCK_PAD` 6 → 10, `BLOCK_GAP` 8 → 12, radius 12), `grid/Grid.tsx` (box fill and stroke), `grid/Card.tsx` (caption line colors in a box).
- Tests touched but not run: `layout.test.ts` now expects photos at least 10 px apart.
- To check: two selected neighbours in a box (rings 2 px apart), a selected photo at a box's edge, dark mode boxes.

## Still to check by hand in the installed app

The suite passed, but these were only seen in the browser preview, which runs on sample data:

- The library loads grouped by work (the new sort runs a window function in the bundled SQLite).
- The packed boxes on a real library: a work with thousands of photos, many works of one photo, scrolling speed, arrow keys across boxes of different heights, the marquee, captions off, dark mode, the uniform grid view.
- "Make the whole photo a snip": the backend accepts the full-photo rect, and the snip's thumbnail, copy and export are the whole photo.
- Look up (D-082) against live Wikidata.
- The works gallery on a real library: covers, counts, and a kind typed by hand (not one of the listed kinds).
