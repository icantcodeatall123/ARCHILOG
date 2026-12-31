// Local UI state only (never library data; that lives in TanStack Query).
import { create } from "zustand";
import type { GroupBy, ResultMode, SortKey } from "@/ipc/types";

export type GridView = "justified" | "uniform" | "list";
export type ThemePref = "light" | "dark" | "system";
export type MotionPref = "system" | "reduce" | "full";
/** Which half of the library shows (the switch in the top bar, D-169). */
export type LibraryDomain = "art" | "architecture" | "both";
/** The pickers of the details panel. */
export type EditSection = "work" | "tags" | "credit" | "collection" | "snip";

type UiState = {
  theme: ThemePref;
  reducedMotion: MotionPref;
  gridView: GridView;
  gridSize: number;
  captions: boolean;
  /** Padding when a snip is copied or exported. */
  cropPadding: number;
  /** How much of the photo shows, faded, around a snip in results (0, 0.25, 0.5, 1 = whole image). */
  snipContext: number;
  /** Interface zoom (0.9–1.25). */
  uiScale: number;
  libraryDomain: LibraryDomain;
  sort: SortKey;
  reverse: boolean;
  group: GroupBy;
  /** With works as covers: the name of the work whose images are open ("" is the images with no work). */
  openGroup: string | null;
  mode: ResultMode;
  randomSeed: number;
  /** Selected result item ids (asset or region ids). */
  selection: Set<string>;
  /** Anchor for shift-click ranges. */
  anchor: string | null;
  /** Focused item id (keyboard). */
  focus: string | null;
  indexOpen: boolean;
  paletteOpen: boolean;
  shortcutsOpen: boolean;
  /** The getting-started walkthrough. */
  tourOpen: boolean;
  /** The facet open in the tag manager (null: the first one). */
  tagFacet: string | null;
  /** The page open in Settings. */
  settingsPage: string;
  /** Images the user wants identified, waiting for a yes to the cost, or null. */
  identifyAsk: string[] | null;
  /** The Add dialog: the paths staged in it, or null when it is closed. */
  add: string[] | null;
  /** The details panel beside an open image. */
  infoOpen: boolean;
  /** The panel shows the editor (the pencil) instead of the details to read. */
  infoEditing: boolean;
  /** The picker to open in the details panel (set by a shortcut; the panel takes it and clears it). */
  editSection: EditSection | null;
  /** Bulk edit: the images being edited together, or null when it is closed. */
  bulkEdit: string[] | null;
  overlayOn: boolean;
  annotate: boolean;
  quickLook: string | null;
  /** Present mode or compare is open (it owns the keyboard). */
  presenting: boolean;
  /** Images (or snips) side by side in compare. */
  compare: { assetId: string; regionId: string | null }[] | null;
  hints: boolean;
  /** The open viewer: an image, optionally zoomed to one of its boxes. */
  viewer: { assetId: string; regionId: string | null; from: "grid" | "snip" | "step" } | null;
  /** The result set the viewer pages through (set by the visible grid). */
  result: { kinds: string; ids: string[]; assetIds: string[] } | null;
  set: (p: Partial<Omit<UiState, "set" | "select" | "toggle" | "selectRange" | "clearSelection">>) => void;
  select: (ids: string[], mode?: "replace" | "add") => void;
  toggle: (id: string) => void;
  selectRange: (ids: string[], to: string) => void;
  clearSelection: () => void;
};

/** The thumbnail size the library starts with; a double-click on the size slider goes back to it. */
export const DEFAULT_GRID_SIZE = 220;

export const useUiStore = create<UiState>((set, get) => ({
  theme: "light",
  reducedMotion: "system",
  gridView: "justified",
  gridSize: DEFAULT_GRID_SIZE,
  captions: true,
  cropPadding: 0.05,
  snipContext: 0.5,
  uiScale: 1,
  libraryDomain: "both",
  sort: "added",
  reverse: false,
  // A work's images sit together, joined in one outline, unless grouping is switched off.
  group: "building",
  openGroup: null,
  mode: "snipsAndImages",
  randomSeed: Math.floor(Math.random() * 1_000_000),
  selection: new Set(),
  anchor: null,
  focus: null,
  indexOpen: false,
  paletteOpen: false,
  shortcutsOpen: false,
  tourOpen: false,
  add: null,
  tagFacet: null,
  settingsPage: "folders",
  identifyAsk: null,
  infoOpen: true,
  infoEditing: false,
  editSection: null,
  bulkEdit: null,
  overlayOn: false,
  annotate: false,
  quickLook: null,
  presenting: false,
  compare: null,
  hints: false,
  viewer: null,
  result: null,
  set: (p) => set(p),
  select: (ids, mode = "replace") =>
    set((s) => {
      const next = mode === "add" ? new Set(s.selection) : new Set<string>();
      for (const id of ids) next.add(id);
      return { selection: next, anchor: ids.at(-1) ?? s.anchor, focus: ids.at(-1) ?? s.focus };
    }),
  toggle: (id) =>
    set((s) => {
      const next = new Set(s.selection);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { selection: next, anchor: id, focus: id };
    }),
  selectRange: (ids, to) => {
    const anchor = get().anchor ?? to;
    const a = ids.indexOf(anchor);
    const b = ids.indexOf(to);
    if (a < 0 || b < 0) return get().select([to]);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    set({ selection: new Set(ids.slice(lo, hi + 1)), focus: to });
  },
  clearSelection: () => set({ selection: new Set(), anchor: null }),
}));

// Closing the viewer or bulk edit, however it happens, ends draw mode, editing and any open
// picker. A subscription rather than an unmount effect, so React's development double mount
// can't undo an open.
useUiStore.subscribe((s, prev) => {
  if ((prev.viewer && !s.viewer) || (prev.bulkEdit && !s.bulkEdit)) s.set({ annotate: false, infoEditing: false, editSection: null });
});

/** The images of the selection, each once (a selected snip counts as its image); `also` adds one more item. */
export function selectedAssetIds(also?: string): string[] {
  const { result, selection } = useUiStore.getState();
  if (!result) return [];
  const out = new Set<string>();
  result.ids.forEach((id, i) => {
    if (selection.has(id) || id === also) out.add(result.assetIds[i]!);
  });
  return [...out];
}
