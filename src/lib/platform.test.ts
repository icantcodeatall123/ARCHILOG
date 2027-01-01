import { afterEach, describe, expect, it, vi } from "vitest";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0";

/** The module as it is on a system: it looks at the user agent once, when it is loaded. */
async function on<T>(userAgent: string, load: () => Promise<T>): Promise<T> {
  vi.resetModules();
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  return load();
}

const ev = (p: Partial<KeyboardEvent>) => ({ getModifierState: () => false, ...p }) as KeyboardEvent;

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("on a Mac", () => {
  it("takes ⌘ where Windows takes Ctrl", async () => {
    const { command } = await on(MAC, () => import("./platform"));
    expect(command({ ctrlKey: false, metaKey: true })).toBe(true);
    expect(command({ ctrlKey: true, metaKey: false })).toBe(false);
  });

  it("keeps a shortcut in the words both systems read", async () => {
    const { comboFromEvent, isReserved } = await on(MAC, () => import("./shortcuts"));
    expect(comboFromEvent(ev({ key: "k", code: "KeyK", metaKey: true, shiftKey: true }))).toBe("Ctrl+Shift+K");
    expect(comboFromEvent(ev({ key: "k", code: "KeyK", ctrlKey: true }))).toBeNull();
    expect(isReserved("Ctrl+Q")).toBe(true);
  });

  it("shows a kept path with slashes", async () => {
    const { shownPath } = await on(MAC, () => import("./platform"));
    expect(shownPath("Kahn\\Salk")).toBe("Kahn/Salk");
  });

  it("reads images from the scheme itself", async () => {
    const { schemeBase } = await on(MAC, () => import("./platform"));
    expect(schemeBase("app")).toBe("app://localhost");
  });
});

describe("on Windows", () => {
  it("takes Ctrl, and a shortcut with the Windows key is none", async () => {
    const { comboFromEvent, isReserved } = await on(WINDOWS, () => import("./shortcuts"));
    expect(comboFromEvent(ev({ key: "k", code: "KeyK", ctrlKey: true }))).toBe("Ctrl+K");
    expect(comboFromEvent(ev({ key: "k", code: "KeyK", metaKey: true }))).toBeNull();
    expect(isReserved("Ctrl+Q")).toBe(false);
  });

  it("leaves paths as they are, and reads images from the host WebView2 gives the scheme", async () => {
    const { schemeBase, shownPath } = await on(WINDOWS, () => import("./platform"));
    expect(shownPath("Kahn\\Salk")).toBe("Kahn\\Salk");
    expect(schemeBase("app")).toBe("http://app.localhost");
  });
});
