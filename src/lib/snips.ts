// A snip that covers its whole photo. They can no longer be made (D-128: an image's own tags do
// that job), but ones made before stay in libraries: they are listed as "Whole photo" so they can
// be found and deleted, and are not outlined or grabbed in the viewer, where a box the size of the
// photo would get in the way of drawing.
import type { NormRect } from "@/ipc/types";

/** Whether a snip covers its whole photo (within a hair: stored rects are clamped and rounded). */
export function isWhole(rect: NormRect): boolean {
  const x = rect.x ?? 0;
  const y = rect.y ?? 0;
  return x <= 0.002 && y <= 0.002 && x + (rect.w ?? 0) >= 0.998 && y + (rect.h ?? 0) >= 0.998;
}
