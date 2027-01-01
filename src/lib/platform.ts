/** True inside the Tauri WebView. False in browser mode (mock IPC) and in tests. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window && !("__ARCHILOG_MOCK__" in window);
}

export const isMac = typeof navigator !== "undefined" && navigator.userAgent.includes("Macintosh");

type Keys = { ctrlKey: boolean; metaKey: boolean };

/** The key that commands are given with is down: ⌘ on a Mac, where Ctrl+click is the right click; else Ctrl. */
export const command = (e: Keys) => (isMac ? e.metaKey : e.ctrlKey);

/** Ctrl or ⌘ is down, so this is not a single-key shortcut. */
export const modified = (e: Keys) => e.ctrlKey || e.metaKey;

/** A path as the library keeps it, with the separators this system shows (D-176). */
export const shownPath = (kept: string) => (isMac ? kept.replaceAll("\\", "/") : kept);

/** A scheme of the app: WebView2 serves it as a host of its own, WebKit under its name. */
export const schemeBase = (scheme: string) => (navigator.userAgent.includes("Windows") ? `http://${scheme}.localhost` : `${scheme}://localhost`);
