import { describe, expect, it } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { useUiStore } from "@/state/ui";
import { openAdd } from "./AddDialog";

describe("add to the library", () => {
  it("previews what is staged, files it under a building and a tag, and adds only what is new", async () => {
    const ctx = installBrowserMocks();
    window.location.hash = "#/";
    render(<App />);
    const user = userEvent.setup();
    await screen.findByRole("heading", { name: "Library" });

    // The top bar button opens it empty: nothing to add yet.
    await user.click(screen.getByRole("button", { name: "Add" }));
    const dialog = await screen.findByRole("dialog", { name: "Add to the Library" });
    expect(within(dialog).getByRole("button", { name: "Nothing to add yet" })).toBeDisabled();

    // A drop (or the file dialogs) stages paths: a new folder, one already in the library,
    // two photos from one folder, and a file that is not an image.
    act(() => openAdd(["D:\\Photos\\Kahn", "D:\\Refs", "C:\\Downloads\\salk-01.jpg", "C:\\Downloads\\salk-02.jpg", "C:\\Downloads\\notes.txt"]));
    const list = await within(dialog).findByRole("list", { name: "To add" });
    expect(within(list).getByText("Kahn")).toBeInTheDocument();
    expect(within(list).getByText("248 images")).toBeInTheDocument();
    expect(within(list).getByText("2 photos from Downloads")).toBeInTheDocument();
    expect(within(list).getByText("Already in the library (D:\\Refs)")).toBeInTheDocument();
    expect(within(dialog).getByText("1 file is not an image type Archilog reads")).toBeInTheDocument();

    // File everything under a building and a tag.
    await user.type(within(dialog).getByRole("combobox", { name: "Work" }), "salk{Enter}");
    expect(within(dialog).getByRole("button", { name: "Remove Salk Institute" })).toBeInTheDocument();
    await user.type(within(dialog).getByRole("combobox", { name: "Tags" }), "concrete{Enter}");

    await user.click(within(dialog).getByRole("radio", { name: "Art" }));

    // Removing a staged row takes it out of what is added.
    await user.click(within(list).getByRole("button", { name: "Remove 2 photos from Downloads" }));
    await waitFor(() => expect(within(dialog).queryByText("2 photos from Downloads")).not.toBeInTheDocument());
    act(() => openAdd(["C:\\Downloads\\salk-01.jpg"]));
    await within(dialog).findByText("1 photo from Downloads");

    await user.click(within(dialog).getByRole("button", { name: "Add and file 1 folder and 1 photo" }));
    await waitFor(() => expect(useUiStore.getState().add).toBeNull());
    const call = ctx.calls.find((c) => c.cmd === "intakeAdd")!.args as { folders: string[]; files: string[]; filing: { projectId: string | null; tagIds: string[]; domain: string } };
    expect(call.folders).toEqual(["D:\\Photos\\Kahn"]);
    expect(call.files).toEqual(["C:\\Downloads\\salk-01.jpg"]);
    expect(call.filing.projectId).toBe("b-salk");
    expect(call.filing.tagIds).toHaveLength(1);
    expect(call.filing.domain).toBe("art");
    expect(await screen.findByText("Adding 1 folder and 1 photo")).toBeInTheDocument();
  });
});
