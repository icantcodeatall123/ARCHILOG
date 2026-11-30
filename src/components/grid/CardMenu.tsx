import type { CardView } from "@/ipc/types";
import { useExecute } from "@/ipc/queries";
import { copyFilePath, copyImage, openWithDefaultApp, revealInExplorer } from "@/lib/actions";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { ContextMenu, type MenuItem } from "@/components/ui/menu";
import { openTagger } from "@/components/tagging/bus";

/** The right-click menu for a card. Acts on the selection when the card is part of it. */
export function CardMenu({ card, assetId, id, children }: { card: CardView | undefined; assetId: string; id: string; children: React.ReactNode }) {
  const execute = useExecute();
  const s = strings.menu;
  const targets = () => {
    const st = useUiStore.getState();
    if (st.selection.has(id) && st.selection.size > 1 && st.result) {
      const ids = new Set<string>();
      st.result.ids.forEach((x, i) => {
        if (st.selection.has(x)) ids.add(st.result!.assetIds[i]!);
      });
      return [...ids];
    }
    return [assetId];
  };
  const items: MenuItem[] = [
    { label: s.open, shortcut: "Enter", onSelect: () => useUiStore.getState().set({ viewer: { assetId, regionId: card?.regionId ?? null, from: card?.kind === "r" ? "snip" : "grid" } }) },
    { label: s.showInExplorer, shortcut: "E", onSelect: () => void revealInExplorer(assetId) },
    { label: s.openDefault, shortcut: "Ctrl+Enter", onSelect: () => void openWithDefaultApp(assetId) },
    { type: "separator" },
    { label: s.copyImage, shortcut: "Ctrl+C", onSelect: () => void copyImage(assetId, card?.regionId ?? null) },
    { label: s.copyPath, shortcut: "Ctrl+Shift+C", onSelect: () => void copyFilePath(assetId) },
    { type: "separator" },
    { label: s.tag, shortcut: "T", onSelect: () => openTagger({ kind: "tags", assetIds: targets() }) },
    { label: s.setBuilding, shortcut: "B", onSelect: () => openTagger({ kind: "building", assetIds: targets() }) },
    { label: s.addCredit, onSelect: () => openTagger({ kind: "credit", assetIds: targets() }) },
    { label: s.addToCollection, onSelect: () => openTagger({ kind: "collection", assetIds: targets() }) },
    { label: s.annotate, shortcut: "A", onSelect: () => useUiStore.getState().set({ viewer: { assetId, regionId: null, from: "grid" }, annotate: true }) },
    { label: s.duplicates, onSelect: () => openTagger({ kind: "duplicates", assetIds: [assetId] }) },
    { type: "separator" },
    { label: s.remove, danger: true, onSelect: () => execute.mutate({ type: "removeFromLibrary", assetIds: targets() }) },
  ];
  return <ContextMenu items={items}>{children}</ContextMenu>;
}
