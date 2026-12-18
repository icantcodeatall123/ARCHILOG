import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { T } from "@/mocks/fixtures";
import { useUiStore } from "@/state/ui";
import { captionLines } from "@/components/grid/Card";
import { openEditor } from "./BulkEdit";

// These tests work on the images themselves: no covers in the way.
beforeEach(() => {
  act(() => useUiStore.getState().set({ group: "none", openGroup: null }));
});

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
    // It opens on the details to read, with nothing to change; the pencil opens the editor.
    expect(await panel.findByRole("button", { name: "Therme Vals" })).toBeInTheDocument();
    expect(panel.queryByRole("combobox")).toBeNull();
    await user.click(panel.getByRole("button", { name: "Edit details" }));
    // The image's work reads as a card (D-132): its kind heads it, then who it is by. The work
    // itself changes only in Edit work.
    expect(await panel.findByRole("heading", { name: "Building" })).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "Edit work" })).toBeInTheDocument();
    expect(panel.getByText("Architect")).toBeInTheDocument();
    expect(panel.queryByRole("combobox", { name: /^Kind of/ })).toBeNull();

    // A new work, made in the panel: a sculpture is by an artist unless the role is picked.
    await user.click(panel.getByRole("button", { name: "Change" }));
    await user.type(panel.getByRole("textbox", { name: "Find or create a work" }), "Tilted Arc{Enter}");
    await user.selectOptions(panel.getByRole("combobox", { name: "Kind" }), "sculpture");
    expect(panel.getByRole("combobox", { name: "Their role" })).toHaveValue("artist");
    await user.type(panel.getByRole("combobox", { name: "By" }), "Richard Serra");
    await user.click(panel.getByRole("button", { name: "Create and set" }));

    expect(await panel.findByRole("heading", { name: "Sculpture" })).toBeInTheDocument();
    expect(panel.getByText("Artist")).toBeInTheDocument();
    const work = ctx.engine.db.projects.find((p) => p.name === "Tilted Arc")!;
    expect(work.kind).toBe("sculpture");
    expect(ctx.engine.db.assets.find((a) => a.id === "a-01")!.projectId).toBe(work.id);
    // The kind is a filter, and the artist is found the way an architect is.
    expect(ctx.engine.search({ query: "kind:sculpture", mode: "fullImages" }).ids).toEqual(["a-01"]);
    expect(ctx.engine.search({ query: "artist:serra", mode: "fullImages" }).ids).toEqual(["a-01"]);

    // Any word can be a kind, set in Edit work.
    await user.click(panel.getByRole("button", { name: "Edit work" }));
    const dialog = within(await screen.findByRole("dialog", { name: /^edit work$/i }));
    await user.selectOptions(dialog.getByRole("combobox", { name: "Kind" }), "Something else…");
    await user.type(dialog.getByRole("textbox", { name: "What kind of work is it?" }), "Land Art{Enter}");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(ctx.engine.db.projects.find((p) => p.id === work.id)!.kind).toBe("land art"));
    expect(await panel.findByRole("heading", { name: /^land art$/i })).toBeInTheDocument();

    // A tag comes off with its own button.
    await user.click(panel.getByRole("button", { name: "Remove Exterior photo" }));
    await waitFor(() => expect(ctx.engine.db.assets.find((a) => a.id === "a-01")!.tagIds).not.toContain(T("media", "Photograph", "Exterior photo")));
  });
});

describe("where a work is", () => {
  it("picks the country from a list, and a US state from a list too", async () => {
    const ctx = installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    // Opened the way "Edit details" opens it: straight into the editor.
    act(() => useUiStore.getState().set({ viewer: { assetId: "a-01", regionId: null, from: "step" }, infoEditing: true }));
    const panel = within(await screen.findByRole("complementary", { name: "Details" }));
    await user.click(await panel.findByRole("button", { name: "Change" }));
    await user.type(panel.getByRole("textbox", { name: "Find or create a work" }), "Fly's Eye Dome{Enter}");

    // Elsewhere the state or region is free text; for the United States it is a list of states.
    expect(panel.getByRole("textbox", { name: "State or region" })).toBeInTheDocument();
    await user.selectOptions(panel.getByRole("combobox", { name: "Country" }), "United States");
    const state = panel.getByRole("combobox", { name: "State" });
    expect(within(state).getByRole("option", { name: "Arkansas" })).toBeInTheDocument();
    expect(within(state).getAllByRole("option").length).toBeGreaterThan(50);
    await user.selectOptions(state, "Arkansas");
    await user.type(panel.getByRole("textbox", { name: "City" }), "Bentonville");
    await user.click(panel.getByRole("button", { name: "Create and set" }));

    await waitFor(() => expect(ctx.engine.db.projects.some((p) => p.name === "Fly's Eye Dome")).toBe(true));
    const work = ctx.engine.db.projects.find((p) => p.name === "Fly's Eye Dome")!;
    expect([work.city, work.region, work.country]).toEqual(["Bentonville", "Arkansas", "United States"]);
    // The card under the image: the work, who it is by, then the city and state.
    const card = ctx.engine.cards("a", ["a-01"])[0]!;
    expect(captionLines(card)).toEqual(["Fly's Eye Dome", "", "Bentonville, Arkansas"]);

    // The card reads "City, State" (D-106); the year and place change in Edit work (D-132), where
    // another country drops the state.
    expect(await panel.findByText("Bentonville, Arkansas")).toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Edit work" }));
    const dialog = within(await screen.findByRole("dialog", { name: /^edit work$/i }));
    await user.type(dialog.getByRole("textbox", { name: "Year opened or finished" }), "1965");
    await user.selectOptions(dialog.getByRole("combobox", { name: "Country" }), "Canada");
    expect(dialog.getByRole("textbox", { name: "State or region" })).toHaveValue("");
    await user.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(ctx.engine.db.projects.find((p) => p.id === work.id)!.country).toBe("Canada"));
    expect(ctx.engine.db.projects.find((p) => p.id === work.id)).toMatchObject({ region: null, yearEnd: 1965 });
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
    // One work for both: it reads as its card, with Edit work.
    expect(await bulk.findByRole("button", { name: "Edit work" })).toBeInTheDocument();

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
  // Tags, the work and credits are changed in the panel, not here. The two exceptions asked for:
  // the title image (D-144) and removing from the library (D-150).
  it("opens and copies, and does not tag or set the work", async () => {
    installBrowserMocks();
    render(<App />);
    const cells = await within(await screen.findByRole("grid")).findAllByRole("gridcell");
    fireEvent.contextMenu(cells[0]!);
    const menu = within(await screen.findByRole("menu"));
    const labels = menu.getAllByRole("menuitem").map((m) => m.textContent ?? "");
    expect(labels.some((l) => l.startsWith("Edit details"))).toBe(true);
    for (const gone of ["Tag", "Set building", "Set work", "Add credit", "Add to collection"]) {
      expect(labels.some((l) => l.startsWith(gone))).toBe(false);
    }
    expect(labels.at(-1)).toBe("Remove from library");
  });
});
