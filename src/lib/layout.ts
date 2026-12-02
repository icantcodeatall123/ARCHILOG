// Grid layout from aspect ratios alone (they come from the database), so there is no layout
// shift when images load. Pure functions; unit-tested.
import type { GridView } from "@/state/ui";

export type LayoutItem = {
  index: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Joined blocks: set on the item that carries its block's caption; how wide the caption may be. */
  caption?: number;
};
export type LayoutRow =
  | { kind: "header"; top: number; height: number; label: string; count: number }
  | {
      kind: "items";
      top: number;
      height: number;
      items: LayoutItem[];
      /** Joined blocks: the height kept for captions under this row (0 when no block starts in it). */
      band?: number;
    };

/** The outline around a run of items that belong together: where it sits, and its path inside that box. */
export type LayoutBlock = { x: number; y: number; w: number; h: number; d: string };

export type Layout = {
  rows: LayoutRow[];
  height: number;
  width: number;
  /** Present when groups are drawn as joined blocks. */
  blocks?: LayoutBlock[];
};

export type LayoutInput = {
  aspects: ArrayLike<number>;
  groups: { label: string; start: number; count: number }[];
  /** Draw the groups as joined blocks in one continuous flow (see `computeJoined`) instead of under headers. */
  joined?: boolean;
  /** "a" or "r" for each item. A snip keeps a line of its own under it in a joined block. */
  kinds?: string;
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

/** Space between a block's outline and its images, between two outlines, and the outline's corner. */
const BLOCK_PAD = 5;
const BLOCK_GAP = 5;
const BLOCK_RADIUS = 9;
/** Two rows of one block are one shape only if they share at least this much width. */
const BLOCK_JOIN = 2 * BLOCK_RADIUS + 12;

type Rect = { x0: number; x1: number; top: number; bottom: number };

/** The outline of rectangles stacked top to bottom, each touching the next: one path with rounded corners. */
function outline(rects: Rect[]): LayoutBlock {
  // Down the right side, back up the left.
  const raw: [number, number][] = [];
  for (const r of rects) raw.push([r.x1, r.top], [r.x1, r.bottom]);
  for (let k = rects.length - 1; k >= 0; k--) {
    const r = rects[k]!;
    raw.push([r.x0, r.bottom], [r.x0, r.top]);
  }
  // Drop repeated points, then points in the middle of a straight run.
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  const distinct = raw.filter((p, i) => {
    const q = raw[(i + raw.length - 1) % raw.length]!;
    return !(near(p[0], q[0]) && near(p[1], q[1]));
  });
  const pts = distinct.filter((p, i) => {
    const a = distinct[(i + distinct.length - 1) % distinct.length]!;
    const b = distinct[(i + 1) % distinct.length]!;
    return !((near(a[0], p[0]) && near(p[0], b[0])) || (near(a[1], p[1]) && near(p[1], b[1])));
  });
  const minX = Math.min(...rects.map((r) => r.x0)) - 1;
  const minY = rects[0]!.top - 1;
  const maxX = Math.max(...rects.map((r) => r.x1)) + 1;
  const maxY = rects[rects.length - 1]!.bottom + 1;
  const f = (v: number) => Math.round(v * 10) / 10;
  let d = "";
  pts.forEach((p, i) => {
    const a = pts[(i + pts.length - 1) % pts.length]!;
    const b = pts[(i + 1) % pts.length]!;
    const la = Math.hypot(a[0] - p[0], a[1] - p[1]);
    const lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
    const r = Math.min(BLOCK_RADIUS, la / 2, lb / 2);
    const fromX = p[0] + ((a[0] - p[0]) / la) * r;
    const fromY = p[1] + ((a[1] - p[1]) / la) * r;
    const toX = p[0] + ((b[0] - p[0]) / lb) * r;
    const toY = p[1] + ((b[1] - p[1]) / lb) * r;
    d += `${i === 0 ? "M" : "L"}${f(fromX - minX)} ${f(fromY - minY)}Q${f(p[0] - minX)} ${f(p[1] - minY)} ${f(toX - minX)} ${f(toY - minY)}`;
  });
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY, d: `${d}Z` };
}

