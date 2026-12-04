import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";

describe("insights", () => {
  it("shows headline figures, coverage, and ranked lists whose names open the images", async () => {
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

    // The lead chart keeps a table view; the ranked lists are lists already.
    const decade = screen.getByRole("region", { name: "Images by Decade Built" });
    await user.click(within(decade).getByRole("button", { name: "Show Images by decade built as a table" }));
    expect(within(decade).getAllByRole("row").length).toBeGreaterThan(2);

    const elements = screen.getByRole("region", { name: "Elements" });
    const items = within(elements).getAllByRole("listitem");
    expect(items.length).toBeGreaterThan(1);
    const first = within(items[0]!).getByRole("button");
    const label = first.textContent ?? "";
    await user.click(first);
    await waitFor(() => expect(window.location.hash).toContain("/browse"));
    expect(decodeURIComponent(window.location.hash)).toContain(label);
    window.location.hash = "";
  });
});
