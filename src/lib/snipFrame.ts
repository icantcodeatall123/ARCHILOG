// The part of a photo a snip is shown in. The backend sizes snip cards with the same rule
// (NormRect::context in crates/archilog-core/src/geometry.rs); the tests use the same values.

export type Rect = { x: number; y: number; w: number; h: number };

/** A rect as it comes over IPC, where a number can be null (NaN has no JSON). */
type LooseRect = { x: number | null; y: number | null; w: number | null; h: number | null };

/** The frame around the piece in a photo of art (D-169); null for the whole photo. */
export const pieceRect = (r: LooseRect | null | undefined): Rect | null => (r?.w && r.h ? { x: r.x ?? 0, y: r.y ?? 0, w: r.w, h: r.h } : null);

/** How much of the photo shows around a snip: none, a little, more, the whole image. */
export const CONTEXTS = [0, 0.25, 0.5, 1] as const;

/**
 * A snip's rect (fractions of the image) grown on every side by `amount` times its longer side
 * in pixels, limited by the image edges. 1 or more is the whole image; 0 is the snip itself.
 */
export function contextFrame(rect: Rect, amount: number, width: number, height: number): Rect {
  if (!(amount > 0)) return rect;
  if (amount >= 1) return { x: 0, y: 0, w: 1, h: 1 };
  const wf = Math.max(1, width);
  const hf = Math.max(1, height);
  const pad = amount * Math.max(rect.w * wf, rect.h * hf);
  const dx = pad / wf;
  const dy = pad / hf;
  const x0 = Math.max(0, rect.x - dx);
  const y0 = Math.max(0, rect.y - dy);
  const x1 = Math.min(1, rect.x + rect.w + dx);
  const y1 = Math.min(1, rect.y + rect.h + dy);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Where a rect sits inside a frame, as fractions of the frame. */
export function within(rect: Rect, frame: Rect): Rect {
  return { x: (rect.x - frame.x) / frame.w, y: (rect.y - frame.y) / frame.h, w: rect.w / frame.w, h: rect.h / frame.h };
}
