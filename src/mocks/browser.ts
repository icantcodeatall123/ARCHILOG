import { mockCommands } from "@/ipc/bindings";
import { createMockHandlers } from "./handlers";

declare global {
  interface Window {
    __ARCHILOG_MOCK__?: true;
  }
}

/** Browser mode: install the mock IPC adapter backed by fixture data. */
export function installBrowserMocks() {
  window.__ARCHILOG_MOCK__ = true;
  mockCommands(createMockHandlers());
}
