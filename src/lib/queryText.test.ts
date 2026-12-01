import { describe, expect, it } from "vitest";
import { addClause, partsOf, removeGroup, titleOf } from "./queryText";

const words = { or: "or", not: "not" };

describe("query text", () => {
  it("adds a value to a field that is already filtered instead of repeating the field", () => {
    let q = "";
    for (const c of ["element:Arch", "element:Ceiling", "element:Interior", "element:Structure"]) q = addClause(q, c);
    expect(q).toBe("element:Arch+Ceiling+Interior+Structure");
    // The same value twice changes nothing; another field starts its own clause.
    expect(addClause(q, "element:ceiling")).toBe(q);
    expect(addClause(q, 'material:"Exposed concrete"')).toBe('element:Arch+Ceiling+Interior+Structure material:"Exposed concrete"');
    // Excluded values are kept apart from wanted ones.
    expect(addClause("element:Arch", "-element:Door")).toBe("element:Arch -element:Door");
  });

  it("reads a query as a heading with each field named once", () => {
    expect(titleOf("element:Arch element:Ceiling element:Interior element:Structure", words)).toBe("Element: Arch + Ceiling + Interior + Structure");
    expect(titleOf('element:arch+ceiling material:brick,"exposed concrete" -style:brutalism zumthor stair', words)).toBe("Element: arch + ceiling / Material: brick or exposed concrete / not Style: brutalism / zumthor stair");
    expect(titleOf('"therme vals"', words)).toBe('"therme vals"');
  });

  it("folds repeated fields into one filter and removes one value at a time", () => {
    const q = 'element:Arch element:Ceiling city:"Saint Louis, MO" D:\\Refs';
    const parts = partsOf(q);
    expect(parts.map((p) => [p.field, p.groups])).toEqual([
      ["element", [["Arch"], ["Ceiling"]]],
      ["city", [["Saint Louis, MO"]]],
      [null, [["D:\\Refs"]]],
    ]);
    expect(removeGroup(q, 0, 0)).toBe('element:Ceiling city:"Saint Louis, MO" D:\\Refs');
    // The last value of a field takes the field with it.
    expect(removeGroup("element:Arch material:brick", 0, 0)).toBe("material:brick");
    expect(removeGroup("zumthor element:Arch", 0, 0)).toBe("element:Arch");
  });
});
