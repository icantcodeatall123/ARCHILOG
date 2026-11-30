import "@fontsource-variable/inter";
import "@fontsource-variable/outfit";
import "./styles/app.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "./lib/platform";

async function boot() {
  if (!isTauri()) {
    // Browser mode: same command interface, backed by fixture data.
    const { installBrowserMocks } = await import("./mocks/browser");
    installBrowserMocks();
  }
  const { App } = await import("./app/App");
  const root = document.getElementById("root");
  if (!root) throw new Error("missing #root");
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void boot();
