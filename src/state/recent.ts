// Recently used tags, buildings, and box elements: a per-viewer convenience kept in
// localStorage (wrapped, so the app works when storage is blocked).
import { create } from "zustand";

const KEY = "archilog.recent.v1";

/** A value opened from the Index, to offer again at the top of its facet. */
export type RecentIndexValue = { facet: string; id: string; label: string; clause: string };

type Recent = { tags: string[]; buildings: string[]; lastElement: string | null; index: RecentIndexValue[] };

function load(): Recent {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { tags: [], buildings: [], lastElement: null, index: [], ...(JSON.parse(raw) as Partial<Recent>) };
  } catch {
    /* storage blocked */
  }
  return { tags: [], buildings: [], lastElement: null, index: [] };
}

function save(r: Recent) {
  try {
    localStorage.setItem(KEY, JSON.stringify(r));
  } catch {
    /* storage blocked */
  }
}

export const useRecent = create<Recent & { useTag: (id: string) => void; useBuilding: (id: string) => void; useElement: (id: string) => void; useIndexValue: (v: RecentIndexValue) => void }>((set, get) => ({
  ...load(),
  useTag: (id) => {
    const tags = [id, ...get().tags.filter((t) => t !== id)].slice(0, 12);
    set({ tags });
    save({ ...get(), tags });
  },
  useBuilding: (id) => {
    const buildings = [id, ...get().buildings.filter((t) => t !== id)].slice(0, 8);
    set({ buildings });
    save({ ...get(), buildings });
  },
  useIndexValue: (v) => {
    const index = [v, ...get().index.filter((x) => !(x.facet === v.facet && x.id === v.id))].slice(0, 40);
    set({ index });
    save({ ...get(), index });
  },
  useElement: (id) => {
    set({ lastElement: id });
    save({ ...get(), lastElement: id });
  },
}));
