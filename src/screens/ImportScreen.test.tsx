import { beforeEach, describe, expect, it } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { useUiStore } from "@/state/ui";

const pressed = () => screen.getAllByRole("button", { pressed: true }).map((b) => b.getAttribute("aria-label"));
const photo = (n: number) => screen.findByRole("button", { name: `DSCF${n}.JPG` });
const open = () => {
  window.location.hash = "#/import";
  render(<App />);
  return userEvent.setup();
};

describe("import photos", () => {
  beforeEach(() => act(() => useUiStore.getState().set({ settingsPage: "folders", libraryDomain: "both" })));

  it("moves what is selected to the side it belongs to", async () => {
    const ctx = installBrowserMocks();
    const user = open();
    await user.click(await photo(4138));
    await user.keyboard("{Shift>}");
    await user.click(await photo(4135));
    await user.keyboard("{/Shift}");
    expect(pressed()).toEqual(["DSCF4138.JPG", "DSCF4137.JPG", "DSCF4136.JPG", "DSCF4135.JPG"]);
    await user.click(await photo(4137));

    const bar = screen.getByRole("contentinfo");
    await user.click(within(bar).getByRole("radio", { name: "Art" }));
    expect(within(bar).getByText("C:\\Users\\demo\\Documents\\Art")).toBeInTheDocument();
    await user.click(within(bar).getByRole("button", { name: "Move 3 photos" }));
    await screen.findByText("3 photos imported");
    expect(ctx.calls.filter((c) => c.cmd === "importPhotos")).toEqual([{ cmd: "importPhotos", args: { ids: ["card-0", "card-2", "card-3"], domain: "art", takeOff: true } }]);
    // They left the card, and nothing is selected any more.
    await waitFor(() => expect(screen.queryByRole("button", { name: "DSCF4138.JPG" })).not.toBeInTheDocument());
    expect(within(bar).getByRole("button", { name: "Move" })).toBeDisabled();
  });

  it("remembers copy, and shows that copied photos are in the library", async () => {
    const ctx = installBrowserMocks();
    const user = open();
    await user.click(await photo(4138));
    await user.click(screen.getByRole("radio", { name: "Copy" }));
    await waitFor(() => expect(ctx.settings.importMoves).toBe(false));
    await user.click(await screen.findByRole("button", { name: "Copy 1 photo" }));
    expect(await screen.findByRole("button", { name: "DSCF4138.JPG, In library" })).toBeInTheDocument();
    expect(ctx.calls.find((c) => c.cmd === "importPhotos")?.args).toMatchObject({ takeOff: false });
  });

  it("selects everything new by day, by button and by key", async () => {
    installBrowserMocks();
    const user = open();
    await photo(4138);
    await user.click(screen.getByRole("checkbox", { name: /December 28, 2026/ }));
    expect(screen.getByRole("button", { name: "Move 23 photos" })).toBeEnabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Move" })).toBeDisabled();
    await user.keyboard("{Control>}a{/Control}");
    // The library has the other 3 of the 38.
    expect(screen.getByRole("button", { name: "Move 35 photos" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await user.click(screen.getByRole("button", { name: "Select all new" }));
    expect(screen.getByRole("button", { name: "Move 35 photos" })).toBeEnabled();
  });

  it("asks for a card, and shows one as soon as it is in", async () => {
    const ctx = installBrowserMocks();
    const [card] = ctx.cards.splice(0);
    open();
    expect(await screen.findByText("Put in a memory card")).toBeInTheDocument();
    ctx.cards.push(card!);
    expect(await screen.findByRole("radio", { name: "FUJI X-T5 (E:)" }, { timeout: 5000 })).toBeInTheDocument();
  }, 10_000);

  it("says what is on a card without photos it can show", async () => {
    const ctx = installBrowserMocks();
    ctx.cards[0] = { ...ctx.cards[0]!, photos: [], other: 12 };
    open();
    expect(await screen.findByText("No photos here")).toBeInTheDocument();
    expect(screen.getByText(/^12 files here can't be shown/)).toBeInTheDocument();
  });
});

describe("names of imported files", () => {
  const openNames = async () => {
    act(() => useUiStore.getState().set({ settingsPage: "new" }));
    window.location.hash = "#/settings";
    render(<App />);
    await screen.findByLabelText("File name for art");
    return userEvent.setup();
  };

  it("saves a pattern when the field is left, and shows what it makes", async () => {
    const ctx = installBrowserMocks();
    const user = await openNames();
    const file = screen.getByLabelText("File name for art");
    await user.clear(file);
    await user.type(file, "{{title}");
    // A part goes in where the cursor is, and pressing it doesn't save half a pattern.
    // The first one belongs to the patterns for architecture.
    await user.click(screen.getAllByRole("button", { name: "Insert {year}" })[1]!);
    expect(file).toHaveValue("{title}{year}");
    expect(ctx.settings.artFilePattern).toBe("{artist} - {title} ({year})");
    expect(await screen.findByText("The Starry Night1889.jpg")).toBeInTheDocument();
    await user.tab();
    await waitFor(() => expect(ctx.settings.artFilePattern).toBe("{title}{year}"));
    expect(ctx.settings.architectureFilePattern).toBe("{architect} - {title} ({year})");

    await user.click(screen.getByRole("button", { name: "Use the usual names" }));
    await waitFor(() => expect(ctx.settings.artFilePattern).toBe("{artist} - {title} ({year})"));
  });

  it("doesn't save a pattern that can't be used", async () => {
    const ctx = installBrowserMocks();
    const user = await openNames();
    const folder = screen.getByLabelText("Folder for each work of art");
    await user.clear(folder);
    await user.type(folder, "{{artst}{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("There is no {artst}");
    expect(folder).toBeInvalid();
    expect(ctx.settings.artFolderPattern).toBe("{artist} - {title} ({year})");
    // Escape brings back the one that is in use.
    await user.click(folder);
    await user.keyboard("{Escape}");
    expect(folder).toHaveValue("{artist} - {title} ({year})");
  });

  it("goes by a pattern that was typed just before the button was pressed", async () => {
    const ctx = installBrowserMocks();
    const user = await openNames();
    const file = screen.getByLabelText("File name for architecture");
    await user.clear(file);
    await user.type(file, "{{title}");
    await user.click(screen.getByRole("button", { name: "Rename photos imported before" }));
    await screen.findByText(/^12 /);
    const order = ctx.calls.map((c) => c.cmd).filter((c) => c === "setSettings" || c === "fileImported");
    expect(order).toEqual(["setSettings", "fileImported"]);
    expect(ctx.settings.architectureFilePattern).toBe("{title}");
  });

  it("asks for nothing when files keep their names", async () => {
    const ctx = installBrowserMocks();
    const user = await openNames();
    await user.click(screen.getByRole("switch", { name: "Name files by their work" }));
    await waitFor(() => expect(ctx.settings.fileByWork).toBe(false));
    expect(screen.queryByLabelText("File name for art")).not.toBeInTheDocument();
  });
});
