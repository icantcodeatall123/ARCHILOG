import { itemName } from "@/lib/names";
import { useEffect, useState } from "react";
import { imageUrls } from "@/ipc/images";
import { useExecute, useSearch, useViewerItem } from "@/ipc/queries";
import { typing } from "@/lib/shortcuts";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Kbd } from "@/components/ui/kbd";
import { openTagger, useTaggerStore } from "@/components/tagging/bus";
import { EmptyState } from "./BrowseScreen";

/**
 * Inbox triage: one large image at a time with its folder. The list is a snapshot taken on
 * entry, so tagging an image doesn't make the next one jump.
 */
export function TriageScreen() {
  const inbox = useSearch({ query: "is:untagged", mode: "fullImages", sort: "folder" });
  const [ids, setIds] = useState<string[] | null>(null);
  const [i, setI] = useState(0);
  if (!ids && inbox.data) setIds(inbox.data.ids);
  const id = ids?.[i] ?? null;
  const item = useViewerItem(id);
  const execute = useExecute();
  const s = strings.triage;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || !ids || !id || useTaggerStore.getState().request || useUiStore.getState().viewer) return;
      const k = e.key.toLowerCase();
      if (k === "enter" || k === "arrowright") setI((x) => Math.min(ids.length - 1, x + 1));
      else if (k === "backspace" || k === "arrowleft") setI((x) => Math.max(0, x - 1));
      else if (k === "b") openTagger({ kind: "building", assetIds: [id] });
      else if (k === "t") openTagger({ kind: "tags", assetIds: [id] });
      else if (k === "a") useUiStore.getState().set({ viewer: { assetId: id, regionId: null, from: "grid" }, annotate: true });
      else if (k === "f") execute.mutate({ type: "setFavorite", assetIds: [id], favorite: !item.data?.favorite });
      else if (k === "x") {
        execute.mutate({ type: "removeFromLibrary", assetIds: [id] });
        setIds((list) => list?.filter((x) => x !== id) ?? null);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ids, id, execute, item.data?.favorite]);

  if (inbox.isPending) return null;
  if (!ids || ids.length === 0) return <EmptyState title={s.empty} hint={s.emptyHint} />;
  const it = item.data;
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-baseline gap-4 px-6 pt-5 pb-3">
        <h1 className="display text-2xl font-medium">{s.title}</h1>
        <span className="tabular text-sm text-ink-3">{s.position(i + 1, ids.length)}</span>
        {/* Where the file is, small: in triage the folder is often the only clue to what it shows. */}
        <span className="min-w-0 flex-1 truncate text-xs text-ink-3" title={it?.locations[0]?.path}>
          {it?.locations[0]?.path}
        </span>
      </div>
      <div className="relative min-h-0 flex-1 bg-viewer">
        {it && <img key={it.id} src={imageUrls.preview(it.id, it.contentHash).split("#")[0]} alt={itemName(it)} className="absolute inset-0 h-full w-full object-contain p-4" />}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-t border-line px-6 py-3 text-sm text-ink-2">
        {it?.buildings[0] && <span className="caps text-xs text-ink">{it.buildings[0].name}</span>}
        {it && it.directTags.length > 0 && <span className="text-xs">{it.directTags.map((t) => t.name).join(", ")}</span>}
        <div className="flex-1" />
        {(
          [
            ["B", s.building],
            ["T", s.tag],
            ["A", s.annotate],
            ["F", s.favorite],
            ["Enter", s.next],
            ["Backspace", s.previous],
            ["X", s.remove],
          ] as const
        ).map(([k, l]) => (
          <span key={k} className="flex items-center gap-1.5">
            <Kbd keys={k} /> {l}
          </span>
        ))}
      </div>
    </div>
  );
}
