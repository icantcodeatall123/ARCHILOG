import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { useUiStore } from "@/state/ui";

const cardIds = () => [...document.querySelectorAll<HTMLElement>("[data-card]")].map((el) => el.dataset.card ?? "");

// Most of these work on the images themselves: no covers in the way unless a test asks for them.
beforeEach(() => {
  act(() => useUiStore.getState().set({ group: "none", openGroup: null }));
});

describe("snips switch", () => {
  it("shows snips and images, snips only, or full images for an element", async () => {
    installBrowserMocks();
    window.location.hash = `#/browse?q=${encodeURIComponent('element:"Beam"')}&title=Beam`;
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    const modes = await screen.findByRole("radiogroup", { name: "Results" });
    expect(modes).toBeInTheDocument();

    // Default: an element search drives boxes, so beams show as snips.
    await waitFor(() => expect(cardIds().some((id) => id.startsWith("r-"))).toBe(true));

    await user.click(screen.getByRole("radio", { name: "Snips only" }));
    await waitFor(() => {
      const ids = cardIds();
      expect(ids.length).toBeGreaterThan(0);
      expect(ids.every((id) => id.startsWith("r-"))).toBe(true);
    });

    await user.click(screen.getByRole("radio", { name: "Full images" }));
    await waitFor(() => {
      const ids = cardIds();
      expect(ids.length).toBeGreaterThan(0);
      expect(ids.every((id) => id.startsWith("a-"))).toBe(true);
    });
    // The count line names images only.
    await waitFor(() => expect(document.querySelector("[aria-live=polite]")?.textContent ?? "").not.toMatch(/snip/));
  });
});

describe("card context menu", () => {
  it("opens on right-click (cards don't forward props, so the menu wraps them)", async () => {
    installBrowserMocks();
    window.location.hash = "#/";
    render(<App />);
    await screen.findByRole("grid");
    await waitFor(() => expect(cardIds().length).toBeGreaterThan(0));
    fireEvent.contextMenu(document.querySelector<HTMLElement>("[data-card]")!);
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem").length).toBeGreaterThan(2);
  });
});

describe("facet sidebar", () => {
  it("marks what the search is filtered on, and a second click takes it out", async () => {
    installBrowserMocks();
    window.location.hash = "#/browse";
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    const rail = () => screen.getByRole("complementary", { name: "Facets" });
    const value = (name: RegExp) => within(rail()).findByRole("button", { name });
    const q = () => new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("q") ?? "";

    await user.click(await value(/^Peter Zumthor/));
    await waitFor(() => expect(q()).toBe(`architect:"Peter Zumthor"`));
    await user.click(await value(/^Beam/));
    await waitFor(() => expect(q()).toBe(`architect:"Peter Zumthor" element:Beam`));
    // Both are marked.
    await waitFor(async () => expect(await value(/^Peter Zumthor/)).toHaveAttribute("aria-pressed", "true"));
    expect(await value(/^Beam/)).toHaveAttribute("aria-pressed", "true");

    // Taking the architect out leaves every beam, not only Zumthor's.
    await user.click(await value(/^Peter Zumthor/));
    await waitFor(() => expect(q()).toBe("element:Beam"));
    await waitFor(async () => expect(await value(/^Beam/)).toHaveAttribute("aria-pressed", "true"));
    expect(await value(/^Peter Zumthor/)).toHaveAttribute("aria-pressed", "false");
    window.location.hash = "";
  });
});

