import { beforeEach, describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { useUiStore } from "@/state/ui";

describe("index menu", () => {
  // The store outlives a render: every test starts with the menu closed.
  beforeEach(() => {
    useUiStore.getState().set({ indexOpen: false });
    window.location.hash = "";
  });

  it("works from the keyboard: rail, values, open", async () => {
    installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    await user.keyboard("{Control>}2{/Control}");
    const rail = await screen.findByRole("menu", { name: "Index" });
    await waitFor(() => expect(rail).toHaveFocus());
    expect(within(rail).getByRole("menuitem", { name: /elements/i })).toHaveAttribute("aria-current", "true");

    // The rail is grouped (D-135): Parts (Elements, Spaces, Materiality, then the Details atlas link),
    // What (Types, Works, Kind), then Who. Down to Architects, right into its values, down one,
    // Enter filters the library.
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}");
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

  it("lists places as a tree and decades as a strip", async () => {
    installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    await user.keyboard("{Control>}2{/Control}");
    const rail = await screen.findByRole("menu", { name: "Index" });
    await user.click(within(rail).getByRole("menuitem", { name: /^places/i }));
    const places = await screen.findByRole("menu", { name: "Places" });
    const order = within(places).getAllByRole("menuitem").map((b) => (b.textContent ?? "").replace(/\d[\d,]*$/, "").trim());
    // A state sits between its country and its city.
    expect(order.indexOf("United States")).toBeLessThan(order.indexOf("California"));
    expect(order.indexOf("California")).toBeLessThan(order.indexOf("La Jolla"));
    await user.click(within(places).getByRole("menuitem", { name: /^la jolla/i }));
    await waitFor(() => expect(decodeURIComponent(window.location.hash.replace(/\+/g, " "))).toMatch(/city:"La Jolla" state:California/));

    await user.keyboard("{Control>}2{/Control}");
    const again = await screen.findByRole("menu", { name: "Index" });
    await user.click(within(again).getByRole("menuitem", { name: /^decade/i }));
    const decades = await screen.findByRole("menu", { name: "Decade" });
    expect(within(decades).getByRole("menuitem", { name: /1960s/ })).toBeInTheDocument();
    // The store outlives the render: leave the menu closed for the next test.
    useUiStore.getState().set({ indexOpen: false });
    window.location.hash = "";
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
