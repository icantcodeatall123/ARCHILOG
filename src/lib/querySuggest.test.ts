import { describe, expect, it } from "vitest";
import type { FacetCounts } from "@/ipc/types";
import { apply, suggest, tokenAt } from "./querySuggest";

const counts: FacetCounts[] = [
  {
    key: "elements",
    name: "Elements",
    totalValues: 3,
    values: [
      { id: "t1", label: "Beam", clause: "element:beam", count: 12, parentId: "g" },
      { id: "t2", label: "Bearing wall", clause: 'element:"bearing wall"', count: 3, parentId: "g" },
      { id: "t3", label: "Door", clause: "element:door", count: 5, parentId: "g" },
    ],
  },
  {
    key: "architects",
    name: "Architects",
    totalValues: 1,
    values: [{ id: "p1", label: "Peter Zumthor", clause: "architect:p1", count: 7, parentId: null }],
  },
];

describe("query suggestions", () => {
  it("finds the token under the caret, keeping quoted phrases whole", () => {
    expect(tokenAt('type:museum architect:"peter zu', 31)).toEqual({ start: 12, token: 'architect:"peter zu' });
    expect(tokenAt("beam ", 5)).toEqual({ start: 5, token: "" });
  });

  it("offers fields and matching values for a bare word", () => {
    const s = suggest("arch", 4, counts);
    expect(s[0]).toMatchObject({ label: "architect:", insert: "architect:" });
    const b = suggest("bea", 3, counts);
    expect(b.map((x) => x.insert)).toEqual(["element:Beam ", 'element:"Bearing wall" ']);
  });

  it("offers values of the field being typed, keeping a minus", () => {
    expect(suggest("-element:do", 11, counts).map((x) => x.insert)).toEqual(["-element:Door "]);
    expect(suggest('architect:"zum', 14, counts)[0]?.insert).toBe('architect:"Peter Zumthor" ');
    expect(suggest("is:fa", 5, counts)[0]?.insert).toBe("is:favorite ");
  });

  it("replaces a quoted token whole, even with the caret inside it", () => {
    const text = 'architect:"pe zumthor" year:1990';
    const s = suggest(text, 13, counts)[0]!;
    expect(apply(text, 13, s).text).toBe('architect:"Peter Zumthor" year:1990');
  });

  it("replaces the whole token and moves the caret after it", () => {
    const s = suggest("type:museum bea", 15, counts)[0]!;
    expect(apply("type:museum bea", 15, s)).toEqual({ text: "type:museum element:Beam ", caret: 25 });
  });
});
