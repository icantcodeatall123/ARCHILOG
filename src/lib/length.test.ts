import { describe, expect, it } from "vitest";
import { formatLength, parseLength } from "./length";

describe("parseLength", () => {
  it("reads metric lengths", () => {
    expect(parseLength("6 m")).toEqual({ meters: 6, unit: "m" });
    expect(parseLength("6m")).toEqual({ meters: 6, unit: "m" });
    expect(parseLength("600 cm")?.meters).toBeCloseTo(6);
    expect(parseLength("1200mm")).toEqual({ meters: 1.2, unit: "mm" });
    expect(parseLength("6,5 meters")?.meters).toBeCloseTo(6.5);
  });

  it("reads feet and inches", () => {
    expect(parseLength("20 ft")?.meters).toBeCloseTo(6.096);
    expect(parseLength("20'")?.unit).toBe("ft");
    expect(parseLength(`20' 6"`)?.meters).toBeCloseTo(6.2484);
    expect(parseLength("20 ft 6 in")?.meters).toBeCloseTo(6.2484);
    expect(parseLength("20’6”")?.meters).toBeCloseTo(6.2484);
    expect(parseLength(`246"`)).toEqual({ meters: 246 * 0.0254, unit: "in" });
  });

  it("puts a bare number in the fallback unit", () => {
    expect(parseLength("6")).toEqual({ meters: 6, unit: "m" });
    expect(parseLength("20", "ft")?.unit).toBe("ft");
  });

  it("refuses what is not a length", () => {
    for (const bad of ["", "m", "0", "0 m", "-3 m", "six meters", "6 parsecs", "6 m 2"]) expect(parseLength(bad), bad).toBeNull();
  });
});

describe("formatLength", () => {
  it("reads in the unit of the scale", () => {
    expect(formatLength(4.254, "m")).toBe("4.25 m");
    expect(formatLength(12.34, "m")).toBe("12.3 m");
    expect(formatLength(0.4254, "cm")).toBe("42.5 cm");
    expect(formatLength(1.2004, "mm")).toBe("1,200 mm");
    expect(formatLength(4.2418, "ft")).toBe("13 ft 11 in");
    expect(formatLength(3.6576, "ft")).toBe("12 ft");
    expect(formatLength(0.127, "ft")).toBe("5 in");
    expect(formatLength(0.2, "in")).toBe("7.9 in");
  });
});
