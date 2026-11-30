import { describe, expect, it } from "vitest";
import { clampView, transformFor, zoomAt } from "./Compare";

const pane = { w: 824, h: 624 };
const img = { w: 4000, h: 3000 };

describe("compare view math", () => {
  it("fits the image in the pane at k = 1, centered", () => {
    const t = transformFor({ k: 1, cx: 0.5, cy: 0.5 }, pane, img);
    expect(t.s).toBeCloseTo(0.2, 6);
    expect(t.x).toBeCloseTo(12, 6);
    expect(t.y).toBeCloseTo(12, 6);
  });

  it("keeps the point under the cursor in place when zooming", () => {
    const v = { k: 1, cx: 0.5, cy: 0.5 };
    const p = { x: 200, y: 150 };
    const before = transformFor(v, pane, img);
    const u = (p.x - before.x) / (img.w * before.s);
    const next = zoomAt(v, 2, p, pane, img);
    const after = transformFor(next, pane, img);
    expect((p.x - after.x) / (img.w * after.s)).toBeCloseTo(u, 6);
    expect(next.k).toBe(2);
  });

  it("never zooms out past fit and keeps the center on the image", () => {
    expect(zoomAt({ k: 1, cx: 0.5, cy: 0.5 }, 0.5, { x: 10, y: 10 }, pane, img)).toEqual({ k: 1, cx: 0.5, cy: 0.5 });
    expect(clampView({ k: 3, cx: 1.4, cy: -0.2 })).toEqual({ k: 3, cx: 1, cy: 0 });
  });
});
