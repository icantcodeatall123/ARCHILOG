import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { MockEngine } from "@/mocks/engine";
import { createFixtureDb } from "@/mocks/fixtures";
import { useUiStore } from "@/state/ui";

const withArt = () => installBrowserMocks({ engine: new MockEngine(createFixtureDb({ art: true })) });
const open = (assetId: string) => act(() => useUiStore.getState().set({ viewer: { assetId, regionId: null, from: "step" } }));
const bar = () => screen.findByRole("toolbar", { name: "Viewer" });

afterEach(() => act(() => useUiStore.getState().set({ viewer: null })));

describe("the piece in a photo of art", () => {
  it("shows the piece alone, and the whole photo on request", async () => {
    withArt();
    window.location.hash = "#/";
    render(<App />);
    open("art-1");
    const whole = within(await bar()).getByRole("button", { name: "Whole photo" });
    expect(whole).toHaveAttribute("aria-pressed", "false");
    await userEvent.setup().keyboard("p");
    expect(whole).toHaveAttribute("aria-pressed", "true");
  });

  it("offers neither for a building", async () => {
    withArt();
    window.location.hash = "#/";
    render(<App />);
    open("a-01");
    const view = within(await bar());
    expect(view.queryByRole("button", { name: "Whole photo" })).not.toBeInTheDocument();
    expect(view.queryByRole("button", { name: "Crop" })).not.toBeInTheDocument();
  });

  it("is set by hand, and undone", async () => {
    const ctx = withArt();
    const asset = () => ctx.engine.db.assets.find((a) => a.id === "art-1")!;
    const before = asset().crop!;
    window.location.hash = "#/";
    render(<App />);
    open("art-1");
    const user = userEvent.setup();
    await user.click(within(await bar()).getByRole("button", { name: "Crop" }));
    const tools = await screen.findByRole("toolbar", { name: "Crop to the piece" });
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}{Enter}");
    await waitFor(() => expect(asset().crop!.x).toBeGreaterThan(before.x));
    expect(asset().cropByHand).toBe(true);
    expect(tools).not.toBeInTheDocument();

    // Escape leaves the frame as it was, and the viewer open.
    const kept = asset().crop!;
    await user.keyboard("c");
    await screen.findByRole("toolbar", { name: "Crop to the piece" });
    await user.keyboard("{ArrowDown}{Escape}");
    expect(asset().crop).toEqual(kept);
    expect(screen.queryByRole("toolbar", { name: "Crop to the piece" })).not.toBeInTheDocument();
    await bar();
  });

  it("goes back to the whole photo from the menu, and to the piece again", async () => {
    const ctx = withArt();
    const asset = () => ctx.engine.db.assets.find((a) => a.id === "art-1")!;
    act(() => useUiStore.getState().set({ group: "none", openGroup: null, libraryDomain: "both" }));
    window.location.hash = "#/";
    render(<App />);
    const user = userEvent.setup();
    const menu = async () => {
      await waitFor(() => expect(document.querySelector('[data-card="art-1"]')).not.toBeNull());
      fireEvent.contextMenu(document.querySelector<HTMLElement>('[data-card="art-1"]')!);
      return within(await screen.findByRole("menu"));
    };
    await user.click((await menu()).getByRole("menuitem", { name: "Show the whole photo" }));
    await waitFor(() => expect(asset().crop).toBeNull());
    expect(asset().cropByHand).toBe(true);
    await user.click((await menu()).getByRole("menuitem", { name: "Crop to the piece" }));
    await waitFor(() => expect(asset().crop).not.toBeNull());
  });
});
