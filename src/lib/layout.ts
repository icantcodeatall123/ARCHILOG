// Grid layout from aspect ratios alone (they come from the database), so there is no layout
// shift when images load. Pure functions; unit-tested.
import type { GridView } from "@/state/ui";

/** An item's place: `x` across the layout, `y` down from the top of its row. */
export type LayoutItem = { index: number; x: number; y: number; w: number; h: number };
/** Joined blocks: where a block's caption goes (as an item is placed), and the item whose card it is read from. */
export type LayoutLabel = { index: number; x: number; y: number; w: number };
export type LayoutRow =
  | { kind: "header"; top: number; height: number; label: string; count: number }
  | { kind: "items"; top: number; height: number; items: LayoutItem[]; labels?: LayoutLabel[] };

/** The outline around the items that belong together: where it sits, and its path inside that box. */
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
  /** Draw each group as one joined block (see `computeJoined`) instead of under a header. */
  joined?: boolean;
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

/**
 * Between a block's edge and its photos, and between two photos in a block. Wide enough that the
 * selection rings of two photos side by side (4 px out from each) do not touch.
 */
const BLOCK_PAD = 10;
/** Between two blocks, on every side. */
const BLOCK_GAP = 12;
/** The box's corner: a photo's corner (8 px) plus the padding, so the two curves stay parallel. */
const BLOCK_RADIUS = BLOCK_PAD + 8;
/** How many units tall a block may stack at the end of a row, beside the blocks before it. */
const TOWER_MAX = 3;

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
 * Groups as joined blocks, packed like a board of interlocking pieces. Every group is ONE connected
 * block with one outline and one caption at its head (over its first photos), however many rows it takes.
 *
 * The page is a grid of unit rows, each a photo row and a caption tall. A block is one or more units
 * tall and any width, so tops and bottoms always meet on the grid: the space between two blocks is
 * the same on every side (BLOCK_GAP), and so is the space around the photos in a block (BLOCK_PAD).
 * Photos are cropped a little (the card covers its tile) so that every row inside a block ends
 * flush; the crop is what is being kept small when a shape is chosen.
 *
 * Rows are filled from the top. In each free stretch of a row, groups go side by side, one unit
 * tall, while they fit. The first group that doesn't fit takes the shape that crops least:
 *  - squeezed in beside the others;
 *  - a tower: stacked two or three units tall at the end of the row, the rows below flowing past it;
 *  - an L: its first photos at the end of the row, the rest in full rows underneath;
 *  - a slab: the whole stretch to itself, as many units as it needs;
 *  - a step: down a narrow stretch beside a taller neighbour, then the full width under that neighbour;
 *  - or left for the next row, the groups before it widened to close the row.
 */
