// The half of the library on screen (D-169): the switch in the top bar.
import type { Domain } from "@/ipc/types";
import { useUiStore, type LibraryDomain } from "@/state/ui";

export const scopeOf = (d: LibraryDomain): Domain | null => (d === "both" ? null : d);

/** Art or architecture, or null while both show. */
export const useScope = (): Domain | null => useUiStore((s) => scopeOf(s.libraryDomain));

/** Show the other half, or both. What was selected may not be in it, so the selection goes. */
export function setScope(libraryDomain: LibraryDomain) {
  const st = useUiStore.getState();
  if (st.libraryDomain === libraryDomain) return;
  st.set({ libraryDomain, openGroup: null });
  st.clearSelection();
}
