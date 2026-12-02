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

  it("draws every group as one block with one caption, however it has to be packed", () => {
    // Works of one image up to forty, landscape, portrait and panorama, at three widths.
    const counts = [1, 4, 2, 9, 1, 1, 3, 40, 2, 6, 1, 5];
    const aspects = counts.flatMap((c, gi) => Array.from({ length: c }, (_, i) => ((gi + i) % 4 === 0 ? 0.67 : (gi + i) % 5 === 0 ? 2.2 : 1.5)));
    let start = 0;
    const groups = counts.map((count, i) => {
      const g = { label: `W${i}`, start, count };
      start += count;
      return g;
    });
    for (const width of [640, 1000, 1480]) {
      const l = computeLayout({ ...base, width, aspects, groups, joined: true, view: "justified", size: 180, captionHeight: 60 });
      expect(l.rows.every((r) => r.kind === "items")).toBe(true);
      const tiles = l.rows.flatMap((r) => (r.kind === "items" ? r.items.map((it) => ({ ...it, top: r.top + it.y })) : []));
      // Every image once; one outline and one caption for each work, never two.
      expect(tiles.map((t) => t.index).sort((a, b) => a - b)).toEqual(aspects.map((_, i) => i));
      expect(l.blocks).toHaveLength(groups.length);
      expect(l.rows.flatMap((r) => (r.kind === "items" ? (r.labels ?? []) : []))).toHaveLength(groups.length);
      for (const t of tiles) {
        expect(t.x).toBeGreaterThanOrEqual(-0.01);
        expect(t.x + t.w).toBeLessThanOrEqual(width + 0.01);
      }
      // No two photos overlap or touch: there is always at least the space between photos of one work.
      for (let a = 0; a < tiles.length; a++) {
        for (let b = a + 1; b < tiles.length; b++) {
          const p = tiles[a]!;
          const q = tiles[b]!;
          const across = Math.max(q.x - (p.x + p.w), p.x - (q.x + q.w));
          const down = Math.max(q.top - (p.top + p.h), p.top - (q.top + q.h));
          expect(Math.max(across, down)).toBeGreaterThanOrEqual(9.99);
        }
      }
    }
    // A list keeps headers.
    expect(computeLayout({ ...base, aspects, groups, joined: true, view: "list", size: 180 }).rows.some((r) => r.kind === "header")).toBe(true);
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
