// Opens the tagging popovers (tags, building, credit, collection) from anywhere: menus,
// shortcuts, the viewer. Implemented in Phase 4; until then requests are queued in the store.
import { create } from "zustand";

export type TaggerRequest = {
  kind: "tags" | "building" | "credit" | "collection" | "duplicates";
  assetIds: string[];
  regionId?: string;
};

export const useTaggerStore = create<{ request: TaggerRequest | null; set: (r: TaggerRequest | null) => void }>((set) => ({
  request: null,
  set: (request) => set({ request }),
}));

export function openTagger(r: TaggerRequest) {
  useTaggerStore.getState().set(r);
}
