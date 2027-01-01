import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { isTauri } from "@/lib/platform";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { openAdd } from "@/components/intake/AddDialog";

/** Select what a drop already has in the library (those on screen). */
function selectKnown(assetIds: string[]) {
  if (!assetIds.length) return;
  const st = useUiStore.getState();
  const known = new Set(assetIds);
  const r = st.result;
  if (r) st.select(r.ids.filter((_, i) => known.has(r.assetIds[i]!)));
}

/**
 * Drops from Explorer or Finder. Anything new is staged in the Add dialog, which shows what it would add
 * before anything happens; what the library already has is selected in the grid.
 */
export function DropHandler() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    let off: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent(async (e) => {
        const p = e.payload;
        if (p.type === "enter" || p.type === "over") setOver(true);
        else if (p.type === "leave") setOver(false);
        else if (p.type === "drop") {
          setOver(false);
          // The dialog is open: the drop joins what is staged there (it previews everything).
          if (useUiStore.getState().add !== null) return openAdd(p.paths);
          try {
            const r = await api.intakePreview(p.paths);
            selectKnown(r.assetIds);
            if (r.items.some((i) => i.state !== "inLibrary")) openAdd(p.paths);
            else if (r.assetIds.length || r.known) toast(strings.toast.alreadyHere(r.assetIds.length));
            else if (r.skipped) toast(strings.toast.notImages(r.skipped));
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }
      })
      .then((u) => (off = u));
    return () => off?.();
  }, []);
  if (!over) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-3 z-[60] flex items-center justify-center rounded-xl border-(length:--al-accent-line) border-dashed border-brand bg-brand-tint">
      <div className="rounded-lg border border-line bg-raised px-6 py-4 text-center shadow-popover">
        <div className="text-md font-medium text-ink">{strings.add.dropHere}</div>
        <div className="mt-1 text-sm text-ink-3">{strings.add.dropHint}</div>
      </div>
    </div>
  );
}
