import { describe, expect, it } from "vitest";
import { contextFrame, within } from "./snipFrame";

// The same values as `context_grows_by_the_longer_side_and_stops_at_the_edges` in
// crates/archilog-core/src/geometry.rs: the two must agree, or snip cards would not fill.
describe("snip context frame", () => {
  it("grows by the longer side and stops at the edges", () => {
    const beam = { x: 0.1, y: 0.2, w: 0.8, h: 0.08 };
    expect(contextFrame(beam, 0.5, 1000, 500)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    const knob = { x: 0.4, y: 0.4, w: 0.1, h: 0.2 };
    const c = contextFrame(knob, 0.25, 1000, 500);
    expect(c.x).toBeCloseTo(0.375, 12);
    expect(c.w).toBeCloseTo(0.15, 12);
    expect(c.y).toBeCloseTo(0.35, 12);
    expect(c.h).toBeCloseTo(0.3, 12);
    expect(contextFrame(knob, 0, 1000, 500)).toEqual(knob);
    expect(contextFrame(knob, Number.NaN, 1000, 500)).toEqual(knob);
    expect(contextFrame(knob, 1, 1000, 500)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it("places the snip inside its frame", () => {
    const knob = { x: 0.4, y: 0.4, w: 0.1, h: 0.2 };
    const hole = within(knob, contextFrame(knob, 0.25, 1000, 500));
    expect(hole.x).toBeCloseTo(1 / 6, 10);
    expect(hole.w).toBeCloseTo(2 / 3, 10);
    expect(hole.y).toBeCloseTo(1 / 6, 10);
    expect(hole.h).toBeCloseTo(2 / 3, 10);
  });
});
