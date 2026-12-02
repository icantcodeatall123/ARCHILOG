import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";

describe("collections", () => {
  it("saves a search as a smart collection and reopens it", async () => {
    const ctx = installBrowserMocks();
    window.location.hash = `#/browse?q=${encodeURIComponent('element:"Beam"')}&title=Beam`;
    render(<App />);
    await screen.findByRole("grid");
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Save search as collection" }));
    const dialog = await screen.findByRole("dialog", { name: "Save Search as Collection" });
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("Beam");
    await user.clear(name);
    await user.type(name, "Every beam");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    await waitFor(() => expect(window.location.hash).toMatch(/#\/collection\//));
    const saved = ctx.engine.db.collections.find((c) => c.name === "Every beam");
    expect(saved).toMatchObject({ kind: "smart", query: 'element:"Beam"' });
    expect(await screen.findByRole("heading", { level: 1, name: /every beam/i })).toBeInTheDocument();

    // Reopen from the collections page.
    window.location.hash = "#/collections";
    await user.click(await screen.findByRole("button", { name: /every beam/i }));
    await waitFor(() => expect(window.location.hash).toBe(`#/collection/${saved!.id}`));
    expect((await screen.findAllByText('element:"Beam"')).length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { level: 1, name: /every beam/i })).toBeInTheDocument();
  });

  it("keeps a manual collection's order and presents it", async () => {
    const ctx = installBrowserMocks();
    ctx.engine.db.collections[0]!.items.push({ id: "ci-2", assetId: "a-05", regionId: null, note: "Second" });
    window.location.hash = "#/collection/c-stairs";
    render(<App />);
    const user = userEvent.setup();
    expect(await screen.findByRole("heading", { level: 1, name: /stairs/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Arrange" }));
    await user.click((await screen.findAllByRole("button", { name: "Move down" }))[0]!);
    await waitFor(() => expect(ctx.engine.db.collections[0]!.items.map((i) => i.id)).toEqual(["ci-2", "ci-1"]));

    await user.click(screen.getByRole("button", { name: /present/i }));
    const show = await screen.findByRole("dialog", { name: /present/i });
    expect(within(show).getByText("1 / 2")).toBeInTheDocument();
    expect(within(show).getByText("Second")).toBeInTheDocument();
    await user.keyboard("{ArrowRight}");
    expect(within(show).getByText("2 / 2")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /present/i })).toBeNull());
  });
});
