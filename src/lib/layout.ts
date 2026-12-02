// Grid layout from aspect ratios alone (they come from the database), so there is no layout
// shift when images load. Pure functions; unit-tested.
import type { GridView } from "@/state/ui";

/** An item's place: `x` across the layout, `y` down from the top of its row. */
export type LayoutItem = { index: number; x: number; y: number; w: number; h: number };
/** A cover: one tile that stands for a whole group, drawn from the group's first item. */
export type LayoutCover = { group: number; index: number; count: number; x: number; w: number };
/**
 * A row of the layout. `key` names the row for as long as it means the same thing, so a row
 * that only moves (a tray opened above it) is the same row to whatever animates it.
 */
export type LayoutRow =
  | { kind: "header"; key: string; top: number; height: number; label: string; count: number }
  | { kind: "items"; key: string; top: number; height: number; items: LayoutItem[]; /** In the open tray: which of its rows this is. */ tray?: number }
  | { kind: "covers"; key: string; top: number; height: number; covers: LayoutCover[]; imageHeight: number };

/**
 * The open tray: a box that wraps the open group's images under its row of covers. `x` and `w`
 * are the box; `pointer` is where its arrow points up at the cover it opened from.
 */
export type LayoutTray = { key: string; /** The key of the row of covers it hangs under. */ row: string; group: number; y: number; h: number; x: number; w: number; pointer: number; cover: { x: number; w: number } };

export type Layout = {
  rows: LayoutRow[];
  height: number;
  width: number;
  /** Present when one group is open under its cover. */
  tray?: LayoutTray;
};

export type LayoutInput = {
  aspects: ArrayLike<number>;
  groups: { label: string; start: number; count: number }[];
  /** Draw each group as one cover (see `computeCovers`) instead of under a header. */
  covers?: boolean;
  /** With covers: the group that is open in a tray under its row, or -1. */
  open?: number;
  /** With covers: keep a caption under each item of the tray (a snip says what it marks). */
  trayCaptions?: boolean;
  width: number;
  view: GridView;
  /** Justified: target row height. Uniform: tile size. */
  size: number;
  /** Space between items in a row. */
  gap: number;
  /** Space between rows (defaults to `gap`). */
  rowGap?: number;
  captionHeight: number;
  headerHeight: number;
  listRowHeight: number;
};

function ranges(n: number, groups: LayoutInput["groups"]): { label: string | null; start: number; count: number }[] {
  if (!groups.length) return [{ label: null, start: 0, count: n }];
  return groups.map((g) => ({ label: g.label, start: g.start, count: g.count }));
}

/** Between two covers, and between two rows of covers. */
const COVER_GAP = 16;
const COVER_ROW_GAP = 28;
/** The tray: the padding around its images, the space between its rows, and the space under it. */
export const TRAY_PAD = 12;
/** The height of the arrow over the tray's box; it is twice as wide. */
export const TRAY_ARROW = 18;
/** The box is never narrower than this: its arrow with a rounded corner on each side. */
const TRAY_MIN = 2 * (TRAY_ARROW + 22);
const TRAY_ROW_GAP = 8;
const TRAY_AFTER = 28;
/** How far the tray rises into the space under its row of covers, so the arrow nearly meets them. */
const TRAY_LIFT = 16;

/** Images i0..i1 in justified rows `width` wide: each row filled, the last kept at the target height. */
function justify(aspects: ArrayLike<number>, i0: number, i1: number, width: number, target: number, gap: number): { items: LayoutItem[]; h: number }[] {
  const out: { items: LayoutItem[]; h: number }[] = [];
  let i = i0;
  while (i < i1) {
    let sum = 0;
    let j = i;
    while (j < i1) {
      sum += clampAspect(aspects[j] ?? 1);
      j++;
      if (sum * target + gap * (j - i - 1) >= width) break;
    }
    const count = j - i;
    const full = sum * target + gap * (count - 1) >= width;
    const h = full ? (width - gap * (count - 1)) / sum : target;
    const items: LayoutItem[] = [];
    let x = 0;
    for (let k = i; k < j; k++) {
      const w = clampAspect(aspects[k] ?? 1) * h;
      items.push({ index: k, x, y: 0, w, h });
      x += w + gap;
    }
    if (full && items.length) {
      const last = items[items.length - 1]!;
      last.w = Math.max(1, width - last.x);
    }
    out.push({ items, h });
    i = j;
  }
  return out;
}

