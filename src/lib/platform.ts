/** True inside the Tauri WebView. False in browser mode (mock IPC) and in tests. */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window && !("__ARCHILOG_MOCK__" in window);
}
