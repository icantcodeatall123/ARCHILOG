import { useNavigate } from "@tanstack/react-router";
import type { CardView } from "@/ipc/types";
import { copyFilePath, copyImage, exportSnip, openWithDefaultApp, revealInExplorer } from "@/lib/actions";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { ContextMenu, type MenuItem } from "@/components/ui/menu";
import { openEditor } from "@/components/edit/BulkEdit";
import { compareItems } from "@/components/shell/GlobalKeys";

/**
 * The right-click menu for a card: open, show, copy. Nothing here changes an image. Tags, the
 * work, credits and collections are edited in the panel beside the open image (Edit details),
 * or for a whole selection in bulk edit.
 */
export function CardMenu({ card, assetId, id, children }: { card: CardView | undefined; assetId: string; id: string; children: React.ReactNode }) {
  const navigate = useNavigate();
  const s = strings.menu;
  const ui = useUiStore.getState;
  // The selection when the card is part of it, else the card alone.
  const targets = () => {
    const st = ui();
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
    const snipItems: MenuItem[] = [
      { label: s.open, shortcut: "Enter", onSelect: () => ui().set({ viewer: { assetId, regionId, from: "snip" } }) },
      { label: s.openFull, onSelect: () => ui().set({ viewer: { assetId, regionId: null, from: "grid" } }) },
      { label: s.editSnip, shortcut: "T", onSelect: () => ui().set({ viewer: { assetId, regionId, from: "snip" }, infoOpen: true, infoEditing: true, editSection: "snip" }) },
      { label: s.editBox, shortcut: "A", onSelect: () => ui().set({ viewer: { assetId, regionId, from: "snip" }, annotate: true, overlayOn: true }) },
      { type: "separator" },
      { label: s.showInExplorer, shortcut: "E", onSelect: () => void revealInExplorer(assetId) },
      { label: s.copyImage, shortcut: "Ctrl+C", onSelect: () => void copyImage(assetId, regionId, ui().cropPadding) },
      { label: s.exportSnip, onSelect: () => void exportSnip(regionId, ui().cropPadding, card?.element ?? null) },
    ];
    return <ContextMenu items={snipItems}>{children}</ContextMenu>;
  }
  const many = () => targets().length > 1;
  const items: MenuItem[] = [
    { label: s.open, shortcut: "Enter", onSelect: () => ui().set({ viewer: { assetId, regionId: null, from: "grid" } }) },
    { label: many() ? s.editMany(targets().length) : s.edit, shortcut: "T", onSelect: () => openEditor(targets()) },
    { label: s.annotate, shortcut: "A", onSelect: () => ui().set({ viewer: { assetId, regionId: null, from: "grid" }, annotate: true }) },
    ...(compareItems() ? [{ label: strings.compare.action, shortcut: "C", onSelect: () => ui().set({ compare: compareItems() }) }] : []),
    { type: "separator" },
    { label: s.showInExplorer, shortcut: "E", onSelect: () => void revealInExplorer(assetId) },
    { label: s.openDefault, shortcut: "Ctrl+Enter", onSelect: () => void openWithDefaultApp(assetId) },
    { label: s.copyImage, shortcut: "Ctrl+C", onSelect: () => void copyImage(assetId, null) },
    { label: s.copyPath, shortcut: "Ctrl+Shift+C", onSelect: () => void copyFilePath(assetId) },
    { label: s.duplicates, onSelect: () => void navigate({ to: "/duplicates", search: { q: assetId } as never }) },
  ];
  return <ContextMenu items={items}>{children}</ContextMenu>;
}
