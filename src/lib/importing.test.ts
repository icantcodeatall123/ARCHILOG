import { describe, expect, it } from "vitest";
import type { CardPhotoInfo } from "@/ipc/types";
import { between, byDay, selectable, toggleAll, toRows } from "./importing";

const photo = (id: string, taken: string, known = false): CardPhotoInfo => ({ id, name: `${id}.JPG`, taken: new Date(taken).getTime(), size: 1, beside: 0, known });
const photos = [
  photo("a", "2026-12-28T23:59:00"),
  photo("b", "2026-12-28T09:00:00", true),
  photo("c", "2026-12-28T00:01:00"),
  photo("d", "2026-12-26T12:00:00", true),
];
const ids = (set: ReadonlySet<string>) => [...set].sort().join("");

describe("choosing photos on a card", () => {
  it("groups by the day they were taken and breaks each day into rows", () => {
    const days = byDay(photos);
    expect(days.map((d) => d.photos.map((p) => p.id).join(""))).toEqual(["abc", "d"]);
    expect(toRows(days, 2).map((r) => (r.kind === "day" ? r.day.photos.length : r.photos.map((p) => p.id).join("")))).toEqual([3, "ab", "c", 1, "d"]);
  });

  it("means the new photos by all, unless the library has every one", () => {
    expect(selectable(photos).map((p) => p.id)).toEqual(["a", "c"]);
    expect(selectable([photos[1]!, photos[3]!]).map((p) => p.id)).toEqual(["b", "d"]);
  });

  it("selects a day and clears it again, and leaves the other days alone", () => {
    const day = photos.slice(0, 3);
    const on = toggleAll(new Set(["d"]), day);
    expect(ids(on)).toBe("acd");
    // A photo the library has, picked by hand, goes with the rest of its day.
    expect(ids(toggleAll(new Set([...on, "b"]), day))).toBe("d");
    // Part of a day is filled up first.
    expect(ids(toggleAll(new Set(["a"]), day))).toBe("ac");
  });

  it("takes a range in either direction, and only the photo when the other end is gone", () => {
    expect(between(photos, "c", "a")).toEqual(["a", "b", "c"]);
    expect(between(photos, "gone", "c")).toEqual(["c"]);
  });
});