/**
 * Groups as covers: a grid with one tile for each group (its first image, its name, how many
 * images). One group at a time can be open: its images are laid out in justified rows in a tray
 * directly under its row of covers, and the rows after it move down to make room.
 *
 * The tray's box wraps its images. Rows that fill the width make it the full width. A single short
 * row makes it only as wide as that row. It then starts at the left if from there it reaches its
 * cover (its arrow must stand on it); if not, it sits under the cover: its right edge on the
 * cover's, or centred when it is narrower than the cover. So a cover at the far right has its few
 * images tight under it, at the right.
 */
function computeCovers(input: LayoutInput): Layout {
  const { groups, captionHeight: cap } = input;
  const W = Math.max(1, input.width);
  const target = Math.max(120, input.size);
  const cols = Math.max(1, Math.floor((W + COVER_GAP) / (target + COVER_GAP)));
  const w = (W - COVER_GAP * (cols - 1)) / cols;
  const imageHeight = Math.round(w * 0.75);
  const coverH = imageHeight + cap;
  const open = input.open !== undefined && input.open >= 0 && input.open < groups.length ? input.open : -1;
  const rows: LayoutRow[] = [];
  let tray: LayoutTray | undefined;
  let y = 0;
  for (let r = 0; r * cols < groups.length; r++) {
    const covers: LayoutCover[] = [];
    for (let c = 0; c < cols && r * cols + c < groups.length; c++) {
      const g = groups[r * cols + c]!;
      covers.push({ group: r * cols + c, index: g.start, count: g.count, x: c * (w + COVER_GAP), w });
    }
    rows.push({ kind: "covers", key: `c${r}`, top: y, height: coverH + COVER_ROW_GAP, covers, imageHeight });
    y += coverH + COVER_ROW_GAP;
    if (open < r * cols || open >= (r + 1) * cols) continue;
    const g = groups[open]!;
    const cover = covers[open - r * cols]!;
    const top = y - TRAY_LIFT;
    const lines = justify(input.aspects, g.start, g.start + g.count, W - 2 * TRAY_PAD, Math.max(40, input.size), input.gap);
    const short = lines.length === 1 ? lines[0]!.items.at(-1) : undefined;
    const bw = short ? Math.min(W, Math.max(short.x + short.w + 2 * TRAY_PAD, TRAY_MIN)) : W;
    const pointer = cover.x + cover.w / 2;
    const reaches = pointer + TRAY_MIN / 2 <= bw;
    const bx = reaches ? 0 : Math.min(W - bw, Math.max(0, bw < cover.w ? pointer - bw / 2 : cover.x + cover.w - bw));
    const itemCap = input.trayCaptions ? cap : 0;
    let ty = top + TRAY_ARROW + TRAY_PAD;
    lines.forEach((line, k) => {
      for (const it of line.items) it.x += bx + TRAY_PAD;
      rows.push({ kind: "items", key: `t${open}-${k}`, top: ty, height: line.h + itemCap + TRAY_ROW_GAP, items: line.items, tray: k });
      ty += line.h + itemCap + TRAY_ROW_GAP;
    });
    ty += TRAY_PAD - TRAY_ROW_GAP;
    tray = { key: `tray${r}`, row: `c${r}`, group: open, y: top, h: ty - top, x: bx, w: bw, pointer, cover: { x: cover.x, w: cover.w } };
    y = ty + TRAY_AFTER;
  }
  // Rows tile the page exactly, so the list that draws only the rows on screen can find them.
  rows.forEach((row, i) => (row.height = (rows[i + 1]?.top ?? y) - row.top));
  return { rows, height: y, width: W, tray };
}

