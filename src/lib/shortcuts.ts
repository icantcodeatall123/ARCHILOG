// The keyboard map. Labels and defaults live here; Settings can override keys per action.
//
// "Ctrl" stands for ⌘ on a Mac, here and in the saved overrides, so a library keeps its keys on
// both systems. Only `Kbd` and `ariaKeys` write the key that is really pressed.
import { command, isMac, modified } from "@/lib/platform";
import { strings } from "@/strings";

export type ShortcutGroup = "General" | "Grid" | "Viewer" | "Snips";

export type Shortcut = { id: string; keys: string; label: string; group: ShortcutGroup };

/** Both work on both systems; this is the one people know. */
export const REDO = isMac ? "Ctrl+Shift+Z" : "Ctrl+Y";

export const SHORTCUTS: Shortcut[] = [
  { id: "palette", keys: "Ctrl+K", label: "Command palette", group: "General" },
  { id: "search", keys: "/", label: "Search", group: "General" },
  { id: "search2", keys: "Ctrl+F", label: "Search", group: "General" },
  { id: "goLibrary", keys: "Ctrl+1", label: "Library", group: "General" },
  { id: "goIndex", keys: "Ctrl+2", label: "Elements", group: "General" },
  { id: "goInbox", keys: "Ctrl+3", label: "Inbox", group: "General" },
  { id: "goCollections", keys: "Ctrl+4", label: "Collections", group: "General" },
  { id: "goFavorites", keys: "Ctrl+5", label: "Favorites", group: "General" },
  { id: "goMissing", keys: "Ctrl+6", label: "Missing", group: "General" },
  { id: "goMap", keys: "Ctrl+7", label: "Map", group: "General" },
  { id: "goInsights", keys: "Ctrl+8", label: "Insights", group: "General" },
  { id: "add", keys: "Ctrl+O", label: "Add folders or photos", group: "General" },
  { id: "undo", keys: "Ctrl+Z", label: "Undo", group: "General" },
  { id: "redo", keys: REDO, label: "Redo", group: "General" },
  { id: "redo2", keys: isMac ? "Ctrl+Y" : "Ctrl+Shift+Z", label: "Redo", group: "General" },
  { id: "settings", keys: "Ctrl+,", label: "Settings", group: "General" },
  { id: "sheet", keys: "Ctrl+/", label: "Keyboard shortcuts", group: "General" },
  { id: "theme", keys: "Ctrl+Shift+L", label: "Light or dark", group: "General" },
  { id: "open", keys: "Enter", label: "Open in the viewer", group: "Grid" },
  { id: "close", keys: "Esc", label: "Close or go back", group: "Grid" },
  { id: "move", keys: "Arrows", label: "Move in the grid", group: "Grid" },
  { id: "quickLook", keys: "Space", label: "Quick look", group: "Grid" },
  { id: "reveal", keys: "E", label: strings.grid.showInExplorer, group: "Grid" },
  { id: "openDefault", keys: "Ctrl+Enter", label: "Open with default app", group: "Grid" },
  { id: "copyImage", keys: "Ctrl+C", label: "Copy image or snip", group: "Grid" },
  { id: "copyPath", keys: "Ctrl+Shift+C", label: "Copy file path", group: "Grid" },
  { id: "selectAll", keys: "Ctrl+A", label: "Select all", group: "Grid" },
  { id: "tag", keys: "T", label: "Edit tags", group: "Grid" },
  { id: "building", keys: "B", label: "Set work", group: "Grid" },
  { id: "favorite", keys: "F", label: "Favorite", group: "Grid" },
  { id: "compare", keys: "C", label: "Compare selected (2 to 4)", group: "Grid" },
  { id: "info", keys: "I", label: "Details panel", group: "Viewer" },
  { id: "editDetails", keys: "T", label: "Edit details (tags; B for the work)", group: "Viewer" },
  { id: "overlay", keys: "O", label: "Show snips", group: "Viewer" },
  { id: "annotate", keys: "A", label: "Draw snips", group: "Viewer" },
  { id: "wholePhoto", keys: "P", label: "Whole photo or only the piece", group: "Viewer" },
  { id: "crop", keys: "C", label: "Crop to the piece", group: "Viewer" },
  { id: "prevNext", keys: "← →", label: "Previous and next", group: "Viewer" },
  { id: "fit", keys: "0", label: "Fit", group: "Viewer" },
  { id: "actual", keys: "1", label: "100%", group: "Viewer" },
  { id: "quickTags", keys: "1-9", label: "Quick tag on the selection", group: "Grid" },
  { id: "zoom", keys: "+ -", label: "Zoom in and out", group: "Viewer" },
  { id: "deleteBox", keys: "Delete", label: "Delete snip", group: "Snips" },
  { id: "duplicateBox", keys: "Ctrl+D", label: "Duplicate snip", group: "Snips" },
  { id: "nudge", keys: "Arrows", label: "Nudge snip (Shift: 10×)", group: "Snips" },
];

