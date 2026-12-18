import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { installBrowserMocks } from "@/mocks/browser";
import { useUiStore } from "@/state/ui";
import { App } from "./App";
import { strings } from "@/strings";

describe("App shell (browser mode)", () => {
  it("shows the library grid with results", async () => {
    installBrowserMocks();
    render(<App />);
    expect(await screen.findByRole("heading", { name: /Library/ })).toBeInTheDocument();
    const grid = await screen.findByRole("grid", { name: strings.shell.library });
    expect(grid).toBeInTheDocument();
    expect(await screen.findByText(/24 images/)).toBeInTheDocument();
  });

  it("opens the index menu and lists element values", async () => {
    installBrowserMocks();
    useUiStore.setState({ indexOpen: false });
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: strings.shell.index }));
    const menu = await screen.findByRole("menu", { name: "Elements" });
    // A grouped list: the group's line opens its values in the column beside (D-155).
    await user.click(await within(menu).findByRole("menuitem", { name: /^structure/i }));
    expect(await within(await screen.findByRole("menu", { name: "Structure" })).findByRole("menuitemcheckbox", { name: /^Beam/ })).toBeInTheDocument();
  });

  it("calls Show in Explorer for a card", async () => {
    // The images themselves, not covers to open first.
    useUiStore.getState().set({ group: "none", openGroup: null });
    const ctx = installBrowserMocks();
    ctx.engine.db.assets.forEach((a) => (a.status = "ok"));
    let revealed: string | null = null;
    // The mock adapter records commands; revealInExplorer is a real-app command, so add a handler.
    const { mockCommands } = await import("@/ipc/bindings");
    const { createMockHandlers } = await import("@/mocks/handlers");
    const { handlers } = createMockHandlers({ engine: ctx.engine, calls: ctx.calls });
    mockCommands({
      ...handlers,
      revealInExplorer: ({ assetId }) => {
        revealed = assetId;
        return { revealed: true, openedFolder: null, path: "D:\\x.jpg" };
      },
    });
    render(<App />);
    const user = userEvent.setup();
    const buttons = await screen.findAllByRole("button", { name: strings.grid.showInExplorer });
    await user.click(buttons[0]!);
    expect(revealed).not.toBeNull();
  });
});
