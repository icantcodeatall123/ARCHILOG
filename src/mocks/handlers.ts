import type { MockCommandHandlers } from "@/ipc/bindings";

/** Mock command handlers with the same interface as the real bindings. */
export function createMockHandlers(): Partial<MockCommandHandlers> {
  return {
    appInfo: () => ({
      name: "Archilog",
      version: "0.1.0",
      dataDir: "C:\\Users\\demo\\AppData\\Roaming\\Archilog",
      cacheDir: "C:\\Users\\demo\\AppData\\Local\\Archilog\\cache",
    }),
    appReady: () => undefined,
  };
}