/** True when focus is in a text field (single-key shortcuts must not fire). */
export function typing(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

/** Actions whose keys can be changed in Settings (the rest are fixed by their screens). */
export const EDITABLE = new Set(["compare", "palette", "search2", "goLibrary", "goIndex", "goInbox", "goCollections", "goFavorites", "goMissing", "goMap", "goInsights", "add", "settings", "sheet", "theme", "reveal", "favorite", "tag", "building", "openDefault", "copyPath"]);

/** The keys for an action, with the user's override if any. */
export function effectiveKeys(id: string, overrides: Record<string, string> | undefined): string {
  return overrides?.[id] ?? SHORTCUTS.find((s) => s.id === id)?.keys ?? "";
}

/** Keys that never start a shortcut on their own (modifiers, layout and IME keys). */
const NOT_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock", "NumLock", "ScrollLock", "ContextMenu", "Dead", "Process", "Unidentified", "OS", "Fn", "Hyper", "Super", "Compose"]);

/** Combos the app needs for typing and moving around: never assignable. */
const RESERVED = new Set(["tab", "shift+tab", "enter", "space", "escape", "arrowleft", "arrowright", "arrowup", "arrowdown", "backspace", "delete", "home", "end", "pageup", "pagedown", "ctrl+v", "ctrl+x", "ctrl+a", "ctrl+c"]);

/** What the menu bar and macOS keep for themselves. */
const RESERVED_MAC = new Set(["ctrl+q", "ctrl+w", "ctrl+h", "ctrl+alt+h", "ctrl+m"]);

export function isReserved(combo: string): boolean {
  const keys = combo.toLowerCase();
  return RESERVED.has(keys) || (isMac && RESERVED_MAC.has(keys));
}

/**
 * "Ctrl+Shift+C" → "$mod+Shift+c". Letters match the printed key (event.key), so Ctrl+Z is
 * undo on QWERTZ and AZERTY too; digits match the physical row (event.code); punctuation
 * matches the printed character and allows Shift, which some layouts need to type it.
 */
export function toTinykeys(display: string): string {
  const parts = display.split("+").map((p) => p.trim()).filter(Boolean);
  const key = parts.pop() ?? "";
  const mods = parts.map((m) => (m === "Ctrl" ? "$mod" : m));
  if (/^[A-Za-z]$/.test(key)) return [...mods, key.toLowerCase()].join("+");
  if (/^\d$/.test(key)) return [...mods, `Digit${key}`].join("+");
  if (key === "Space") return [...mods, "Space"].join("+");
  if (key === "Esc") return [...mods, "Escape"].join("+");
  if (key.length === 1 && !mods.includes("Shift")) return ["[Shift]", ...mods, key].join("+");
  return [...mods, key].join("+");
}

/** The keys as `aria-keyshortcuts` wants them. */
export function ariaKeys(keys: string): string {
  return keys.replace("Ctrl+", isMac ? "Meta+" : "Control+").replace("Del", "Delete").replace("Esc", "Escape");
}

/** A key press as a display combo ("Ctrl+Shift+K"), or null when it cannot be a shortcut. */
export function comboFromEvent(e: KeyboardEvent): string | null {
  if (NOT_KEYS.has(e.key) || e.isComposing || e.getModifierState?.("AltGraph")) return null;
  // Ctrl on a Mac and the Windows key give no command of ours: not a shortcut without them.
  if (modified(e) && !command(e)) return null;
  let key: string;
  if (/^[a-z]$/i.test(e.key)) key = e.key.toUpperCase();
  else if (/^(Digit|Numpad)\d$/.test(e.code)) key = e.code.slice(-1);
  else if (e.key === " ") key = "Space";
  // "+" cannot be written in a combo; other printed characters can.
  else if (e.key === "+") return null;
  else key = e.key;
  const mods = [command(e) ? "Ctrl" : null, e.altKey ? "Alt" : null, e.shiftKey ? "Shift" : null].filter(Boolean);
  return [...mods, key].join("+");
}
