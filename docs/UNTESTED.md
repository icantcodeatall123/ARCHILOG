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
