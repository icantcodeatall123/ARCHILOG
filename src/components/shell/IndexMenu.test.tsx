import { beforeEach, describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { useUiStore } from "@/state/ui";

const q = () => new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("q") ?? "";
const hash = () => decodeURIComponent(window.location.hash.replace(/\+/g, " "));

describe("elements menu", () => {
  // The store outlives a render: every test starts with the menu closed.
  beforeEach(() => {
    useUiStore.getState().set({ indexOpen: false });
    window.location.hash = "";
  });

  it("works from the keyboard: rail, values, pick, show", async () => {
    installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    await user.keyboard("{Control>}2{/Control}");
    const rail = await screen.findByRole("menu", { name: "Lists" });
    await waitFor(() => expect(rail).toHaveFocus());
    expect(within(rail).getByRole("menuitem", { name: /elements/i })).toHaveAttribute("aria-current", "true");

    // The rail is grouped (D-135): Parts (Elements, Spaces, Materiality, then the Details atlas link),
    // What (Types, Works, Kind, then links such as Prominent works), then Who. Down the rail until
    // Architects (counting no rows, so a new link does not move the goal), right into its values,
    // down one, Enter picks it; nothing is shown until Ctrl+Enter (D-147).
    const architects = within(rail).getByRole("menuitem", { name: /architects/i });
    for (let i = 0; i < 30 && architects.getAttribute("aria-current") !== "true"; i++) await user.keyboard("{ArrowDown}");
    expect(within(rail).getByRole("menuitem", { name: /architects/i })).toHaveAttribute("aria-current", "true");
    const values = await screen.findByRole("menu", { name: "Architects and artists" });
    const items = within(values).getAllByRole("menuitemcheckbox");
    const second = (items[1]!.textContent ?? "").replace(/\d[\d,]*$/, "").trim();
    await user.keyboard("{ArrowRight}{ArrowDown}{Enter}");
    await waitFor(() => expect(within(values).getAllByRole("menuitemcheckbox")[1]).toHaveAttribute("aria-checked", "true"));
    expect(useUiStore.getState().indexOpen).toBe(true);
    expect(window.location.hash).not.toMatch(/q=/);

    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(useUiStore.getState().indexOpen).toBe(false));
    expect(hash()).toMatch(/#\/browse\?q=architect:/);
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(new RegExp(second, "i"));
  });

  it("walks a grouped list's columns from the keyboard", async () => {
    installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    await user.keyboard("{Control>}2{/Control}");
    const elements = await screen.findByRole("menu", { name: "Elements" });
    const structure = await within(elements).findByRole("menuitem", { name: /^structure/i });
    // Right into the groups; down until Structure is the open one (the column beside follows).
    await user.keyboard("{ArrowRight}");
    for (let i = 0; i < 30 && structure.getAttribute("aria-expanded") !== "true"; i++) await user.keyboard("{ArrowDown}");
    expect(structure).toHaveAttribute("aria-expanded", "true");
    const beside = await screen.findByRole("menu", { name: "Structure" });
    // Right into its column: the group itself is the first line, Beam the next.
    await user.keyboard("{ArrowRight}{ArrowDown}{Enter}");
    await waitFor(() => expect(within(beside).getByRole("menuitemcheckbox", { name: /^Beam/ })).toHaveAttribute("aria-checked", "true"));
    expect(within(structure).getByLabelText("1 picked")).toBeInTheDocument();
    await user.keyboard("{Control>}{Enter}{/Control}");
    await waitFor(() => expect(q()).toBe("element:Beam"));
  });

  it("picks several values, shows them with ✓, and takes one out again", async () => {
    installBrowserMocks();
    window.location.hash = `#/browse?q=${encodeURIComponent('architect:"Peter Zumthor"')}`;
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Elements" }));
    const rail = await screen.findByRole("menu", { name: "Lists" });

    // What the library is filtered on is picked already.
    await user.click(within(rail).getByRole("menuitem", { name: /architects/i }));
    const architects = await screen.findByRole("menu", { name: "Architects and artists" });
    expect(within(architects).getByRole("menuitemcheckbox", { name: /^Peter Zumthor/ })).toHaveAttribute("aria-checked", "true");

    await user.click(within(rail).getByRole("menuitem", { name: /^elements/i }));
    const elements = await screen.findByRole("menu", { name: "Elements" });
    // A grouped list is two columns (D-155): the group's line opens what is under it beside it.
    await user.click(await within(elements).findByRole("menuitem", { name: /^structure/i }));
    await user.click(await within(await screen.findByRole("menu", { name: "Structure" })).findByRole("menuitemcheckbox", { name: /^Beam/ }));
    await user.click(screen.getByRole("button", { name: "Show these" }));
    await waitFor(() => expect(q()).toBe(`architect:"Peter Zumthor" element:Beam`));

    // Taking the architect out leaves every beam, not only Zumthor's.
    await user.click(await screen.findByRole("button", { name: "Elements" }));
    await user.click(within(await screen.findByRole("menu", { name: "Lists" })).getByRole("menuitem", { name: /architects/i }));
    await user.click(within(await screen.findByRole("menu", { name: "Architects and artists" })).getByRole("menuitemcheckbox", { name: /^Peter Zumthor/ }));
    await user.click(screen.getByRole("button", { name: "Show these" }));
    await waitFor(() => expect(q()).toBe("element:Beam"));
  });

  it("clears what is picked with ✕ and shows the whole library", async () => {
    installBrowserMocks();
    window.location.hash = `#/browse?q=${encodeURIComponent("element:Beam")}`;
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Elements" }));
    // The group that holds a pick is the one open.
    const structure = await screen.findByRole("menu", { name: "Structure" });
    expect(await within(structure).findByRole("menuitemcheckbox", { name: /^Beam/ })).toHaveAttribute("aria-checked", "true");
    await user.click(screen.getByRole("button", { name: "Clear the picks and show everything" }));
    await waitFor(() => expect(useUiStore.getState().indexOpen).toBe(false));
    await waitFor(() => expect(window.location.hash).toBe("#/"));
  });

  it("lists places as a tree and decades as a strip", async () => {
    installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    await user.keyboard("{Control>}2{/Control}");
    const rail = await screen.findByRole("menu", { name: "Lists" });
    await user.click(within(rail).getByRole("menuitem", { name: /^places/i }));
    await user.click(await within(await screen.findByRole("menu", { name: "Places" })).findByRole("menuitem", { name: /^united states/i }));
    const places = await screen.findByRole("menu", { name: "United States" });
    const order = within(places).getAllByRole("menuitemcheckbox").map((b) => (b.textContent ?? "").replace(/\d[\d,]*$/, "").trim());
    // A state sits between its country and its city.
    expect(order.indexOf("United States")).toBeLessThan(order.indexOf("California"));
    expect(order.indexOf("California")).toBeLessThan(order.indexOf("La Jolla"));
    await user.click(within(places).getByRole("menuitemcheckbox", { name: /^la jolla/i }));
    await user.click(screen.getByRole("button", { name: "Show these" }));
    await waitFor(() => expect(hash()).toMatch(/city:"La Jolla" state:California/));

    await user.keyboard("{Control>}2{/Control}");
    const again = await screen.findByRole("menu", { name: "Lists" });
    await user.click(within(again).getByRole("menuitem", { name: /^decade/i }));
    const decades = await screen.findByRole("menu", { name: "Decade" });
    expect(within(decades).getByRole("menuitemcheckbox", { name: /1960s/ })).toBeInTheDocument();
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
    const rail = await screen.findByRole("menu", { name: "Lists" });
    await user.click(within(rail).getByRole("menuitem", { name: /general index/i }));
    const general = await screen.findByRole("menu", { name: "General index" });
    expect(within(general).getByText("B")).toBeInTheDocument();
    expect(within(general).getByRole("menuitemcheckbox", { name: /^beam/i })).toBeInTheDocument();

    await user.click(within(rail).getByRole("menuitem", { name: /combinations/i }));
    const combos = await screen.findByRole("menu", { name: "Combinations" });
    expect(await within(combos).findByRole("menuitemcheckbox", { name: /plans of churches/i })).toBeInTheDocument();
    await user.click(within(combos).getByRole("menuitemcheckbox", { name: /plans of churches/i }));
    await user.click(screen.getByRole("button", { name: "Show these" }));
    await waitFor(() => expect(hash()).toMatch(/media:Plan type:Church/));
  });
});
