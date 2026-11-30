import { describe, expect, it } from "vitest";
import { boxAt, fromPoints, moveRect, readingOrder, resizeRect, type R } from "./geometry";

const close = (a: R, b: R) => {
  for (const k of ["x", "y", "w", "h"] as const) expect(a[k]).toBeCloseTo(b[k], 6);
};

describe("box geometry", () => {
  it("spans two points in any direction and stays inside the image", () => {
    close(fromPoints({ x: 0.5, y: 0.5 }, { x: 0.2, y: 0.1 }), { x: 0.2, y: 0.1, w: 0.3, h: 0.4 });
    close(fromPoints({ x: 0.9, y: 0.9 }, { x: 1.4, y: -0.2 }), { x: 0.9, y: 0, w: 0.1, h: 0.9 });
  });

  it("draws a square on screen with Shift", () => {
    // 2:1 image: equal pixel sides mean h (normalized) = 2 × w.
    const r = fromPoints({ x: 0.1, y: 0.1 }, { x: 0.3, y: 0.9 }, 2);
    expect(r.h).toBeCloseTo(r.w * 2, 6);
  });

  it("moves without leaving the image", () => {
    close(moveRect({ x: 0.8, y: 0.1, w: 0.15, h: 0.2 }, 0.2, -0.3), { x: 0.85, y: 0, w: 0.15, h: 0.2 });
  });

  it("resizes from every handle with a minimum size", () => {
    const s = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    const min = { w: 0.01, h: 0.01 };
    close(resizeRect(s, "se", 0.1, 0.1, min), { x: 0.2, y: 0.2, w: 0.5, h: 0.5 });
    close(resizeRect(s, "nw", -0.1, -0.1, min), { x: 0.1, y: 0.1, w: 0.5, h: 0.5 });
    close(resizeRect(s, "n", 0, 0.1, min), { x: 0.2, y: 0.3, w: 0.4, h: 0.3 });
    close(resizeRect(s, "e", -1, 0, min), { x: 0.2, y: 0.2, w: 0.01, h: 0.4 });
    close(resizeRect(s, "w", -1, 0, min), { x: 0, y: 0.2, w: 0.6, h: 0.4 });
  });

  it("picks the smallest box under the pointer", () => {
    const boxes = [
      { id: "big", r: { x: 0, y: 0, w: 1, h: 1 } },
      { id: "small", r: { x: 0.4, y: 0.4, w: 0.1, h: 0.1 } },
    ];
    expect(boxAt(boxes, (b) => b.r, { x: 0.45, y: 0.45 })).toBe("small");
    expect(boxAt(boxes, (b) => b.r, { x: 0.1, y: 0.1 })).toBe("big");
    expect(boxAt(boxes.slice(1), (b) => b.r, { x: 0.1, y: 0.1 })).toBeNull();
  });

  it("orders boxes for Tab top to bottom, then left to right", () => {
    const boxes = [
      { id: "c", r: { x: 0.1, y: 0.6, w: 0.1, h: 0.1 } },
      { id: "b", r: { x: 0.5, y: 0.1, w: 0.1, h: 0.1 } },
      { id: "a", r: { x: 0.1, y: 0.11, w: 0.1, h: 0.1 } },
    ];
    expect(readingOrder(boxes, (b) => b.r).map((b) => b.id)).toEqual(["a", "b", "c"]);
  });
});