function computeJoined(input: LayoutInput): Layout {
  const { captionHeight: cap, view, groups } = input;
  const n = input.aspects.length;
  const W = Math.max(1, input.width);
  const t = Math.max(40, input.size);
  const P = BLOCK_PAD;
  const G = BLOCK_GAP;
  const g = BLOCK_PAD;
  /** One unit row: a row of photos, the caption under it, the block's padding, and the gap to the next block. */
  const R = t + cap + 2 * P + G;
  /** The height for photos in a part of a block `h` units tall; the part with the caption has that much less. */
  const inner = (h: number, capped = true) => h * R - G - 2 * P - (capped ? cap : 0);
  // Aspect sums, to price a run of images in constant time.
  const pre = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i]! + (view === "uniform" ? 1 : clampAspect(input.aspects[i] ?? 1));
  const sum = (i0: number, i1: number) => pre[i1]! - pre[i0]!;
  const minTower = 1.1 * t + 2 * P;
  const minRun = 0.6 * t + 2 * P;

  const tiles: { index: number; x: number; top: number; w: number; h: number }[] = [];
  const labels: { index: number; x: number; top: number; w: number }[] = [];
  const blocks: LayoutBlock[] = [];
  /** What is taken: a stretch across, from one unit row until another. */
  let taken: { x0: number; x1: number; from: number; until: number }[] = [];
  let bottom = 0;

  /** Images i0..i1 in one row `w` wide and `s` tall. */
  const rowOf = (i0: number, i1: number, x: number, top: number, w: number, s: number) => {
    const unit = (w - (i1 - i0 - 1) * g) / sum(i0, i1);
    let cx = x;
    for (let i = i0; i < i1; i++) {
      const tw = i === i1 - 1 ? x + w - cx : (pre[i + 1]! - pre[i]!) * unit;
      tiles.push({ index: i, x: cx, top, w: Math.max(1, tw), h: s });
      cx += tw + g;
    }
  };
  /** Where `k` rows of images i0..i1 break so that each row is about as full as the others. */
  const split = (i0: number, i1: number, k: number): number[] => {
    const at = [i0];
    let from = i0;
    for (let j = 1; j < k; j++) {
      const target = pre[i0]! + (sum(i0, i1) * j) / k;
      let to = from + 1;
      while (to < i1 - (k - j) && Math.abs(pre[to + 1]! - target) <= Math.abs(pre[to]! - target)) to++;
      at.push(to);
      from = to;
    }
    at.push(i1);
    return at;
  };
  /** Images i0..i1 in `k` rows of equal height filling a box. */
  const boxOf = (i0: number, i1: number, x: number, top: number, w: number, h: number, k: number) => {
    const s = (h - (k - 1) * g) / k;
    const at = split(i0, i1, k);
    for (let j = 0; j < k; j++) rowOf(at[j]!, at[j + 1]!, x, top + j * (s + g), w, s);
  };
  /** What that costs: the worst crop of any row, and how far the rows are from the size asked for. */
  const price = (i0: number, i1: number, w: number, h: number, k: number) => {
    const s = (h - (k - 1) * g) / k;
    if (s <= 0 || k > i1 - i0) return Infinity;
    const at = split(i0, i1, k);
    let worst = 0;
    for (let j = 0; j < k; j++) {
      const f = (w - (at[j + 1]! - at[j]! - 1) * g) / (s * sum(at[j]!, at[j + 1]!));
      if (f <= 0) return Infinity;
      worst = Math.max(worst, Math.abs(Math.log(f)));
    }
    return worst + 0.5 * Math.abs(Math.log(s / t));
  };
  /** The number of rows that sets images i0..i1 at the least cost in a box `w` wide and `h` high. */
  const rowsFor = (i0: number, i1: number, w: number, h: number) => {
    const m = i1 - i0;
    const near = Math.round((h + g) / (t + g));
    let best = { k: Math.max(1, Math.min(m, near)), cost: Infinity };
    for (let k = Math.max(1, Math.min(m, near - 1)); k <= Math.min(m, near + 1); k++) {
      const cost = price(i0, i1, w, h, k);
      if (cost < best.cost) best = { k, cost };
    }
    return best;
  };
  /** The units (`most` at most) and rows that set images i0..i1 at the least cost in a block `w` wide inside. */
  const fit = (i0: number, i1: number, w: number, most: number, capped = true) => {
    const rowsAtSize = Math.max(1, Math.round((sum(i0, i1) * t) / w));
    const units = Math.ceil((rowsAtSize * (t + g) - g + (capped ? cap : 0) + 2 * P + G) / R);
    let best = { h: Math.max(1, Math.min(most, units)), k: 1, cost: Infinity };
    for (let h = Math.max(1, Math.min(most, units - 1)); h <= Math.min(most, units + 1); h++) {
      const rows = rowsFor(i0, i1, w, inner(h, capped));
      if (rows.cost < best.cost) best = { h, k: rows.k, cost: rows.cost };
    }
    return best;
  };
  /** How many unit rows are free under row `r` (it included) across a stretch. */
  const clear = (x0: number, x1: number, r: number) => {
    let d = Infinity;
    for (const o of taken) if (o.until > r && o.x0 < x1 + G - 0.5 && o.x1 > x0 - G + 0.5) d = Math.min(d, Math.max(0, o.from - r));
    return d;
  };
  /** A block's outline, and its caption at the head of its first part, read from its first image. */
  const block = (rects: Rect[], first: number) => {
    blocks.push(outline(rects));
    const head = rects[0]!;
    if (cap > 0) labels.push({ index: first, x: head.x0 + P, top: head.top + P, w: head.x1 - head.x0 - 2 * P });
    bottom = Math.max(bottom, rects[rects.length - 1]!.bottom);
  };

  type Plan = {
    kind: "line" | "squeeze" | "tower" | "ell" | "slab" | "step";
    /** How much the side-by-side groups are widened or narrowed to close the row. */
    f: number;
    cost: number;
    /** Units and rows of the tall part (the tower, the slab, or what is under an L or a step). */
    h: number;
    k: number;
    /** Images in the first part of an L or a step. */
    lead: number;
    /** A step: the rows of its first part, the unit row where it widens, and how far across. */
    k1: number;
    widens: number;
    across: number;
  };
  const none = { f: 1, h: 1, k: 1, lead: 0, k1: 1, widens: 0, across: 0 };

  let gi = 0;
  /** Fill one free stretch of unit row `r`. False when the next group should wait for a wider stretch. */
  const fill = (run: { x0: number; x1: number }, r: number): boolean => {
    const Wr = run.x1 - run.x0;
    const top = r * R;
    const depth = clear(run.x0, run.x1, r);
    // The groups that fit side by side, one unit tall, at their own size.
    let m = 0;
    let flex = 0;
    let fixed = 0;
    while (gi + m < groups.length) {
      const q = groups[gi + m]!;
      const fx = (q.count - 1) * g + 2 * P + (m ? G : 0);
      const fl = sum(q.start, q.start + q.count) * t;
      if (flex + fl + fixed + fx > Wr) break;
      flex += fl;
      fixed += fx;
      m++;
    }
    const next = groups[gi + m];
    const plans: Plan[] = [];
    if (m > 0) {
      const f = (Wr - fixed) / flex;
      // The last groups of the page keep their size rather than stretch across the row.
      plans.push({ ...none, kind: "line", f: !next && f > 1.25 ? 1 : f, cost: next ? Math.log(f) : 0 });
    }
    if (next) {
      const i0 = next.start;
      const i1 = i0 + next.count;
      const a = sum(i0, i1);
      if (m === 0) {
        const slab = fit(i0, i1, Wr - 2 * P, depth);
        // A long group in a narrow stretch would be a thin column: it steps under its neighbour or waits.
        if (slab.h <= depth && !(slab.h > 8 && Wr < 0.6 * W)) plans.push({ ...none, kind: "slab", cost: slab.cost, h: slab.h, k: slab.k });
        const beside = taken.find((o) => o.from <= r && o.until > r && Math.abs(o.x0 - (run.x1 + G)) < 0.5);
        if (beside) {
          const widens = beside.until;
          let across = beside.x1;
          // Across any further neighbours that end on the same row.
          for (let more = true; more; ) {
            more = false;
            for (const o of taken) {
              if (o.from <= r && o.until === widens && Math.abs(o.x0 - (across + G)) < 0.5) {
                across = o.x1;
                more = true;
              }
            }
          }
          const H1 = (widens - r) * R - g - cap;
          const w1 = Wr - 2 * P;
          const k1 = Math.max(1, Math.round((H1 + g) / (t + g)));
          // As many images above as fill those rows at their own size, the rest below.
          const want = pre[i0]! + (k1 * w1) / ((H1 - (k1 - 1) * g) / k1);
          let lead = k1;
          while (lead < next.count - 1 && Math.abs(pre[i0 + lead + 1]! - want) <= Math.abs(pre[i0 + lead]! - want)) lead++;
          if (lead < next.count && widens - r <= depth) {
            const below = clear(run.x0, across, widens);
            const rest = fit(i0 + lead, i1, across - run.x0 - 2 * P, below, false);
            if (rest.h <= below) plans.push({ ...none, kind: "step", cost: Math.max(price(i0, i0 + lead, w1, H1, k1), rest.cost) + 0.1, h: rest.h, k: rest.k, lead, k1, widens, across });
          }
        }
      } else {
        const before = fixed + G;
        const squeeze = (Wr - before - (next.count - 1) * g - 2 * P) / (flex + a * t);
        if (squeeze > 0.5) plans.push({ ...none, kind: "squeeze", f: squeeze, cost: -Math.log(squeeze) + 0.02 });
        for (let h = 2; h <= Math.min(TOWER_MAX, depth); h++) {
          for (let k = 1; k <= Math.min(next.count, 2 * h + 1); k++) {
            const s = (inner(h) - (k - 1) * g) / k;
            if (s < 0.6 * t || s > 1.6 * t) continue;
            const fl = (s * a) / k;
            const fx = (Math.ceil(next.count / k) - 1) * g + 2 * P;
            const f = (Wr - before - fx) / (flex + fl);
            const wide = f * fl + fx;
            if (f < 0.7 || f > 1.5 || wide < minTower) continue;
            plans.push({ ...none, kind: "tower", f, cost: Math.max(Math.abs(Math.log(f)), price(i0, i1, wide - 2 * P, inner(h), k)) + 0.04 * (h - 1), h, k });
          }
        }
        // An L: the first photos beside the row's other blocks, under the caption; the rest below.
        for (let lead = 1; depth >= 2 && lead <= Math.min(next.count - 1, 8); lead++) {
          const fl = sum(i0, i0 + lead) * (R - g - cap);
          const fx = (lead - 1) * g + 2 * P;
          const f = (Wr - before - fx) / (flex + fl);
          if (f < 0.7) break;
          if (f > 1.5 || f * fl + fx < minRun) continue;
          const rest = fit(i0 + lead, i1, Wr - 2 * P, depth - 1, false);
          if (rest.h > depth - 1) continue;
          plans.push({ ...none, kind: "ell", f, cost: Math.max(Math.abs(Math.log(f)), rest.cost) + 0.08, h: rest.h, k: rest.k, lead });
        }
      }
    }
    const plan = plans.reduce<Plan | null>((best, p) => (!best || p.cost < best.cost ? p : best), null);
    if (!plan) return false;

    // The groups side by side. The last one ends flush with the stretch unless something follows it.
    const count = plan.kind === "squeeze" ? m + 1 : plan.kind === "slab" || plan.kind === "step" ? 0 : m;
    const closes = plan.kind === "squeeze" || (plan.kind === "line" && plan.f !== 1);
    let x = run.x0;
    for (let j = 0; j < count; j++) {
      const q = groups[gi + j]!;
      const i1 = q.start + q.count;
      const x1 = j === count - 1 && closes ? run.x1 : x + plan.f * sum(q.start, i1) * t + (q.count - 1) * g + 2 * P;
      rowOf(q.start, i1, x + P, top + P + cap, x1 - x - 2 * P, t);
      block([{ x0: x, x1, top, bottom: top + R - G }], q.start);
      taken.push({ x0: x, x1, from: r, until: r + 1 });
      x = x1 + G;
    }
    gi += count;
    if (!next || plan.kind === "line" || plan.kind === "squeeze") return true;
    const i0 = next.start;
    const i1 = i0 + next.count;
    if (plan.kind === "tower" || plan.kind === "slab") {
      boxOf(i0, i1, x + P, top + P + cap, run.x1 - x - 2 * P, inner(plan.h), plan.k);
      block([{ x0: x, x1: run.x1, top, bottom: top + plan.h * R - G }], i0);
      taken.push({ x0: x, x1: run.x1, from: r, until: r + plan.h });
    } else if (plan.kind === "ell") {
      const below = top + R;
      rowOf(i0, i0 + plan.lead, x + P, top + P + cap, run.x1 - x - 2 * P, R - g - cap);
      boxOf(i0 + plan.lead, i1, run.x0 + P, below + P, Wr - 2 * P, inner(plan.h, false), plan.k);
      block(
        [
          { x0: x, x1: run.x1, top, bottom: below },
          { x0: run.x0, x1: run.x1, top: below, bottom: below + plan.h * R - G },
        ],
        i0,
      );
      taken.push({ x0: x, x1: run.x1, from: r, until: r + 1 }, { x0: run.x0, x1: run.x1, from: r + 1, until: r + 1 + plan.h });
    } else {
      const below = plan.widens * R;
      boxOf(i0, i0 + plan.lead, run.x0 + P, top + P + cap, Wr - 2 * P, below - top - g - cap, plan.k1);
      boxOf(i0 + plan.lead, i1, run.x0 + P, below + P, plan.across - run.x0 - 2 * P, inner(plan.h, false), plan.k);
      block(
        [
          { x0: run.x0, x1: run.x1, top, bottom: below },
          { x0: run.x0, x1: plan.across, top: below, bottom: below + plan.h * R - G },
        ],
        i0,
      );
      taken.push({ x0: run.x0, x1: run.x1, from: r, until: plan.widens }, { x0: run.x0, x1: plan.across, from: plan.widens, until: plan.widens + plan.h });
    }
    gi++;
    return true;
  };

  // Unit rows from the top; in each, the free stretches from the left.
  for (let r = 0; gi < groups.length && r < 4 * (n + groups.length) + 64; r++) {
    taken = taken.filter((o) => o.until > r);
    const live = taken.filter((o) => o.from <= r).sort((a, b) => a.x0 - b.x0);
    const runs: { x0: number; x1: number }[] = [];
    let x = 0;
    for (const o of live) {
      if (o.x0 - G - x >= minRun) runs.push({ x0: x, x1: o.x0 - G });
      x = Math.max(x, o.x1 + G);
    }
    if (W - x >= minRun || x === 0) runs.push({ x0: x, x1: W });
    for (const run of runs) {
      if (gi >= groups.length) break;
      fill(run, r);
    }
  }

  // Tiles and captions go to the unit row their top is in (the grid draws by rows).
  const units = Math.max(1, Math.ceil((bottom + G) / R));
  const rows: { kind: "items"; top: number; height: number; items: LayoutItem[]; labels: LayoutLabel[] }[] = [];
  for (let u = 0; u < units; u++) rows.push({ kind: "items", top: u * R, height: R, items: [], labels: [] });
  const unitOf = (top: number) => Math.min(units - 1, Math.max(0, Math.floor(top / R)));
  for (const tile of tiles) {
    const u = unitOf(tile.top);
    rows[u]!.items.push({ index: tile.index, x: tile.x, y: tile.top - u * R, w: tile.w, h: tile.h });
  }
  for (const l of labels) {
    const u = unitOf(l.top);
    rows[u]!.labels.push({ index: l.index, x: l.x, y: l.top - u * R, w: l.w });
  }
  for (const row of rows) row.items.sort((a, b) => a.index - b.index);
  return { rows, height: units * R, width: W, blocks };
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
    // An item starts in its row but may reach below it (a tall tile in a joined block).
    if (r.kind !== "items" || r.top > rect.y + rect.h || r.top + r.height * 2 < rect.y) continue;
    for (const it of r.items) {
      const top = r.top + it.y;
      if (it.x < rect.x + rect.w && it.x + it.w > rect.x && top < rect.y + rect.h && top + it.h > rect.y) out.push(it.index);
    }
  }
  return out;
}
