import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";

describe("in-app update", () => {
  it("stays out of the way until an update is staged, then offers a restart", async () => {
    const ctx = installBrowserMocks();
    window.location.hash = "#/settings";
    const view = render(<App />);
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "Settings" });
    expect(screen.queryByRole("button", { name: "Update ready" })).not.toBeInTheDocument();
    view.unmount();

    // An update is staged: the top bar offers it, with what changed.
    ctx.update = { build: "20261130.120000.abc1234", enabled: true, ready: { build: "20261201.090000.def5678", notes: ["Faster scans", "A new Add dialog"], createdAt: "2026-12-01T09:00:00Z" } };
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "Update ready" }));
    const notes = await screen.findByRole("list", { name: "What's new" });
    expect(within(notes).getByText("Faster scans")).toBeInTheDocument();
    // Settings, About says the same and shows the running build.
    await user.click(within(screen.getByRole("navigation", { name: "Settings" })).getByRole("button", { name: "About" }));
    expect(await screen.findByText("An update is ready. It is applied when Archilog restarts.")).toBeInTheDocument();
    expect(screen.getByText("dev")).toBeInTheDocument();

    await user.click(screen.getAllByRole("button", { name: "Restart to update" })[0]!);
    await waitFor(() => expect(ctx.calls.some((c) => c.cmd === "restartToUpdate")).toBe(true));
  });
});
