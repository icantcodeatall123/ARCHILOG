import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { useUiStore } from "@/state/ui";

vi.mock(import("./ImportScreen"), async (actual) => ({ ...(await actual()), chooseFolder: async () => "/Volumes/Refs" }));

afterEach(() => act(() => useUiStore.getState().set({ settingsPage: "folders" })));

describe("settings", () => {
  it("saves appearance and keeps other settings", async () => {
    const ctx = installBrowserMocks();
    ctx.settings = { ...ctx.settings, pinnedTags: ["t-keep"] };
    window.location.hash = "#/settings";
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Appearance" }));
    await screen.findByRole("heading", { name: "Appearance" });
    await user.click(screen.getByRole("radio", { name: "Dark" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    await waitFor(() => expect(ctx.settings.theme).toBe("dark"), { timeout: 2000 });
    // A partial change must not reset the rest.
    expect(ctx.settings.pinnedTags).toEqual(["t-keep"]);
    act(() => useUiStore.getState().set({ theme: "light" }));
  });

  it("points an offline folder to its new place", async () => {
    const ctx = installBrowserMocks({ root: { path: "D:\\Refs", status: "offline" } });
    window.location.hash = "#/settings";
    render(<App />);
    const user = userEvent.setup();
    const section = await screen.findByRole("region", { name: "Library Folders" });
    await user.click(await within(section).findByRole("button", { name: "Choose where D:\\Refs is now" }));
    await within(section).findByText("/Volumes/Refs");
    expect(ctx.calls.find((c) => c.cmd === "remapRoot")?.args).toEqual({ id: "root-1", path: "/Volumes/Refs" });
    expect(within(section).queryByRole("button", { name: /^Choose where/ })).toBeNull();
  });

  it("changes a shortcut and the new keys work", async () => {
    const ctx = installBrowserMocks();
    window.location.hash = "#/settings";
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Keyboard" }));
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
    await user.click(await screen.findByRole("button", { name: "Keyboard" }));
    const section = await screen.findByRole("region", { name: "Keyboard" });
    const row = within(section).getByText("Command palette").closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Change keys for Command palette" }));
    await user.keyboard("{Control>}z{/Control}");
    expect(await within(row).findByText("Ctrl+Z is already used for Undo")).toBeInTheDocument();
  });

  it("lists people and works that nothing points to, and deletes them", async () => {
    const ctx = installBrowserMocks();
    // A person left over from a lookup, credited on nothing; a work with no images.
    ctx.engine.db.people.push({ id: "p-stray", name: "R. Buckminster Fuller", sortName: "Fuller", kind: "person", birthYear: null, deathYear: null, country: null, professions: ["architect"] });
    ctx.engine.db.projects.push({ ...ctx.engine.db.projects[0]!, id: "b-stray", name: "Dymaxion House", credits: [] });
    window.location.hash = "#/settings";
    render(<App />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Unused People and Works" }));
    const section = await screen.findByRole("region", { name: "Unused People and Works" });
    // People credited on a work or an image are not listed.
    await within(section).findByText("R. Buckminster Fuller");
    expect(within(section).queryByText("Peter Zumthor")).toBeNull();
    expect(within(section).getByText("Dymaxion House")).toBeInTheDocument();

    await user.click(within(section).getByRole("button", { name: "Delete R. Buckminster Fuller" }));
    await waitFor(() => expect(ctx.engine.db.people.some((p) => p.id === "p-stray")).toBe(false));
    await user.click(await within(section).findByRole("button", { name: "Delete Dymaxion House" }));
    await waitFor(() => expect(ctx.engine.db.projects.some((p) => p.id === "b-stray")).toBe(false));
    expect(await within(section).findByText("Nothing is unused")).toBeInTheDocument();
    window.location.hash = "";
  });

  it("shows one section at a time", async () => {
    installBrowserMocks();
    window.location.hash = "#/settings";
    render(<App />);
    const user = userEvent.setup();
    await screen.findByRole("region", { name: "Library Folders" });
    expect(screen.queryByRole("region", { name: "Appearance" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Appearance" }));
    expect(await screen.findByRole("region", { name: "Appearance" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Library Folders" })).toBeNull();
    expect(screen.getByRole("button", { name: "Appearance" })).toHaveAttribute("aria-current", "page");
    window.location.hash = "";
  });
});
