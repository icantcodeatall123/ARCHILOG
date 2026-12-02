import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { leadArchitects } from "./TeamEditor";

const c = (personId: string, role: string) => ({ personId, name: personId, role });

describe("team helpers", () => {
  it("names the lead architects, falling back to other architect roles", () => {
    expect(leadArchitects([c("p", "project_architect"), c("a", "architect")]).map((x) => x.personId)).toEqual(["a"]);
    expect(leadArchitects([c("l", "landscape_architect"), c("e", "structural_engineer")]).map((x) => x.personId)).toEqual(["l"]);
  });
});

describe("project team editor", () => {
  it("adds a person with a role and saves the team in order", async () => {
    const ctx = installBrowserMocks();
    window.location.hash = `#/browse?q=${encodeURIComponent('building:"Salk Institute"')}`;
    render(<App />);
    const user = userEvent.setup();
    // The library filtered to one work offers Edit work, which holds its team.
    await user.click(await screen.findByRole("button", { name: "Edit work" }));
    const work = await screen.findByRole("dialog", { name: "Edit Work" });
    await user.click(within(work).getByRole("button", { name: "Edit team" }));
    const dialog = await screen.findByRole("dialog", { name: "Project Team" });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Role for the next person" }), "lighting_designer");
    await user.type(within(dialog).getByRole("combobox", { name: "Add a person or firm" }), "Tadao{Enter}");
    expect(within(dialog).getByRole("combobox", { name: "Role of Tadao Ando" })).toHaveValue("lighting_designer");

    // Move the new member above the client, then save.
    await user.click(within(dialog).getByRole("button", { name: "Move Tadao Ando up" }));
    await user.click(within(dialog).getByRole("button", { name: "Save team" }));

    await waitFor(() => {
      const credits = ctx.engine.db.projects.find((p) => p.id === "b-salk")?.credits;
      expect(credits?.map((x) => `${x.personId}:${x.role}`)).toEqual(["p-kahn:architect", "p-komendant:structural_engineer", "p-barragan:collaborator", "p-ando:lighting_designer", "p-salk:client"]);
    });
    window.location.hash = "";
  });
});
