import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";

const cardIds = () => [...document.querySelectorAll<HTMLElement>("[data-card]")].map((el) => el.dataset.card ?? "");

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

    // A page opened by name keeps its title, with its filter as a small token under it.
    window.location.hash = `#/browse?q=${encodeURIComponent('element:"Beam"')}&title=Beam`;
    render(<App />);
    const named = await screen.findByRole("heading", { level: 1, name: "Beam" });
    expect(named).not.toHaveClass("sr-only");
    expect(screen.getByRole("button", { name: "Remove filter element:Beam" })).toBeInTheDocument();
    window.location.hash = "";
  });
});
