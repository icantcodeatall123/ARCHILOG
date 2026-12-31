import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { MockEngine } from "@/mocks/engine";
import { createFixtureDb } from "@/mocks/fixtures";
import { useUiStore } from "@/state/ui";

const cardIds = () => [...document.querySelectorAll<HTMLElement>("[data-card]")].map((el) => el.dataset.card ?? "");
const isArt = (id: string) => id.startsWith("art-");
const withArt = () => installBrowserMocks({ engine: new MockEngine(createFixtureDb({ art: true })) });

beforeEach(() => act(() => useUiStore.getState().set({ group: "none", openGroup: null, libraryDomain: "both" })));
afterEach(() => act(() => useUiStore.getState().set({ libraryDomain: "both" })));

describe("architecture, art, or both", () => {
  it("shows one half of the library on every list, and keeps the choice", async () => {
    const ctx = withArt();
    window.location.hash = "#/";
    render(<App />);
    const user = userEvent.setup();
    const half = await screen.findByRole("radiogroup", { name: "Architecture, art, or both" });
    await waitFor(() => expect(cardIds().some(isArt) && cardIds().some((id) => !isArt(id))).toBe(true));

    await user.click(within(half).getByRole("radio", { name: "Art" }));
    await waitFor(() => expect(cardIds()).toHaveLength(8));
    expect(cardIds().every(isArt)).toBe(true);
    await waitFor(() => expect(ctx.settings.libraryDomain).toBe("art"));

    // The index lists what art is sorted by, and leaves out what only buildings have.
    await user.keyboard("{Control>}2{/Control}");
    const rail = await screen.findByRole("menu", { name: "Lists" });
    await waitFor(() => expect(within(rail).getByRole("menuitem", { name: /^artists/i })).toBeInTheDocument());
    expect(within(rail).getByRole("menuitem", { name: /^medium/i })).toBeInTheDocument();
    expect(within(rail).queryByRole("menuitem", { name: /^materials/i })).not.toBeInTheDocument();
    expect(within(rail).queryByRole("menuitem", { name: /atlas/i })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");

    await user.click(within(half).getByRole("radio", { name: "Architecture" }));
    await waitFor(() => expect(cardIds().length).toBeGreaterThan(8));
    expect(cardIds().some(isArt)).toBe(false);
  });

  it("files an image in the other half from its menu, with its work and the work's other images", async () => {
    const ctx = withArt();
    window.location.hash = "#/";
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("radio", { name: "Art" }));
    await waitFor(() => expect(cardIds()).toHaveLength(8));
    // Two images show this work: moving one moves both, since a work is in one half.
    fireEvent.contextMenu(document.querySelector<HTMLElement>('[data-card="art-2"]')!);
    await user.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: "File under architecture" }));
    await waitFor(() => expect(cardIds()).toHaveLength(6));
    expect(ctx.engine.db.projects.find((p) => p.id === "w-red")!.domain).toBe("architecture");
  });

  it("says what is showing when the other half has nothing", async () => {
    installBrowserMocks();
    window.location.hash = "#/";
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("radio", { name: "Art" }));
    expect(await screen.findByText("No art yet")).toBeInTheDocument();
  });
});
