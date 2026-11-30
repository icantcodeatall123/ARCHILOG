import { useNavigate } from "@tanstack/react-router";
import type { CardView } from "@/ipc/types";
import { useExecute } from "@/ipc/queries";
import { copyFilePath, copyImage, exportSnip, openWithDefaultApp, revealInExplorer } from "@/lib/actions";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { ContextMenu, type MenuItem } from "@/components/ui/menu";
import { openTagger } from "@/components/tagging/bus";
import { compareItems } from "@/components/shell/GlobalKeys";

/** The right-click menu for a card. Acts on the selection when the card is part of it. */
export function CardMenu({ card, assetId, id, children }: { card: CardView | undefined; assetId: string; id: string; children: React.ReactNode }) {
  const execute = useExecute();
  const navigate = useNavigate();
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
  const regionId = card?.kind === "r" ? card.regionId : null;
  if (regionId) {
    const ui = useUiStore.getState;
    const snipItems: MenuItem[] = [
      { label: s.open, shortcut: "Enter", onSelect: () => ui().set({ viewer: { assetId, regionId, from: "snip" } }) },
      { label: s.openFull, onSelect: () => ui().set({ viewer: { assetId, regionId: null, from: "grid" } }) },
      { label: s.showInExplorer, shortcut: "E", onSelect: () => void revealInExplorer(assetId) },
      { type: "separator" },
      { label: s.copyImage, shortcut: "Ctrl+C", onSelect: () => void copyImage(assetId, regionId, ui().cropPadding) },
      { label: s.exportSnip, onSelect: () => void exportSnip(regionId, ui().cropPadding, card?.element ?? null) },
      { type: "separator" },
      { label: s.tag, shortcut: "T", onSelect: () => openTagger({ kind: "tags", assetIds: [assetId], regionId }) },
      { label: s.addToCollection, onSelect: () => openTagger({ kind: "collection", assetIds: [assetId], regionId }) },
      { label: s.editBox, shortcut: "A", onSelect: () => ui().set({ viewer: { assetId, regionId, from: "snip" }, annotate: true, overlayOn: true }) },
      { type: "separator" },
      { label: s.deleteBox, danger: true, onSelect: () => execute.mutate({ type: "deleteRegions", regionIds: [regionId] }) },
    ];
    return <ContextMenu items={snipItems}>{children}</ContextMenu>;
  }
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
    ...(compareItems() ? [{ label: strings.compare.action, shortcut: "C", onSelect: () => useUiStore.getState().set({ compare: compareItems() }) }] : []),
    { label: s.annotate, shortcut: "A", onSelect: () => useUiStore.getState().set({ viewer: { assetId, regionId: null, from: "grid" }, annotate: true }) },
    { label: s.duplicates, onSelect: () => void navigate({ to: "/duplicates", search: { q: assetId } as never }) },
    { type: "separator" },
    { label: s.remove, danger: true, onSelect: () => execute.mutate({ type: "removeFromLibrary", assetIds: targets() }) },
  ];
  return <ContextMenu items={items}>{children}</ContextMenu>;
}
