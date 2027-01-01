import { afterEach, describe, expect, it } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { toast } from "sonner";
import type { JobProgress, PremiumDevice } from "@/ipc/types";
import { installBrowserMocks } from "@/mocks/browser";
import type { MockContext } from "@/mocks/handlers";
import { useUiStore } from "@/state/ui";

afterEach(() => act(() => useUiStore.getState().set({ settingsPage: "folders" })));

const computer = (id: string, name: string): PremiumDevice => ({ id, name, platform: "macos", linkedAt: 0, current: false });

async function open(partial?: Partial<MockContext>) {
  const ctx = installBrowserMocks(partial);
  act(() => useUiStore.getState().set({ settingsPage: "premium" }));
  window.location.hash = "#/settings";
  const view = render(<App />);
  const page = await screen.findByRole("region", { name: "Premium" });
  const calls = () => ctx.calls.map((c) => c.cmd).filter((c) => ["linkGoogle", "replaceDevice", "buyPremium"].includes(c));
  return { ctx, view, page, calls, user: userEvent.setup() };
}

describe("premium", () => {
  it("is bought in one go: the Google account, then the payment", async () => {
    const { page, calls, user } = await open();
    await user.click(await within(page).findByRole("button", { name: "Get premium" }));
    expect(await within(page).findByText("ada@example.com")).toBeInTheDocument();
    expect(await within(page).findByText("Yours")).toBeInTheDocument();
    expect(calls()).toEqual(["linkGoogle", "buyPremium"]);
  });

  it("is not sold again to an account that has it", async () => {
    const { page, calls, user } = await open({ premium: { available: true, email: null, premium: true, devices: [] } });
    await user.click(await within(page).findByRole("button", { name: "Get premium" }));
    await within(page).findByText("ada@example.com");
    expect(calls()).toEqual(["linkGoogle"]);
  });

  it("asks which computer to unlink when two are linked", async () => {
    const { page, calls, user } = await open({ otherDevices: [computer("a", "STUDIO"), computer("b", "Jacobs-MacBook-Pro")] });
    await user.click(await within(page).findByRole("button", { name: "Link Google account" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Unlink STUDIO" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await within(page).findByText("Jacobs-MacBook-Pro")).toBeInTheDocument();
    expect(within(page).queryByText("STUDIO")).toBeNull();
    expect(calls()).toEqual(["linkGoogle", "replaceDevice"]);
  });

  it("has no page in a build that can't sell it", async () => {
    installBrowserMocks({ premium: { available: false, email: null, premium: false, devices: [] } });
    act(() => useUiStore.getState().set({ settingsPage: "premium" }));
    window.location.hash = "#/settings";
    render(<App />);
    await screen.findByRole("region", { name: "Library Folders" });
    expect(screen.queryByRole("button", { name: "Premium" })).toBeNull();
  });

  it("opens what was locked", async () => {
    const { ctx, page, user } = await open({ sells: true });
    expect(await within(page).findByText("More than 500 images")).toBeInTheDocument();
    act(() => void (window.location.hash = "#/insights"));
    await screen.findByRole("heading", { name: "Insights and the Timeline" });
    expect(ctx.calls.some((c) => c.cmd === "libraryStats")).toBe(false);
    await user.click(screen.getByRole("button", { name: "Get premium" }));
    const settings = await screen.findByRole("region", { name: "Premium" });
    await user.click(await within(settings).findByRole("button", { name: "Get premium" }));
    await within(settings).findByText("Yours");
    expect(within(settings).queryByText("More than 500 images")).toBeNull();
    act(() => void (window.location.hash = "#/insights"));
    await waitFor(() => expect(ctx.calls.some((c) => c.cmd === "libraryStats")).toBe(true));
  });

  it("says once how many images were left out of a folder", async () => {
    const job = (id: string, leftOut: number): JobProgress => ({ id, kind: "scan", status: "done", label: "Scanning Travel", rootId: "r1", total: 900, done: 900, errors: 0, cloudOnly: 0, unsupported: 0, leftOut, filesPerSecond: 0, message: null });
    const first = await open({ sells: true, jobs: [job("j1", 400)] });
    await screen.findByText(/400 images were left out/);
    first.view.unmount();
    act(() => void toast.dismiss());
    await open({ sells: true, jobs: [job("j2", 400)] });
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByText(/left out/)).toBeNull();
  });
});
