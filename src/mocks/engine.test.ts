import { beforeEach, describe, expect, it } from "vitest";
import { api, IpcError } from "@/ipc";
import { installBrowserMocks } from "./browser";
import type { MockContext } from "./handlers";

let ctx: MockContext;

beforeEach(() => {
  ctx = installBrowserMocks();
});

describe("mock IPC adapter", () => {
  it("returns snips for element filters and full images otherwise", async () => {
    const snips = await api.search({ query: "element:beam" });
    expect(snips.snipsActive).toBe(true);
    expect(snips.kinds).toMatch(/^r+$/);
    const full = await api.search({ query: "element:beam", mode: "fullImages" });
    expect(full.kinds).toMatch(/^a+$/);
    expect(full.ids.length).toBe(snips.ids.length);
  });

  it("inherits building tags and architects", async () => {
    const r = await api.search({ query: "architect:zumthor material:stone" });
    const cards = await api.cards(r.kinds, r.ids);
    expect(cards.length).toBeGreaterThan(0);
    expect(cards.every((c) => c.building?.name === "Therme Vals")).toBe(true);
  });

  it("runs commands with undo and redo", async () => {
    const before = await api.search({ query: "is:favorite" });
    const id = (await api.search({ query: "" })).ids.find((x) => !before.ids.includes(x))!;
    await api.execute({ type: "setFavorite", assetIds: [id], favorite: true });
    expect((await api.search({ query: "is:favorite" })).ids).toContain(id);
    await api.undo();
    expect((await api.search({ query: "is:favorite" })).ids).not.toContain(id);
    await api.redo();
    expect((await api.search({ query: "is:favorite" })).ids).toContain(id);
  });

  it("reports query errors as typed errors", async () => {
    await expect(api.search({ query: "yaer:1990" })).rejects.toBeInstanceOf(IpcError);
    expect(await api.checkQuery("yaer:1990")).toMatchObject({ span: { start: 0, end: 4 } });
  });

  it("records calls for UI tests", async () => {
    await api.viewerItem("a-01");
    expect(ctx.calls.some((c) => c.cmd === "viewerItem")).toBe(true);
  });
});
