import { describe, expect, it } from "vitest";
import { computeLayout, hitTest, neighbor } from "./layout";

const base = { groups: [], width: 1000, gap: 6, captionHeight: 0, headerHeight: 40, listRowHeight: 48 };

describe("justified layout", () => {
  it("fills full rows exactly to the width and keeps the last row at target height", () => {
    // Two full rows (1.5×3 + 0.66, then 1 + 3 + 1.33) and a partial row of one image.
    const aspects = [1.5, 1.5, 1.5, 0.66, 1, 3, 1.33, 1];
    const l = computeLayout({ ...base, aspects, view: "justified", size: 200 });
    const rows = l.rows.filter((r) => r.kind === "items");
    const first = rows[0]!;
    if (first.kind !== "items") throw new Error();
    const last = first.items.at(-1)!;
    expect(last.x + last.w).toBeCloseTo(1000, 5);
    const lastRow = rows.at(-1)!;
    if (lastRow.kind !== "items") throw new Error();
    expect(lastRow.items[0]!.h).toBe(200);
  });

  it("clamps extreme aspect ratios", () => {
    const l = computeLayout({ ...base, aspects: [20, 0.01], view: "justified", size: 200 });
    const r = l.rows[0]!;
    if (r.kind !== "items") throw new Error();
    expect(r.items[0]!.w / r.items[0]!.h).toBeLessThanOrEqual(4.0001);
  });

  it("keeps rows further apart than items in a row when asked", () => {
    const l = computeLayout({ ...base, aspects: [1, 1, 1, 1, 1, 1], view: "uniform", size: 300, rowGap: 18 });
    const rows = l.rows.filter((r) => r.kind === "items");
    expect(rows[1]!.top - rows[0]!.top).toBe(rows[0]!.height);
    if (rows[0]!.kind !== "items") throw new Error();
    const [a, b] = rows[0]!.items;
    expect(b!.x - (a!.x + a!.w)).toBeCloseTo(6, 5);
    expect(rows[0]!.height - a!.h).toBe(18);
  });

  it("adds group headers", () => {
    const l = computeLayout({ ...base, aspects: [1, 1, 1], groups: [{ label: "A", start: 0, count: 2 }, { label: "B", start: 2, count: 1 }], view: "uniform", size: 100 });
    expect(l.rows.filter((r) => r.kind === "header").map((r) => (r.kind === "header" ? r.label : ""))).toEqual(["A", "B"]);
  });

  it("shows each group as one cover, and opens one group's images in a tray under its row", () => {
    // Five works, three covers to a row.
    const counts = [4, 1, 9, 2, 3];
    const aspects = counts.flatMap((c) => Array(c).fill(1.5));
    let start = 0;
    const groups = counts.map((count, i) => {
      const g = { label: `W${i}`, start, count };
      start += count;
      return g;
    });
    const input = { ...base, width: 720, aspects, groups, covers: true, view: "justified" as const, size: 220, captionHeight: 60 };
    const closed = computeLayout({ ...input, open: -1 });
    // Only covers: one for each work, drawn from its first image, with its count.
    expect(closed.rows.map((r) => r.kind)).toEqual(["covers", "covers"]);
    const tiles = closed.rows.flatMap((r) => (r.kind === "covers" ? r.covers : []));
    expect(tiles.map((c) => [c.group, c.index, c.count])).toEqual([[0, 0, 4], [1, 4, 1], [2, 5, 9], [3, 14, 2], [4, 16, 3]]);
    expect(closed.tray).toBeUndefined();

    // The third work opened: its nine images, and only they, in rows under the first row of covers.
    const open = computeLayout({ ...input, open: 2 });
    expect(open.rows.map((r) => r.kind).slice(0, 2)).toEqual(["covers", "items"]);
    const items = open.rows.flatMap((r) => (r.kind === "items" ? r.items.map((it) => it.index) : []));
    expect(items).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(open.rows.every((r) => r.kind !== "items" || r.tray !== undefined)).toBe(true);
    // Nine images fill rows: the box is the full width.
    expect([open.tray!.x, open.tray!.w]).toEqual([0, 720]);
    // The tray points up at the cover it belongs to, and the second row of covers is under it.
    const third = tiles[2]!;
    expect(open.tray!.pointer).toBeCloseTo(third.x + third.w / 2, 5);
    const second = open.rows.find((r) => r.key === "c1")!;
    expect(second.top).toBeGreaterThan(open.tray!.y + open.tray!.h);
    expect(second.top).toBeGreaterThan(closed.rows[1]!.top);
    // The first row of covers has not moved, and rows tile the page with no gap or overlap.
    expect(open.rows[0]!.top).toBe(0);
    open.rows.forEach((r, i) => expect(r.top + r.height).toBeCloseTo(open.rows[i + 1]?.top ?? open.height, 5));
    // A list keeps headers.
    expect(computeLayout({ ...input, view: "list", open: -1 }).rows.some((r) => r.kind === "header")).toBe(true);
  });
});

describe("the tray's box", () => {
  // Four covers to a row, each 238 wide with 16 between; every work has one image.
  const open = (group: number, aspect = 1.5) =>
    computeLayout({ ...base, aspects: Array(4).fill(aspect), groups: [0, 1, 2, 3].map((i) => ({ label: `W${i}`, start: i, count: 1 })), covers: true, open: group, view: "justified", size: 220, captionHeight: 60 });

  it("wraps a short row of images, and starts at the left when it reaches its cover from there", () => {
    const t = open(0).tray!;
    expect(t.w).toBeCloseTo(1.5 * 220 + 24, 5);
    expect(t.x).toBe(0);
    expect(t.cover).toEqual({ x: 0, w: 238 });
  });

  it("sits under a cover it cannot reach from the left, its right edge on the cover's", () => {
    const far = open(3).tray!;
    expect(far.x + far.w).toBeCloseTo(1000, 5);
    expect(far.pointer).toBeCloseTo(1000 - 119, 5);
    const second = open(1).tray!;
    expect(second.x + second.w).toBeCloseTo(254 + 238, 5);
  });

  it("centres a box narrower than its cover under it, with its images inside it", () => {
    const l = open(2, 0.5);
    const t = l.tray!;
    expect(t.w).toBeCloseTo(110 + 24, 5);
    expect(t.x + t.w / 2).toBeCloseTo(t.pointer, 5);
    const row = l.rows.find((r) => r.kind === "items")!;
    if (row.kind !== "items") throw new Error();
    expect(row.items[0]!.x).toBeCloseTo(t.x + 12, 5);
  });
});

describe("navigation and hit testing", () => {
  const l = computeLayout({ ...base, aspects: Array(12).fill(1), view: "uniform", size: 240 });
  it("moves up and down by column", () => {
    expect(neighbor(l, 0, "down", 12)).toBe(4);
    expect(neighbor(l, 5, "up", 12)).toBe(1);
    expect(neighbor(l, 11, "right", 12)).toBe(11);
  });
  it("selects items inside a marquee", () => {
    expect(hitTest(l, { x: 0, y: 0, w: 300, h: 300 }).sort()).toEqual([0, 1, 4, 5]);
  });
});
