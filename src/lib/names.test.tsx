import { describe, expect, it } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { useUiStore } from "@/state/ui";
import { cardName, generatedName, itemName } from "./names";

describe("names", () => {
  it("names a picture after what it shows and where, never after its file", () => {
    expect(generatedName(["Arch", "Ceiling"], "Union Station")).toBe("Arch and Ceiling, Union Station");
    expect(generatedName(["Vault"], null)).toBe("Vault");
    expect(generatedName([], "Salk Institute")).toBe("Salk Institute");
    expect(generatedName([], null)).toBe("Untitled");
    // A title wins; an empty one does not.
    expect(itemName({ title: "The great hall", subjects: ["Arch"], buildings: [] })).toBe("The great hall");
    expect(itemName({ title: "  ", subjects: ["Arch"], buildings: [] })).toBe("Arch");
    // A snip is named by what it marks, even on a titled photo, and says so when untagged.
    expect(cardName({ kind: "r", title: "The great hall", subjects: ["Beam"], building: { id: "b", name: "Therme Vals" } })).toBe("Beam, Therme Vals");
    expect(cardName({ kind: "r", title: null, subjects: [], building: null })).toBe("Untagged snip");
    expect(cardName({ kind: "a", title: null, subjects: [], building: null })).toBe("Untitled");
  });

  it("shows the generated name in the viewer and lets it be renamed", async () => {
    const ctx = installBrowserMocks();
    window.location.hash = "#/";
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    const asset = ctx.engine.db.assets.find((a) => a.id === "a-01")!;
    act(() => useUiStore.getState().set({ viewer: { assetId: "a-01", regionId: null, from: "grid" }, infoOpen: true }));

    // Named after its tags and building; the file name is only in the location row.
    const generated = itemName(ctx.engine.viewerItem("a-01"));
    expect(generated).not.toContain(asset.fileName);
    // The name is the viewer's own; the panel beside it starts with the work, not a title.
    expect(await screen.findByRole("dialog", { name: generated })).toHaveTextContent(generated);
    expect(screen.queryByRole("heading", { name: generated })).toBeNull();
    expect(screen.queryByRole("heading", { name: asset.fileName })).toBeNull();

    // Renaming is editing: the pencil opens the editor.
    await user.click(screen.getByRole("button", { name: "Edit details" }));
    await user.click(await screen.findByRole("button", { name: "Rename" }));
    await user.type(screen.getByRole("textbox", { name: "Title" }), "North colonnade{Enter}");
    await waitFor(() => expect(asset.title).toBe("North colonnade"));
    expect(await screen.findByRole("heading", { name: "North colonnade" })).toBeInTheDocument();

    // Clearing the title goes back to the generated name.
    await user.click(screen.getByRole("button", { name: "Rename" }));
    await user.clear(screen.getByRole("textbox", { name: "Title" }));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(asset.title ?? "").toBe(""));
    expect(await screen.findByRole("heading", { name: generated })).toBeInTheDocument();
  });
});
