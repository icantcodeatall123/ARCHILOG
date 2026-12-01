import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { isTauri } from "@/lib/platform";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { addFolders, addPhotos } from "@/screens/WelcomeScreen";

/**
 * Drops from Explorer: what is in the library already is selected in the grid; single photos that
 * are not join it where they are; folders outside the library can be added. Nothing is copied.
 */
export function DropHandler() {
  const client = useQueryClient();
  const navigate = useNavigate();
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
          try {
            const r = await api.classifyDrop(p.paths);
            if (r.assetIds.length) {
              const st = useUiStore.getState();
              const visible = new Set(st.result?.assetIds ?? []);
              const ids = st.result ? st.result.ids.filter((_, i) => visible.has(st.result!.assetIds[i]!) && r.assetIds.includes(st.result!.assetIds[i]!)) : [];
              st.select(ids);
            }
            if (r.newFiles.length) await addPhotos(r.newFiles, client, () => void navigate({ to: "/inbox" }));
            else if (r.skipped && !r.assetIds.length && !r.newFolders.length) toast(strings.toast.photosSkipped(r.skipped));
            if (r.newFolders.length) {
              toast(strings.toast.addAsRoot(r.newFolders.length), {
                description: r.newFolders.join(", "),
                action: { label: strings.toast.add, onClick: () => void addFolders(r.newFolders, client) },
                duration: 12000,
              });
            }
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }
      })
      .then((u) => (off = u));
    return () => off?.();
  }, [client, navigate]);
  return over ? <div aria-hidden className="pointer-events-none fixed inset-3 z-50 rounded-xl border-2 border-dashed border-brand bg-brand-tint" /> : null;
}