export function computeLayout(input: LayoutInput): Layout {
  if (input.covers && input.groups.length > 0 && input.view !== "list") return computeCovers(input);
  const { aspects, width, view, gap, captionHeight, headerHeight } = input;
  const rowGap = input.rowGap ?? gap;
  const W = Math.max(1, width);
  const rows: LayoutRow[] = [];
  let y = 0;
  for (const g of ranges(aspects.length, input.groups)) {
    if (g.label !== null) {
      rows.push({ kind: "header", key: `g${g.start}`, top: y, height: headerHeight, label: g.label, count: g.count });
      y += headerHeight;
    }
    const end = g.start + g.count;
    if (view === "list") {
      for (let i = g.start; i < end; i++) {
        rows.push({ kind: "items", key: `i${i}`, top: y, height: input.listRowHeight, items: [{ index: i, x: 0, y: 0, w: W, h: input.listRowHeight }] });
        y += input.listRowHeight;
      }
      continue;
    }
    if (view === "uniform") {
      const size = Math.max(40, input.size);
      const cols = Math.max(1, Math.floor((W + gap) / (size + gap)));
      const tile = (W - gap * (cols - 1)) / cols;
      for (let i = g.start; i < end; i += cols) {
        const items: LayoutItem[] = [];
        for (let c = 0; c < cols && i + c < end; c++) items.push({ index: i + c, x: c * (tile + gap), y: 0, w: tile, h: tile });
        const h = tile + captionHeight;
        rows.push({ kind: "items", key: `i${i}`, top: y, height: h + rowGap, items });
        y += h + rowGap;
      }
      continue;
    }
    for (const line of justify(aspects, g.start, end, W, Math.max(40, input.size), gap)) {
      rows.push({ kind: "items", key: `i${line.items[0]!.index}`, top: y, height: line.h + captionHeight + rowGap, items: line.items });
      y += line.h + captionHeight + rowGap;
    }
  }
  return { rows, height: y, width: W };
}

/** Very wide or tall images don't take over the grid. */
export function clampAspect(a: number): number {
  return Math.min(4, Math.max(0.25, Number.isFinite(a) && a > 0 ? a : 1));
}

type Pos = { row: number; x: number; y: number; w: number; h: number };
const posCache = new WeakMap<Layout, Map<number, Pos>>();

/** Row index and item position of every item, for keyboard navigation. Computed once per layout. */
export function positions(layout: Layout): Map<number, Pos> {
  const hit = posCache.get(layout);
  if (hit) return hit;
  const out = new Map<number, Pos>();
  layout.rows.forEach((r, row) => {
    if (r.kind !== "items") return;
    for (const it of r.items) out.set(it.index, { row, x: it.x, y: r.top + it.y, w: it.w, h: it.h });
  });
  posCache.set(layout, out);
  return out;
}

/** The item to move focus to with an arrow key. */
export function neighbor(layout: Layout, from: number, dir: "left" | "right" | "up" | "down", total: number): number {
  if (total === 0) return -1;
  if (from < 0) return 0;
  if (dir === "left") return Math.max(0, from - 1);
  if (dir === "right") return Math.min(total - 1, from + 1);
  const pos = positions(layout);
  const here = pos.get(from);
  if (!here) return from;
  // The nearest item clear of this one above or below, preferring one that stands over or under it.
  const down = dir === "down";
  const cx = here.x + here.w / 2;
  let best = from;
  let bestScore = Infinity;
  let looked = 0;
  for (let r = here.row; r >= 0 && r < layout.rows.length && looked < 6; r += down ? 1 : -1) {
    const row = layout.rows[r];
    if (!row || row.kind !== "items") continue;
    looked++;
    for (const it of row.items) {
      const top = row.top + it.y;
      const gap = down ? top - (here.y + here.h) : here.y - (top + it.h);
      if (gap < -1) continue;
      const aside = cx < it.x ? it.x - cx : cx > it.x + it.w ? cx - (it.x + it.w) : 0;
      const score = gap + aside * 2;
      if (score < bestScore) {
        bestScore = score;
        best = it.index;
      }
    }
    if (best !== from && r !== here.row) break;
  }
  return best;
}

/** Items intersecting a rectangle in layout coordinates. */
export function hitTest(layout: Layout, rect: { x: number; y: number; w: number; h: number }): number[] {
  const out: number[] = [];
  for (const r of layout.rows) {
    if (r.kind !== "items" || r.top > rect.y + rect.h || r.top + r.height < rect.y) continue;
    for (const it of r.items) {
      const top = r.top + it.y;
      if (it.x < rect.x + rect.w && it.x + it.w > rect.x && top < rect.y + rect.h && top + it.h > rect.y) out.push(it.index);
    }
  }
  return out;
}
