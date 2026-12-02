// A whole-photo snip: a close-up of one element (a door, a window) is filed as a snip that covers
// its entire photo. It is a snip in every way (its tags are its own, a search for them shows it,
// it can be collected, copied and exported), but there is no box to draw and none is shown.
import type { NormRect, RegionView } from "@/ipc/types";

/** The rect of a snip that is its whole photo. */
export const WHOLE_RECT: NormRect = { x: 0, y: 0, w: 1, h: 1 };

/** Whether a snip covers its whole photo (within a hair: stored rects are clamped and rounded). */
export function isWhole(rect: NormRect): boolean {
  const x = rect.x ?? 0;
  const y = rect.y ?? 0;
  return x <= 0.002 && y <= 0.002 && x + (rect.w ?? 0) >= 0.998 && y + (rect.h ?? 0) >= 0.998;
}

/** The whole-photo snip of an image, if it has one. */
export function wholeSnip(regions: RegionView[]): RegionView | null {
  return regions.find((r) => isWhole(r.rect)) ?? null;
}
