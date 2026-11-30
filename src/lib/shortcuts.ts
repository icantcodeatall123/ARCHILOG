// The keyboard map. Labels and defaults live here; Settings can override keys per action.
export type ShortcutGroup = "General" | "Grid" | "Viewer" | "Annotate";

export type Shortcut = { id: string; keys: string; label: string; group: ShortcutGroup };

export const SHORTCUTS: Shortcut[] = [
  { id: "palette", keys: "Ctrl+K", label: "Command palette", group: "General" },
  { id: "search", keys: "/", label: "Search", group: "General" },
  { id: "search2", keys: "Ctrl+F", label: "Search", group: "General" },
  { id: "goLibrary", keys: "Ctrl+1", label: "Library", group: "General" },
  { id: "goIndex", keys: "Ctrl+2", label: "Index", group: "General" },
  { id: "goInbox", keys: "Ctrl+3", label: "Inbox", group: "General" },
  { id: "goCollections", keys: "Ctrl+4", label: "Collections", group: "General" },
  { id: "goFavorites", keys: "Ctrl+5", label: "Favorites", group: "General" },
  { id: "goMissing", keys: "Ctrl+6", label: "Missing", group: "General" },
  { id: "undo", keys: "Ctrl+Z", label: "Undo", group: "General" },
  { id: "redo", keys: "Ctrl+Y", label: "Redo", group: "General" },
  { id: "redo2", keys: "Ctrl+Shift+Z", label: "Redo", group: "General" },
  { id: "settings", keys: "Ctrl+,", label: "Settings", group: "General" },
  { id: "sheet", keys: "Ctrl+/", label: "Keyboard shortcuts", group: "General" },
  { id: "open", keys: "Enter", label: "Open in the viewer", group: "Grid" },
  { id: "close", keys: "Esc", label: "Close or go back", group: "Grid" },
  { id: "move", keys: "Arrows", label: "Move in the grid", group: "Grid" },
  { id: "quickLook", keys: "Space", label: "Quick look", group: "Grid" },
  { id: "reveal", keys: "E", label: "Show in Explorer", group: "Grid" },
  { id: "openDefault", keys: "Ctrl+Enter", label: "Open with default app", group: "Grid" },
  { id: "copyImage", keys: "Ctrl+C", label: "Copy image or snip", group: "Grid" },
  { id: "copyPath", keys: "Ctrl+Shift+C", label: "Copy file path", group: "Grid" },
  { id: "selectAll", keys: "Ctrl+A", label: "Select all", group: "Grid" },
  { id: "tag", keys: "T", label: "Tag", group: "Grid" },
  { id: "building", keys: "B", label: "Set building", group: "Grid" },
  { id: "favorite", keys: "F", label: "Favorite", group: "Grid" },
  { id: "info", keys: "I", label: "Info panel", group: "Viewer" },
  { id: "overlay", keys: "O", label: "Box overlay", group: "Viewer" },
  { id: "annotate", keys: "A", label: "Annotate mode", group: "Viewer" },
  { id: "prevNext", keys: "← →", label: "Previous and next", group: "Viewer" },
  { id: "fit", keys: "0", label: "Fit", group: "Viewer" },
  { id: "actual", keys: "1", label: "100%", group: "Viewer" },
  { id: "zoom", keys: "+ -", label: "Zoom in and out", group: "Viewer" },
  { id: "deleteBox", keys: "Delete", label: "Delete box", group: "Annotate" },
  { id: "duplicateBox", keys: "Ctrl+D", label: "Duplicate box", group: "Annotate" },
  { id: "nudge", keys: "Arrows", label: "Nudge box (Shift: 10×)", group: "Annotate" },
];

/** True when focus is in a text field (single-key shortcuts must not fire). */
export function typing(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}