/**
 * Groups as joined blocks: every item flows in one run of rows, a group's items stay next to each
 * other, and each group gets one outline around all of its items, so a page reads as a board of
 * interlocking blocks. A block that wraps from the end of one row to the start of the next without
 * enough shared width is drawn as two pieces. Each piece is captioned once, under its first item,
 * and only the rows where a piece starts (or that hold a snip) keep room for captions.
 */
function computeJoined(input: LayoutInput): Layout {
  const { aspects, view, captionHeight } = input;
  const n = aspects.length;
  const W = Math.max(1, input.width);
  const P = BLOCK_PAD;
  // Between the images of two blocks: both paddings and the space between the outlines.
  const between = 2 * P + BLOCK_GAP;
  const runOf = new Int32Array(n).fill(-1);
  input.groups.forEach((g, gi) => runOf.fill(gi, g.start, Math.min(n, g.start + g.count)));

  // 1. Which items share a row, and where they sit across it.
  const drafts: { items: LayoutItem[]; h: number }[] = [];
  if (view === "uniform") {
    const size = Math.max(40, input.size);
    const cols = Math.max(1, Math.floor((W + between) / (size + between)));
    const tile = (W - between * (cols - 1)) / cols;
    for (let i = 0; i < n; i += cols) {
      const items: LayoutItem[] = [];
      for (let c = 0; c < cols && i + c < n; c++) items.push({ index: i + c, x: c * (tile + between), y: 0, w: tile, h: tile });
      drafts.push({ items, h: tile });
    }
  } else {
    const target = Math.max(40, input.size);
    const gapAt = (k: number, first: number) => (k === first ? 0 : runOf[k] === runOf[k - 1] ? input.gap : between);
    let i = 0;
    while (i < n) {
      let sum = 0;
      let gaps = 0;
      let j = i;
      while (j < n) {
        sum += clampAspect(aspects[j] ?? 1);
        gaps += gapAt(j, i);
        j++;
        if (sum * target + gaps >= W) break;
      }
      const full = sum * target + gaps >= W;
      const h = full ? Math.max(1, (W - gaps) / sum) : target;
      const items: LayoutItem[] = [];
      let x = 0;
      for (let k = i; k < j; k++) {
        x += gapAt(k, i);
        const w = clampAspect(aspects[k] ?? 1) * h;
        items.push({ index: k, x, y: 0, w, h });
        x += w;
      }
      if (full && items.length) {
        const last = items[items.length - 1]!;
        last.w = Math.max(1, W - last.x);
      }
      drafts.push({ items, h });
      i = j;
    }
  }

  // 2. The stretch of each row that one group covers, in reading order.
  type Seg = { run: number; row: number; x0: number; x1: number; first: LayoutItem };
  const segs: Seg[] = [];
  drafts.forEach((d, row) => {
    for (const it of d.items) {
      const run = runOf[it.index]!;
      const seg = segs[segs.length - 1];
      if (seg && seg.run === run && seg.row === row) seg.x1 = it.x + it.w;
      else segs.push({ run, row, x0: it.x, x1: it.x + it.w, first: it });
    }
  });
  // The pieces those stretches join into: the next row down continues a piece if it shares enough width.
  const pieces: Seg[][] = [];
  for (const s of segs) {
    const piece = pieces[pieces.length - 1];
    const prev = piece?.[piece.length - 1];
    if (piece && prev && prev.run === s.run && prev.row + 1 === s.row && Math.min(prev.x1, s.x1) - Math.max(prev.x0, s.x0) >= BLOCK_JOIN) piece.push(s);
    else pieces.push([s]);
  }

  // 3. Rows that need room for captions, and every row's place down the page.
  const band = drafts.map((d) => captionHeight > 0 && d.items.some((it) => input.kinds?.[it.index] === "r"));
  if (captionHeight > 0) {
    for (const piece of pieces) {
      const s = piece[0]!;
      band[s.row] = true;
      s.first.caption = s.x1 - s.x0;
    }
  }
  const rowGap = Math.max(input.rowGap ?? input.gap, between);
  const rows: LayoutRow[] = [];
  const tops: number[] = [];
  let y = 0;
  drafts.forEach((d, r) => {
    const b = band[r] ? captionHeight : 0;
    tops.push(y);
    rows.push({ kind: "items", top: y, height: d.h + b + rowGap, items: d.items, band: b });
    y += d.h + b + rowGap;
  });

  // 4. One outline for each piece.
  const blocks = pieces.map((piece) =>
    outline(
      piece.map((s, k) => {
        const next = piece[k + 1];
        const top = tops[s.row]! - P;
        const bottom = next ? tops[next.row]! - P : tops[s.row]! + drafts[s.row]!.h + (band[s.row] ? captionHeight : 0) + P;
        return { x0: s.x0 - P, x1: s.x1 + P, top, bottom };
      }),
    ),
  );
  return { rows, height: y, width: W, blocks };
}

