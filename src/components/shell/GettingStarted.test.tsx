import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";

describe("getting started", () => {
  it("opens once on first run, steps through, and remembers a skip", async () => {
    const ctx = installBrowserMocks();
    ctx.settings = { ...ctx.settings, tourDone: false };
    window.location.hash = "#/";
    render(<App />);
    const user = userEvent.setup();
    const dialog = await screen.findByRole("dialog", { name: "Getting started" });
    expect(within(dialog).getByText("Step 1 of 6")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(await within(dialog).findByText("Step 2 of 6")).toBeInTheDocument();
    // The rail jumps straight to a step; the keys shown are the action's own.
    await user.click(within(dialog).getByRole("button", { name: /Snip the details/ }));
    expect(await within(dialog).findByText("Draw snips")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Skip" }));
    await waitFor(() => expect(ctx.settings.tourDone).toBe(true));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Getting started" })).not.toBeInTheDocument());
  });
});
