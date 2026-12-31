import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { MockEngine } from "@/mocks/engine";
import { createFixtureDb } from "@/mocks/fixtures";
import { useUiStore } from "@/state/ui";

function start(hash: string, linked = true) {
  const ctx = installBrowserMocks({ engine: new MockEngine(createFixtureDb({ art: true })), claude: { keyEnds: linked ? "wxyz" : null, problem: null, offered: 0, appSeen: false } });
  // One photo in the Inbox, of nothing yet.
  const photo = ctx.engine.db.assets.find((a) => a.domain === "art")!;
  for (const a of ctx.engine.db.assets) if (!a.projectId && a.id !== photo.id) a.tagIds = ["t-stair"];
  Object.assign(photo, { projectId: null, tagIds: [] });
  window.location.hash = hash;
  render(<App />);
  return { ctx, photo: () => ctx.engine.db.assets.find((a) => a.id === photo.id)! };
}

afterEach(() => act(() => useUiStore.getState().set({ viewer: null, identifyAsk: null, settingsPage: "folders" })));

describe("identifying with the user's Claude", () => {
  it("leads to linking one first, and says when a key is wrong", async () => {
    const { ctx } = start("#/triage", false);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Identify with Claude" }));
    const key = await screen.findByLabelText("API key");
    await user.type(key, "nonsense{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("does not accept this key");
    await user.clear(key);
    await user.type(key, "sk-ant-api03-abcd{Enter}");
    expect(await screen.findByText("Linked with the key that ends in abcd")).toBeInTheDocument();
    expect(ctx.claude.keyEnds).toBe("abcd");
  });

  it("suggests a work in the Inbox, and U uses it", async () => {
    const { ctx, photo } = start("#/triage");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Identify with Claude" }));
    expect(await screen.findByText("Water Lilies")).toBeInTheDocument();
    expect(photo().projectId).toBeNull();
    await user.keyboard("u");
    await waitFor(() => expect(photo().projectId).not.toBeNull());
    expect(ctx.engine.db.projects.find((p) => p.id === photo().projectId)!.name).toBe("Water Lilies");
    expect(await screen.findByText(/Filed by Claude/)).toBeInTheDocument();
  });

  it("sets a wrong suggestion aside, and takes a filed one back", async () => {
    const { photo } = start("#/triage");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Identify with Claude" }));
    await user.click(await screen.findByRole("button", { name: "Not this work" }));
    await waitFor(() => expect(screen.queryByText("Water Lilies")).not.toBeInTheDocument());
    await user.click(await screen.findByRole("button", { name: "Identify with Claude" }));
    await user.click(await screen.findByRole("button", { name: "Use it" }));
    await screen.findByText(/Filed by Claude/);
    await user.click(screen.getByRole("button", { name: "Not this work" }));
    await waitFor(() => expect(photo().projectId).toBeNull());
  });

  it("queues for the Claude app and opens it, when only that is linked", async () => {
    const { ctx, photo } = start("#/triage", false);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Identify with Claude" }));
    await user.click(await screen.findByRole("switch", { name: "Let the Claude app reach Archilog" }));
    await user.click(await screen.findByRole("button", { name: "Add to Claude" }));
    expect(await screen.findByText("Your Claude app is connected")).toBeInTheDocument();
    act(() => void (window.location.hash = "#/triage"));
    await user.click(await screen.findByRole("button", { name: "Identify with Claude" }));
    expect(await screen.findByText("Waiting for your Claude app")).toBeInTheDocument();
    expect(photo().identification?.status).toBe("waiting");
    expect(ctx.calls.filter((c) => c.cmd === "askClaudeApp")).toHaveLength(1);
  });

  it("shows the cost before many images are sent", async () => {
    const { ctx } = start("#/");
    await screen.findByRole("heading", { name: /Library/ });
    act(() => useUiStore.getState().set({ identifyAsk: Array.from({ length: 250 }, (_, i) => `x${i}`) }));
    const dialog = await screen.findByRole("dialog", { name: "Identify 250 Images?" });
    expect(dialog).toHaveTextContent("about $7.50");
    await userEvent.setup().click(within(dialog).getByRole("button", { name: "Identify" }));
    await waitFor(() => expect(ctx.calls.some((c) => c.cmd === "identify" && (c.args as string[]).length === 250)).toBe(true));
  });
});