export function computeLayout(input: LayoutInput): Layout {
  if (input.joined && input.groups.length > 0 && input.view !== "list") return computeJoined(input);
  const { aspects, width, view, gap, captionHeight, headerHeight } = input;
  const rowGap = input.rowGap ?? gap;
  const W = Math.max(1, width);
  const rows: LayoutRow[] = [];
  let y = 0;
  for (const g of ranges(aspects.length, input.groups)) {
    if (g.label !== null) {
      rows.push({ kind: "header", top: y, height: headerHeight, label: g.label, count: g.count });
      y += headerHeight;
    }
    const end = g.start + g.count;
    if (view === "list") {
      for (let i = g.start; i < end; i++) {
        rows.push({ kind: "items", top: y, height: input.listRowHeight, items: [{ index: i, x: 0, y: 0, w: W, h: input.listRowHeight }] });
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
        rows.push({ kind: "items", top: y, height: h + rowGap, items });
        y += h + rowGap;
      }
      continue;
    }
    // Justified rows: fill to the width at the target height, then scale the row to fit.
    const target = Math.max(40, input.size);
    let i = g.start;
    while (i < end) {
      let sum = 0;
      let j = i;
      while (j < end) {
        const a = clampAspect(aspects[j] ?? 1);
        sum += a;
        j++;
        if (sum * target + gap * (j - i - 1) >= W) break;
      }
      const count = j - i;
      const full = sum * target + gap * (count - 1) >= W;
      // Last, partial row keeps the target height (never stretched).
      const h = full ? (W - gap * (count - 1)) / sum : target;
      const items: LayoutItem[] = [];
      let x = 0;
      for (let k = i; k < j; k++) {
        const w = clampAspect(aspects[k] ?? 1) * h;
        items.push({ index: k, x, y: 0, w, h });
        x += w + gap;
      }
      // Fix rounding so the last item ends exactly at the edge.
      if (full && items.length) {
        const last = items[items.length - 1]!;
        last.w = Math.max(1, W - last.x);
      }
      rows.push({ kind: "items", top: y, height: h + captionHeight + rowGap, items });
      y += h + captionHeight + rowGap;
      i = j;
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
    for (const it of r.items) out.set(it.index, { row, x: it.x, y: r.top, w: it.w, h: it.h });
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
  const step = dir === "down" ? 1 : -1;
  for (let r = here.row + step; r >= 0 && r < layout.rows.length; r += step) {
    const row = layout.rows[r];
    if (!row || row.kind !== "items") continue;
    const cx = here.x + here.w / 2;
    let best = row.items[0]!;
    for (const it of row.items) if (Math.abs(it.x + it.w / 2 - cx) < Math.abs(best.x + best.w / 2 - cx)) best = it;
    return best.index;
  }
  return from;
}

/** Items intersecting a rectangle in layout coordinates. */
export function hitTest(layout: Layout, rect: { x: number; y: number; w: number; h: number }): number[] {
  const out: number[] = [];
  for (const r of layout.rows) {
    if (r.kind !== "items" || r.top > rect.y + rect.h || r.top + r.height < rect.y) continue;
    for (const it of r.items) {
      if (it.x < rect.x + rect.w && it.x + it.w > rect.x && r.top < rect.y + rect.h && r.top + it.h > rect.y) out.push(it.index);
    }
  }
  return out;
}
