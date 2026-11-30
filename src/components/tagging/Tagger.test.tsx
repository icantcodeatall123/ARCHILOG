import { describe, expect, it } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { T } from "@/mocks/fixtures";
import { openTagger } from "./bus";

describe("batch tagging", () => {
  it("shows tri-state for a mixed selection and adds a tag to all", async () => {
    const ctx = installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    act(() => openTagger({ kind: "tags", assetIds: ["a-01", "a-02"] }));
    // a-01 is an exterior photo, a-02 an interior photo: each is on some, not all.
    const ext = await screen.findByRole("checkbox", { name: "Exterior photo" });
    expect(ext).toHaveAttribute("data-state", "indeterminate");
    const input = screen.getByRole("combobox");
    await user.type(input, "beam{Enter}");
    await waitFor(() => {
      const beam = T("elements", "Structure", "Beam");
      const tagged = ctx.engine.db.assets.filter((a) => ["a-01", "a-02"].includes(a.id) && a.tagIds.includes(beam));
      expect(tagged).toHaveLength(2);
    });
  });
});
