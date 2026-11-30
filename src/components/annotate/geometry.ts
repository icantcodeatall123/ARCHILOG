// Box editing math in normalized image coordinates (0..1, oriented image). Pure; unit-tested.

export type R = { x: number; y: number; w: number; h: number };
export type Pt = { x: number; y: number };
export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** Where each handle sits on the box, as fractions of its width and height. */
export const HANDLE_POS: Record<Handle, [number, number]> = {
  nw: [0, 0],
  n: [0.5, 0],
  ne: [1, 0],
  e: [1, 0.5],
  se: [1, 1],
  s: [0.5, 1],
  sw: [0, 1],
  w: [0, 0.5],
};

export const HANDLE_CURSOR: Record<Handle, string> = {
  nw: "nwse-resize",
  se: "nwse-resize",
  ne: "nesw-resize",
  sw: "nesw-resize",
  n: "ns-resize",
  s: "ns-resize",
  e: "ew-resize",
  w: "ew-resize",
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Mirrors archilog_core::geometry::min_norm_size: at least 8 px at preview resolution (2560). */
export function minNormSize(width: number, height: number): { w: number; h: number } {
  const s = Math.min(1, 2560 / Math.max(1, width, height));
  return { w: Math.min(1, 8 / Math.max(1, width * s)), h: Math.min(1, 8 / Math.max(1, height * s)) };
}

/** The box spanned by two points, inside the image. `aspect` (w/h in pixels) forces a square on screen. */
export function fromPoints(a: Pt, b: Pt, aspect: number | null = null): R {
  const ax = clamp(a.x, 0, 1);
  const ay = clamp(a.y, 0, 1);
  let bx = clamp(b.x, 0, 1);
  let by = clamp(b.y, 0, 1);
  if (aspect) {
    // Equal sides in pixels: dx * W = dy * H, so dy = dx * aspect.
    const dx = bx - ax;
    const dy = by - ay;
    const side = Math.min(Math.abs(dx), Math.abs(dy) / aspect);
    bx = clamp(ax + Math.sign(dx || 1) * side, 0, 1);
    by = clamp(ay + Math.sign(dy || 1) * side * aspect, 0, 1);
  }
  return { x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}

/** Move a box, keeping it inside the image. */
export function moveRect(s: R, dx: number, dy: number): R {
  return { x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h), w: s.w, h: s.h };
}

/** Resize a box from one handle, keeping a minimum size and staying inside the image. */
export function resizeRect(s: R, handle: Handle, dx: number, dy: number, min: { w: number; h: number }): R {
  let x0 = s.x;
  let y0 = s.y;
  let x1 = s.x + s.w;
  let y1 = s.y + s.h;
  if (handle.includes("w")) x0 = clamp(x0 + dx, 0, x1 - min.w);
  if (handle.includes("e")) x1 = clamp(x1 + dx, x0 + min.w, 1);
  if (handle.includes("n")) y0 = clamp(y0 + dy, 0, y1 - min.h);
  if (handle.includes("s")) y1 = clamp(y1 + dy, y0 + min.h, 1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function contains(r: R, p: Pt): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

/**
 * The box under a point: the smallest one containing it (so a detail drawn inside a larger box
 * stays reachable), the highest in z-order on a tie. `boxes` is in z-order, lowest first.
 */
export function boxAt<T extends { id: string }>(boxes: T[], rectOf: (b: T) => R, p: Pt): string | null {
  let best: { id: string; area: number } | null = null;
  for (const b of boxes) {
    const r = rectOf(b);
    if (!contains(r, p)) continue;
    const area = r.w * r.h;
    if (!best || area <= best.area) best = { id: b.id, area };
  }
  return best?.id ?? null;
}

/** Boxes in reading order (top to bottom, then left to right) for Tab. */
export function readingOrder<T extends { id: string }>(boxes: T[], rectOf: (b: T) => R): T[] {
  return [...boxes].sort((a, b) => {
    const ra = rectOf(a);
    const rb = rectOf(b);
    return Math.abs(ra.y - rb.y) > 0.02 ? ra.y - rb.y : ra.x - rb.x;
  });
}
