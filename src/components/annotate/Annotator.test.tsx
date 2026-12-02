import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { T } from "@/mocks/fixtures";
import { useUiStore } from "@/state/ui";

// The annotate layer maps client coordinates through its bounding box: give it a size.
const BOX = { left: 0, top: 0, width: 1000, height: 750, right: 1000, bottom: 750, x: 0, y: 0, toJSON: () => ({}) };

function openViewer(assetId: string, annotate = false) {
  act(() => useUiStore.getState().set({ viewer: { assetId, regionId: null, from: "step" }, annotate, overlayOn: false }));
}

function drag(el: Element, from: [number, number], to: [number, number]) {
  fireEvent.pointerDown(el, { clientX: from[0], clientY: from[1], button: 0, buttons: 1, pointerId: 1 });
  fireEvent.pointerMove(el, { clientX: (from[0] + to[0]) / 2, clientY: (from[1] + to[1]) / 2, buttons: 1, pointerId: 1 });
  fireEvent.pointerMove(el, { clientX: to[0], clientY: to[1], buttons: 1, pointerId: 1 });
  fireEvent.pointerUp(el, { clientX: to[0], clientY: to[1], buttons: 0, pointerId: 1 });
}

describe("annotate mode", () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(BOX as DOMRect);
    // These tests are about drawing: the details panel beside the image is left closed.
    useUiStore.getState().set({ infoOpen: false });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    act(() => useUiStore.getState().set({ viewer: null, annotate: false, overlayOn: false, infoOpen: true }));
  });

  it("draws a box, tags it, then moves, duplicates, and deletes it", async () => {
    const ctx = installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    const boxes = () => ctx.engine.db.regions.filter((r) => r.assetId === "a-01");
    const before = boxes().length;

    openViewer("a-01");
    await screen.findByRole("button", { name: "Draw snips" });
    await user.keyboard("a");
    const layer = await screen.findByTestId("annotator");

    // Draw: the box is created and the element popover opens.
    drag(layer, [100, 300], [300, 600]);
    await waitFor(() => expect(boxes()).toHaveLength(before + 1));
    const created = boxes().at(-1)!;
    expect(created.rect.x).toBeCloseTo(0.1, 3);
    expect(created.rect.y).toBeCloseTo(0.4, 3);
    expect(created.rect.w).toBeCloseTo(0.2, 3);
    const popover = await screen.findByRole("dialog", { name: "Tag this snip" });
    await user.type(within(popover).getByRole("combobox"), "door{Enter}");
    const door = T("elements", "Openings", "Door");
    await waitFor(() => expect(created.tagIds).toContain(door));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Tag this snip" })).toBeNull());

    // Move it by dragging inside it (it stays selected after drawing).
    drag(layer, [200, 450], [300, 450]);
    await waitFor(() => expect(created.rect.x).toBeCloseTo(0.2, 3));

    // A burst of nudges is saved once, after a short pause.
    const updates = () => ctx.calls.filter((c) => c.cmd === "execute" && (c.args as { type: string }).type === "updateRegion").length;
    const before2 = updates();
    await user.keyboard("{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowDown}{/Shift}");
    expect(updates()).toBe(before2);
    await waitFor(() => expect(created.rect.x).toBeGreaterThan(0.2), { timeout: 1500 });
    expect(updates()).toBe(before2 + 1);

    // Duplicate, then delete the copy.
    await user.keyboard("{Control>}d{/Control}");
    await waitFor(() => expect(boxes()).toHaveLength(before + 2));
    await user.keyboard("{Delete}");
    await waitFor(() => expect(boxes()).toHaveLength(before + 1));

    // The next box preselects the last element: Enter applies it.
    drag(layer, [600, 100], [800, 300]);
    await waitFor(() => expect(boxes()).toHaveLength(before + 2));
    const second = await screen.findByRole("dialog", { name: "Tag this snip" });
    expect(within(second).getAllByRole("option")[0]).toHaveTextContent("Door");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(boxes().at(-1)!.tagIds).toContain(door));

    // Esc clears the selection, a second Esc leaves annotate mode.
    await user.keyboard("{Escape}{Escape}");
    await waitFor(() => expect(screen.queryByTestId("annotator")).toBeNull());
  });

  it("stays light with 300 boxes: one outline each, labels and handles only where needed", async () => {
    const ctx = installBrowserMocks();
    for (let i = 0; i < 300; i++) {
      const col = i % 20;
      const row = Math.floor(i / 20);
      ctx.engine.db.regions.push({ id: `perf-${i}`, assetId: "a-02", rect: { x: col * 0.05, y: row * 0.066, w: 0.04, h: 0.05 }, tagIds: [], label: `Box ${i}`, note: null, zIndex: 100 + i, version: 1, needsReview: false });
    }
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    const t0 = performance.now();
    openViewer("a-02", true);
    const layer = await screen.findByTestId("annotator");
    await waitFor(() => expect(Number(layer.dataset.boxCount)).toBeGreaterThanOrEqual(300));
    const renderMs = performance.now() - t0;
    expect(layer.querySelectorAll("rect[data-box]").length).toBeGreaterThanOrEqual(300);
    expect(layer.querySelectorAll("[data-box-label]").length).toBeLessThanOrEqual(2);
    expect(layer.querySelectorAll("div[data-handle]")).toHaveLength(0);

    // Hover hit-testing across 300 boxes.
    const h0 = performance.now();
    for (let i = 0; i < 200; i++) fireEvent.pointerMove(layer, { clientX: (i * 37) % 1000, clientY: (i * 53) % 750, buttons: 0 });
    const hoverMs = performance.now() - h0;

    await user.keyboard("{Tab}");
    // Corners always; edge handles only when the box is large enough on screen.
    expect(layer.querySelectorAll("div[data-handle]").length).toBeGreaterThanOrEqual(4);
    // Generous bounds for jsdom; the real check is the profile in docs/PROGRESS.md.
    expect(renderMs).toBeLessThan(3000);
    expect(hoverMs).toBeLessThan(2000);
  });
});

