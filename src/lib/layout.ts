// Grid layout from aspect ratios alone (they come from the database), so there is no layout
// shift when images load. Pure functions; unit-tested.
import type { GridView } from "@/state/ui";

export type LayoutItem = { index: number; x: number; y: number; w: number; h: number };
export type LayoutRow =
  | { kind: "header"; top: number; height: number; label: string; count: number }
  | { kind: "items"; top: number; height: number; items: LayoutItem[] };

export type Layout = { rows: LayoutRow[]; height: number; width: number };

export type LayoutInput = {
  aspects: ArrayLike<number>;
  groups: { label: string; start: number; count: number }[];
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

export function computeLayout(input: LayoutInput): Layout {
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
