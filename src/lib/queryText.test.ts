import { describe, expect, it } from "vitest";
import { addClause, clauseState, partsOf, pickState, removeGroup, titleOf, toggleClause, togglePick } from "./queryText";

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

  it("picks a sidebar value on, and off again with a second pick", () => {
    let q = toggleClause("", `architect:"Peter Zumthor"`);
    q = toggleClause(q, `element:"Indoor stair"`);
    expect(q).toBe(`architect:"Peter Zumthor" element:"Indoor stair"`);
    expect(clauseState(q, `architect:"Peter Zumthor"`)).toBe("on");
    expect(clauseState(q, "element:Beam")).toBeNull();
    // Picking the architect again leaves every indoor stair, whoever designed it.
    q = toggleClause(q, `architect:"Peter Zumthor"`);
    expect(q).toBe(`element:"Indoor stair"`);
    // One of several values in a field comes out on its own.
    expect(toggleClause("element:Arch+Ceiling+Door", "element:ceiling")).toBe("element:Arch+Door");
    // Alt-pick excludes; a plain pick on an excluded value clears the exclusion.
    q = toggleClause("element:Arch", "material:Glass", true);
    expect(q).toBe("element:Arch -material:Glass");
    expect(clauseState(q, "material:Glass")).toBe("off");
    expect(toggleClause(q, "material:Glass")).toBe("element:Arch");
    // Alt-pick on a filtered-on value turns it into an exclusion.
    expect(toggleClause("element:Arch", "element:Arch", true)).toBe("-element:Arch");
    // A value whose own clause is negative ("Without snips") toggles the same way.
    expect(toggleClause("", "-has:snips")).toBe("-has:snips");
    expect(toggleClause("-has:snips", "-has:snips")).toBe("");
  });
});

describe("picks in the Elements menu (D-147)", () => {
  it("joins picks of one field as alternatives, and of different fields as all", () => {
    let q = togglePick("", "element:Beam");
    q = togglePick(q, "element:Column");
    expect(q).toBe("element:Beam,Column");
    q = togglePick(q, 'architect:"Peter Zumthor"');
    expect(q).toBe('element:Beam,Column architect:"Peter Zumthor"');
    expect(pickState(q, "element:Column")).toBe("on");
    // A second pick takes it out again.
    expect(togglePick(q, "element:Beam")).toBe('element:Column architect:"Peter Zumthor"');
  });

  it("leaves values out with exclude, and moves a value from one side to the other", () => {
    let q = togglePick("", "element:Door", true);
    q = togglePick(q, "element:Window", true);
    expect(q).toBe("-element:Door,Window");
    expect(pickState(q, "element:Door")).toBe("off");
    q = togglePick(q, "element:Door");
    expect(q).toBe("-element:Window element:Door");
  });

  it("joins one-value fields with + and picks a place as its city and state", () => {
    expect(togglePick("has:snips", "has:note")).toBe("has:snips+note");
    const q = togglePick("", 'city:"La Jolla" state:California');
    expect(q).toBe('city:"La Jolla" state:California');
    expect(pickState(q, 'city:"La Jolla" state:California')).toBe("on");
    expect(togglePick(q, 'city:"La Jolla" state:California')).toBe("");
  });
});
