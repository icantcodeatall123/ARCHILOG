import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { installBrowserMocks } from "@/mocks/browser";
import { App } from "./App";
import { strings } from "@/strings";

describe("App shell", () => {
  it("renders the placeholder shell in browser mode", () => {
    installBrowserMocks();
    render(<App />);
    expect(screen.getByText(strings.app.name)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: strings.shell.placeholderTitle })).toBeInTheDocument();
  });
});
