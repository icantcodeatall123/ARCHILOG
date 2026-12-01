import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";

describe("insights", () => {
  it("shows headline figures, coverage, and a table view whose rows open the images", async () => {
    const ctx = installBrowserMocks();
    window.location.hash = "#/insights";
    render(<App />);
    const user = userEvent.setup();
    // The charts load lazily; under a full parallel run that can take more than a second.
    await screen.findByRole("heading", { name: "Insights" }, { timeout: 4000 });

    const stats = ctx.engine.libraryStats();
    const images = await screen.findByText("Images", { selector: "dt" });
    expect(images.nextElementSibling).toHaveTextContent(String(stats.images));
    const tagged = await screen.findByRole("meter", { name: "Tagged" });
    expect(tagged).toHaveAttribute("aria-valuenow", String(stats.tagged));

    const elements = screen.getByRole("region", { name: "Elements" });
    await user.click(within(elements).getByRole("button", { name: "Show Elements as a table" }));
    const rows = within(elements).getAllByRole("row");
    expect(rows.length).toBeGreaterThan(2);
    const first = within(rows[1]!).getByRole("button");
    const label = first.textContent ?? "";
    await user.click(first);
    await waitFor(() => expect(window.location.hash).toContain("/browse"));
    expect(decodeURIComponent(window.location.hash)).toContain(label);
    window.location.hash = "";
  });
});