describe("draw bar", () => {
  it("has a button for every command, its key shown on hover, that does what the key does", async () => {
    const ctx = installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    const snips = () => ctx.engine.db.regions.filter((r) => r.assetId === "a-01");
    const before = snips().length;

    openViewer("a-01");
    await user.click(await screen.findByRole("button", { name: "Draw snips" }));
    // The button says what it does; its key shows on hover. Commands on a snip wait for one to be selected.
    const bar = within(await screen.findByRole("toolbar", { name: "Draw snips" }));
    const tag = bar.getByRole("button", { name: "Tag" });
    const del = bar.getByRole("button", { name: "Delete" });
    const dup = bar.getByRole("button", { name: "Duplicate" });
    expect(tag).toHaveAttribute("aria-keyshortcuts", "Enter");
    expect(tag).toHaveTextContent(/^Tag$/);
    expect(tag).toHaveAttribute("aria-disabled", "true");
    expect(del).toHaveAttribute("aria-disabled", "true");
    await user.hover(del);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(/Select a snip first.*Del/);
    await user.unhover(del);

    await user.keyboard("{Tab}");
    await waitFor(() => expect(del).not.toHaveAttribute("aria-disabled"));
    await user.hover(del);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(/Delete.*Del/);
    await user.unhover(del);
    await user.click(dup);
    await waitFor(() => expect(snips()).toHaveLength(before + 1));
    await user.click(del);
    await waitFor(() => expect(snips()).toHaveLength(before));

    // Tag opens the tag pop-up for the selected snip.
    await user.keyboard("{Tab}");
    await waitFor(() => expect(tag).not.toHaveAttribute("aria-disabled"));
    await user.click(tag);
    expect(await screen.findByRole("dialog", { name: "Tag this snip" })).toBeInTheDocument();
    await user.keyboard("{Escape}");

    // Pan is a switch; Done leaves draw mode and takes the bar with it.
    const pan = bar.getByRole("button", { name: "Pan" });
    await user.click(pan);
    expect(pan).toHaveAttribute("aria-pressed", "true");
    await user.click(bar.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Draw snips" })).toBeNull());
  });
});

describe("box overlay", () => {
  it("toggles with O in the viewer", async () => {
    // The details panel lists the snips by name too: closed here, so only the overlay is counted.
    useUiStore.getState().set({ viewer: null, infoOpen: false });
    installBrowserMocks();
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();
    openViewer("a-01");
    await screen.findByRole("button", { name: "Draw snips" });
    expect(screen.queryByRole("button", { name: "Beam" })).toBeNull();
    await user.keyboard("o");
    expect(await screen.findByRole("button", { name: "Beam" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Snips" })).toHaveAttribute("aria-pressed", "true");
    await user.keyboard("o");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Beam" })).toBeNull());
    act(() => useUiStore.getState().set({ viewer: null, infoOpen: true }));
  });
});
