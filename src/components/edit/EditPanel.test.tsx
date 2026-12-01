import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { T } from "@/mocks/fixtures";
import { useUiStore } from "@/state/ui";
import { openEditor } from "./BulkEdit";

afterEach(() => {
  act(() => useUiStore.getState().set({ viewer: null, bulkEdit: null, editSection: null, infoOpen: true, selection: new Set() }));
});

describe("the details panel", () => {
  it("files an image under a work that is not a building, by an artist", async () => {
    const ctx = installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    act(() => useUiStore.getState().set({ viewer: { assetId: "a-01", regionId: null, from: "step" } }));
    const panel = within(await screen.findByRole("complementary", { name: "Details" }));
    // The image's work is shown as it is, with its kind and who it is by.
    expect(await panel.findByRole("combobox", { name: "Kind of Therme Vals" })).toHaveValue("building");
    expect(panel.getByRole("combobox", { name: "Role of Peter Zumthor" })).toHaveValue("architect");

    // A new work, made in the panel: a sculpture is by an artist unless the role is picked.
    await user.click(panel.getByRole("button", { name: "Change" }));
    await user.type(panel.getByRole("textbox", { name: "Find or create a work" }), "Tilted Arc{Enter}");
    await user.selectOptions(panel.getByRole("combobox", { name: "Kind" }), "sculpture");
    expect(panel.getByRole("combobox", { name: "Their role" })).toHaveValue("artist");
    await user.type(panel.getByRole("combobox", { name: "By" }), "Richard Serra");
    await user.click(panel.getByRole("button", { name: "Create and set" }));

    expect(await panel.findByRole("combobox", { name: "Kind of Tilted Arc" })).toHaveValue("sculpture");
    expect(panel.getByRole("combobox", { name: "Role of Richard Serra" })).toHaveValue("artist");
    const work = ctx.engine.db.projects.find((p) => p.name === "Tilted Arc")!;
    expect(work.kind).toBe("sculpture");
    expect(ctx.engine.db.assets.find((a) => a.id === "a-01")!.projectId).toBe(work.id);
    // The kind is a filter, and the artist is found the way an architect is.
    expect(ctx.engine.search({ query: "kind:sculpture", mode: "fullImages" }).ids).toEqual(["a-01"]);
    expect(ctx.engine.search({ query: "artist:serra", mode: "fullImages" }).ids).toEqual(["a-01"]);

    // Any word can be a kind.
    await user.selectOptions(panel.getByRole("combobox", { name: "Kind of Tilted Arc" }), "Something else…");
    await user.type(panel.getByRole("textbox", { name: "What kind of work is it?" }), "Land Art{Enter}");
    await waitFor(() => expect(ctx.engine.db.projects.find((p) => p.id === work.id)!.kind).toBe("land art"));
    expect(await panel.findByRole("combobox", { name: "Kind of Tilted Arc" })).toHaveValue("land art");

    // A tag comes off with its own button.
    await user.click(panel.getByRole("button", { name: "Remove Exterior photo" }));
    await waitFor(() => expect(ctx.engine.db.assets.find((a) => a.id === "a-01")!.tagIds).not.toContain(T("media", "Photograph", "Exterior photo")));
  });
});

describe("bulk edit", () => {
  it("shows what a selection carries and changes all of it together", async () => {
    const ctx = installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    act(() => openEditor(["a-01", "a-02"], "tags"));
    const bulk = within(await screen.findByRole("dialog", { name: "Editing 2 images" }));
    // Two different works: either can be set for both.
    expect(await bulk.findByText("2 different works")).toBeInTheDocument();
    // a-01 is an exterior photo, a-02 an interior photo: each is on one of the two.
    expect(await bulk.findByRole("checkbox", { name: "Exterior photo" })).toHaveAttribute("data-state", "indeterminate");
    await user.type(bulk.getByRole("combobox", { name: "Find or create a tag" }), "beam{Enter}");
    const beam = T("elements", "Structure", "Beam");
    await waitFor(() => expect(ctx.engine.db.assets.filter((a) => ["a-01", "a-02"].includes(a.id) && a.tagIds.includes(beam))).toHaveLength(2));

    await user.click(bulk.getByRole("button", { name: "Set Kolumba for all" }));
    await waitFor(() => expect(ctx.engine.db.assets.filter((a) => ["a-01", "a-02"].includes(a.id)).map((a) => a.projectId)).toEqual(["b-kolumba", "b-kolumba"]));
    expect(await bulk.findByRole("combobox", { name: "Kind of Kolumba" })).toBeInTheDocument();

    // An image taken out of the wall is left alone.
    const tiles = bulk.getAllByRole("button", { pressed: true }).filter((b) => b.getAttribute("aria-label")?.startsWith("Include "));
    expect(tiles).toHaveLength(2);
    await user.click(tiles[1]!);
    expect(await bulk.findByText("1 of 2 included")).toBeInTheDocument();
    await user.click(await bulk.findByRole("button", { name: "Remove the work" }));
    await waitFor(() => expect(ctx.engine.db.assets.find((a) => a.id === "a-01")!.projectId).toBeNull());
    expect(ctx.engine.db.assets.find((a) => a.id === "a-02")!.projectId).toBe("b-kolumba");
  });
});

describe("the right-click menu", () => {
  it("opens and copies, and changes nothing", async () => {
    installBrowserMocks();
    render(<App />);
    const cells = await within(await screen.findByRole("grid")).findAllByRole("gridcell");
    fireEvent.contextMenu(cells[0]!);
    const menu = within(await screen.findByRole("menu"));
    const labels = menu.getAllByRole("menuitem").map((m) => m.textContent ?? "");
    expect(labels.some((l) => l.startsWith("Edit details"))).toBe(true);
    for (const gone of ["Tag", "Set building", "Set work", "Add credit", "Add to collection", "Remove from library"]) {
      expect(labels.some((l) => l.startsWith(gone))).toBe(false);
    }
  });
});