describe("search header", () => {
  it("shows a search as removable tokens instead of a long title, and keeps a named page's title", async () => {
    installBrowserMocks();
    window.location.hash = `#/browse?q=${encodeURIComponent('architect:"Peter Zumthor" element:Beam+Column')}`;
    const view = render(<App />);
    const user = userEvent.setup();
    const q = () => new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("q") ?? "";

    // The sentence stays as the heading for screen readers; the tokens are what is seen.
    const heading = await screen.findByRole("heading", { level: 1, name: "Architect: Peter Zumthor / Element: Beam + Column" });
    expect(heading).toHaveClass("sr-only");
    const filters = screen.getByLabelText("Filters");
    expect(within(filters).getByRole("button", { name: "Remove filter architect:Peter Zumthor" })).toHaveTextContent("Peter Zumthor");
    expect(within(filters).getByRole("button", { name: "Remove filter element:Column" })).toBeInTheDocument();

    // A token takes just its own value out.
    await user.click(within(filters).getByRole("button", { name: "Remove filter element:Beam" }));
    await waitFor(() => expect(q()).toBe('architect:"Peter Zumthor" element:Column'));
    await user.click(screen.getByRole("button", { name: "Clear all" }));
    await waitFor(() => expect(q()).toBe(""));
    view.unmount();

    // A page opened by name keeps its title. The one filter its title already names is not
    // said again under it (D-143); the search field shows it and clears it.
    window.location.hash = `#/browse?q=${encodeURIComponent('element:"Beam"')}&title=Beam`;
    render(<App />);
    const named = await screen.findByRole("heading", { level: 1, name: "Beam" });
    expect(named).not.toHaveClass("sr-only");
    expect(screen.queryByRole("button", { name: "Remove filter element:Beam" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Search" })).toHaveValue('element:"Beam"');
    window.location.hash = "";
  });
});

describe("snips in their photo", () => {
  it("shows a snip card inside its faded photo, and opens it in focus with a way to the full image", async () => {
    installBrowserMocks();
    // An earlier test may have left the results on Full images.
    useUiStore.getState().set({ mode: "snipsAndImages", snipContext: 0.5 });
    window.location.hash = `#/browse?q=${encodeURIComponent("element:Beam")}`;
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();

    // A snip card: the photo around it under a veil, the snip itself on top.
    await waitFor(() => expect(cardIds().some((id) => id.startsWith("r-"))).toBe(true));
    const card = document.querySelector<HTMLElement>('[data-card^="r-"]')!;
    await waitFor(() => expect(card.querySelector(".bg-ghost")).not.toBeNull());
    expect(card.querySelectorAll("img").length).toBe(2);

    // Opened, the snip is in focus: it alone is outlined, and the bar offers the full image.
    await user.dblClick(card);
    const viewer = await screen.findByRole("dialog");
    const outlines = () => viewer.querySelectorAll("svg rect").length;
    const full = await within(viewer).findByRole("button", { name: "Show full image" });
    expect(outlines()).toBe(1);
    expect(within(viewer).queryByRole("button", { name: "Fit" })).toBeNull();

    // The full image outlines every snip; picking another one puts that one in focus.
    await user.click(full);
    await waitFor(() => expect(outlines()).toBeGreaterThan(1));
    expect(within(viewer).getByRole("button", { name: "Fit" })).toBeInTheDocument();
    await user.click(within(viewer).getByRole("button", { name: "Door" }));
    await waitFor(() => expect(outlines()).toBe(1));
    expect(within(viewer).getByRole("button", { name: "Show full image" })).toBeInTheDocument();
    window.location.hash = "";
  });
});

describe("the library, filtered", () => {
  it("filters by a kind of work from the facet list, and shows one work alone from its cover", async () => {
    installBrowserMocks();
    act(() => useUiStore.getState().set({ group: "building", openGroup: null }));
    window.location.hash = "#/";
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    const rail = screen.getByRole("complementary", { name: "Facets" });
    await within(rail).findByRole("heading", { name: "Kind of Work" });
    expect(within(rail).queryByRole("heading", { name: "Works" })).toBeNull();

    // A kind is a filter like any other value: the library stays, narrowed.
    await user.click(await within(rail).findByRole("button", { name: /^Building/ }));
    await waitFor(() => expect(decodeURIComponent(window.location.hash)).toMatch(/#\/browse\?q=kind:/i));

    // A cover can show its work alone: the library filtered to it, where the work can be edited.
    await user.click(await screen.findByRole("button", { name: "Show only Therme Vals" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Therme Vals" })).toBeInTheDocument();
    expect(decodeURIComponent(window.location.hash).replace(/\+/g, " ")).toContain('building:"Therme Vals"');
    expect(await screen.findByRole("button", { name: "Edit work" })).toBeInTheDocument();
    window.location.hash = "";
  });
});

describe("works as covers", () => {
  it("shows one cover for each work, and opens a work's images in a tray under its row", async () => {
    installBrowserMocks();
    act(() => useUiStore.getState().set({ group: "building", openGroup: null }));
    window.location.hash = "#/";
    render(<App />);
    const grid = await screen.findByRole("grid");
    const user = userEvent.setup();

    // Covers only: a work's images are not on the page until it is opened.
    const cover = await within(grid).findByRole("button", { name: /^Therme Vals, 3 images/ });
    expect(cover).toHaveAttribute("aria-expanded", "false");
    expect(within(grid).getByRole("button", { name: /^Not ingressed, / })).toBeInTheDocument();
    expect(cardIds()).toHaveLength(0);

    await user.click(cover);
    const tray = await within(grid).findByRole("region", { name: "Therme Vals" });
    expect(cover).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(within(tray).getAllByRole("gridcell")).toHaveLength(3));

    // Another work takes its place: one tray at a time.
    await user.click(within(grid).getByRole("button", { name: /^Kolumba, / }));
    await within(grid).findByRole("region", { name: "Kolumba" });
    await waitFor(() => expect(within(grid).queryByRole("region", { name: "Therme Vals" })).toBeNull());

    // Close, on the open cover, puts the covers back as they were.
    await user.click(within(grid).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(within(grid).queryByRole("region")).toBeNull());
    expect(useUiStore.getState().openGroup).toBeNull();
    window.location.hash = "";
  });
});
