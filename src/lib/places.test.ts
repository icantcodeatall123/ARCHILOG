import { describe, expect, it } from "vitest";
import { COUNTRIES, US_STATES, canonicalCountry, canonicalState, isUnitedStates, placeLine } from "./places";

describe("places", () => {
  it("names a country the way the list does", () => {
    expect(canonicalCountry("USA")).toBe("United States");
    expect(canonicalCountry("united states of america")).toBe("United States");
    expect(canonicalCountry(" switzerland ")).toBe("Switzerland");
    expect(canonicalCountry("Cote d'Ivoire")).toBe("Côte d'Ivoire");
    // Something not on the list is kept as written.
    expect(canonicalCountry("Atlantis")).toBe("Atlantis");
    expect(isUnitedStates("U.S.A.")).toBe(true);
    expect(isUnitedStates("Japan")).toBe(false);
  });

  it("names a US state from its name or postal code", () => {
    expect(canonicalState("AR")).toBe("Arkansas");
    expect(canonicalState("new york")).toBe("New York");
    expect(canonicalState("PR")).toBe("Puerto Rico");
    expect(US_STATES).toHaveLength(51);
  });

  it("lists every country once, in order, with the catalog's names", () => {
    expect(new Set(COUNTRIES).size).toBe(COUNTRIES.length);
    expect([...COUNTRIES].sort((a, b) => a.localeCompare(b))).toEqual([...COUNTRIES]);
    for (const c of ["United States", "United Kingdom", "Sri Lanka", "Burkina Faso", "China", "Netherlands"]) expect(COUNTRIES).toContain(c);
  });

  it("writes a place smallest first", () => {
    expect(placeLine({ city: "Bentonville", region: "Arkansas", country: "United States" })).toBe("Bentonville, Arkansas, United States");
    expect(placeLine({ city: null, region: "", country: "Japan" })).toBe("Japan");
  });
});
