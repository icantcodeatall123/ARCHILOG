import { describe, expect, it } from "vitest";
import { titleCase } from "./titleCase";

describe("titleCase", () => {
  it("capitalizes the words of a header and keeps the small ones small", () => {
    expect(titleCase("Architects and artists")).toBe("Architects and Artists");
    expect(titleCase("Kind of work")).toBe("Kind of Work");
    expect(titleCase("Drawings and media")).toBe("Drawings and Media");
    expect(titleCase("Images by decade built")).toBe("Images by Decade Built");
    // The first and last word are capitalized whatever they are.
    expect(titleCase("the works it is in")).toBe("The Works it Is In");
    expect(titleCase("Elements")).toBe("Elements");
    expect(titleCase("")).toBe("");
    expect(titleCase(undefined)).toBe("");
  });

  it("leaves names with their own capitals, numbers, and quoted words as written", () => {
    expect(titleCase("Delete “exposed concrete”?")).toBe("Delete “exposed concrete”?");
    expect(titleCase("Editing 4 images")).toBe("Editing 4 Images");
    expect(titleCase("iPhone photos of the BMW plant")).toBe("iPhone Photos of the BMW Plant");
  });
});
