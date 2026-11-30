import { describe, expect, it } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { useUiStore } from "@/state/ui";

describe("settings", () => {
  it("saves appearance and keeps other settings", async () => {
    const ctx = installBrowserMocks();
    ctx.settings = { ...ctx.settings, pinnedTags: ["t-keep"] };
    window.location.hash = "#/settings";
    render(<App />);
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "Appearance" });
    await user.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    await waitFor(() => expect(ctx.settings.theme).toBe("dark"), { timeout: 2000 });
    // A partial change must not reset the rest.
    expect(ctx.settings.pinnedTags).toEqual(["t-keep"]);
    act(() => useUiStore.getState().set({ theme: "light" }));
  });

  it("changes a shortcut and the new keys work", async () => {
    const ctx = installBrowserMocks();
    window.location.hash = "#/settings";
    render(<App />);
    const user = userEvent.setup();
    const section = await screen.findByRole("region", { name: "Keyboard" });
    const row = within(section).getByText("Command palette").closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Change keys for Command palette" }));
    await user.keyboard("{Control>}{Shift>}p{/Shift}{/Control}");
    await waitFor(() => expect(ctx.settings.shortcuts).toMatchObject({ palette: "Ctrl+Shift+P" }));
    await user.keyboard("{Control>}{Shift>}p{/Shift}{/Control}");
    await waitFor(() => expect(useUiStore.getState().paletteOpen).toBe(true));
    act(() => useUiStore.getState().set({ paletteOpen: false }));
  });

  it("refuses a combo already in use", async () => {
    installBrowserMocks();
    window.location.hash = "#/settings";
    render(<App />);
    const user = userEvent.setup();
    const section = await screen.findByRole("region", { name: "Keyboard" });
    const row = within(section).getByText("Command palette").closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Change keys for Command palette" }));
    await user.keyboard("{Control>}z{/Control}");
    expect(await within(row).findByText("Ctrl+Z is already used for Undo.")).toBeInTheDocument();
  });
});
