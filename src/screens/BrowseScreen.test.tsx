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
