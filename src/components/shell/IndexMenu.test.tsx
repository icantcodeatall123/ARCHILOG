import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { useUiStore } from "@/state/ui";

describe("index menu", () => {
  it("works from the keyboard: rail, values, open", async () => {
    installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    await user.keyboard("{Control>}2{/Control}");
    const rail = await screen.findByRole("menu", { name: "Index" });
    await waitFor(() => expect(rail).toHaveFocus());
    expect(within(rail).getByRole("menuitem", { name: /elements/i })).toHaveAttribute("aria-current", "true");

    // Down to Architects, right into its values, down one, Enter filters the library by that person.
    await user.keyboard("{ArrowDown}");
    expect(within(rail).getByRole("menuitem", { name: /architects/i })).toHaveAttribute("aria-current", "true");
    const values = await screen.findByRole("menu", { name: "Architects and artists" });
    const names = within(values).getAllByRole("menuitem").map((b) => b.textContent ?? "");
    await user.keyboard("{ArrowRight}{ArrowDown}{Enter}");
    await waitFor(() => expect(useUiStore.getState().indexOpen).toBe(false));
    expect(decodeURIComponent(window.location.hash)).toMatch(/#\/browse\?q=architect:/);
    // The second value (A to Z) is the one that opened.
    const second = names[1]!.replace(/\d[\d,]*$/, "").trim();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(new RegExp(second, "i"));
  });

  it("shows the general index with letters, and combination entries", async () => {
    installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    await user.keyboard("{Control>}2{/Control}");
    const rail = await screen.findByRole("menu", { name: "Index" });
    await user.click(within(rail).getByRole("menuitem", { name: /general index/i }));
    const general = await screen.findByRole("menu", { name: "General index" });
    expect(within(general).getByText("B")).toBeInTheDocument();
    expect(within(general).getByRole("menuitem", { name: /^beam/i })).toBeInTheDocument();

    await user.click(within(rail).getByRole("menuitem", { name: /combinations/i }));
    const combos = await screen.findByRole("menu", { name: "Combinations" });
    expect(await within(combos).findByRole("menuitem", { name: /plans of churches/i })).toBeInTheDocument();
    await user.click(within(combos).getByRole("menuitem", { name: /plans of churches/i }));
    await waitFor(() => expect(decodeURIComponent(window.location.hash.replace(/\+/g, " "))).toMatch(/media:Plan type:Church/));
  });
});
