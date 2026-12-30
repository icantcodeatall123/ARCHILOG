import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { CardView, ProjectInfo } from "@/ipc/types";
import { keys } from "@/ipc/keys";
import { useExecute } from "@/ipc/queries";
import { copyFilePath, copyImage, cropToPiece, exportSnip, openWithDefaultApp, revealInExplorer } from "@/lib/actions";
import { useIdentify } from "@/lib/identify";
import { selectedAssetIds, useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { ContextMenu, type MenuItem } from "@/components/ui/menu";
import { openEditor } from "@/components/edit/BulkEdit";
import { compareItems } from "@/components/shell/GlobalKeys";

/**
 * The right-click menu for a card: open, show, copy. Tags, the work and credits are not changed
 * here; that is done in the panel beside the open image, or for a whole selection in bulk edit.
 * The one choice made here is which image stands for its work (asked for, D-144): it is made
 * while looking at the images, and it changes the work, not the image. The card or its selection
 * can also be removed from the library (asked for, D-150): like every removal it can be undone,
 * and the files stay where they are.
 */
export function CardMenu({ card, assetId, id, children }: { card: CardView | undefined; assetId: string; id: string; children: React.ReactNode }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const execute = useExecute();
  const identify = useIdentify();
  const items = (): MenuItem[] => {
    const s = strings.menu;
    const ui = useUiStore.getState;
    const regionId = card?.kind === "r" ? card.regionId : null;
    if (regionId) {
      return [
        { label: s.open, shortcut: "Enter", onSelect: () => ui().set({ viewer: { assetId, regionId, from: "snip" } }) },
        { label: s.openFull, onSelect: () => ui().set({ viewer: { assetId, regionId: null, from: "grid" } }) },
        { label: s.editSnip, shortcut: "T", onSelect: () => ui().set({ viewer: { assetId, regionId, from: "snip" }, infoOpen: true, infoEditing: true, editSection: "snip" }) },
        { label: s.editBox, shortcut: "A", onSelect: () => ui().set({ viewer: { assetId, regionId, from: "snip" }, annotate: true, overlayOn: true }) },
        { type: "separator" },
        { label: s.showInExplorer, shortcut: "E", onSelect: () => void revealInExplorer(assetId) },
        { label: s.copyImage, shortcut: "Ctrl+C", onSelect: () => void copyImage(assetId, regionId, ui().cropPadding) },
        { label: s.exportSnip, onSelect: () => void exportSnip(regionId, ui().cropPadding, card?.element ?? null) },
      ];
    }
    // The selection when the card is part of it, else the card alone.
    const st = ui();
    const targets = st.selection.has(id) && st.selection.size > 1 ? selectedAssetIds() : [assetId];
    const compare = compareItems();
    // The image that stands for its work on its cover: this one, or back to the first.
    const work = card?.building ?? null;
    const isTitle = !!work && (client.getQueryData<ProjectInfo[]>(keys.projects) ?? []).find((p) => p.id === work.id)?.heroAssetId === assetId;
    const title: MenuItem[] = work
      ? [
          {
            label: isTitle ? s.unsetCover : s.setCover,
            onSelect: () =>
              execute.mutate(
                { type: "setHeroAsset", projectId: work.id, assetId: isTitle ? null : assetId },
                { onSuccess: () => toast(isTitle ? s.coverUnset(work.name) : s.coverSet(work.name), { duration: 2500 }) },
              ),
          },
        ]
      : [];
    // The other half of the library, for what was filed in the wrong one (D-169).
    const other = card?.domain === "art" ? "architecture" : "art";
    const move: MenuItem = {
      label: other === "art" ? strings.domain.toArt : strings.domain.toArchitecture,
      onSelect: () => execute.mutate({ type: "setDomain", assetIds: targets, domain: other }, { onSuccess: () => toast(strings.domain.moved(targets.length, other), { duration: 2500 }) }),
    };
    const crop: MenuItem[] =
      card?.domain === "art"
        ? [
            { label: strings.crop.mode, onSelect: () => void cropToPiece(client, targets) },
            ...(card.cropVersion !== null ? [{ label: strings.viewer.showPhoto, onSelect: () => execute.mutate({ type: "setCrop", frames: targets.map((id) => ({ assetId: id, rect: null })), byHand: true }) }] : []),
          ]
        : [];
    return [
      { label: s.open, shortcut: "Enter", onSelect: () => ui().set({ viewer: { assetId, regionId: null, from: "grid" } }) },
      { label: targets.length > 1 ? s.editMany(targets.length) : s.edit, shortcut: "T", onSelect: () => openEditor(targets) },
      { label: s.annotate, shortcut: "A", onSelect: () => ui().set({ viewer: { assetId, regionId: null, from: "grid" }, annotate: true }) },
      ...(compare ? [{ label: strings.compare.action, shortcut: "C", onSelect: () => ui().set({ compare }) }] : []),
      { label: targets.length > 1 ? strings.claude.identifyMany(targets.length) : strings.claude.identify, onSelect: () => void identify(targets) },
      ...title,
      ...crop,
      ...(card ? [move] : []),
      { type: "separator" },
      { label: s.showInExplorer, shortcut: "E", onSelect: () => void revealInExplorer(assetId) },
      { label: s.openDefault, shortcut: "Ctrl+Enter", onSelect: () => void openWithDefaultApp(assetId) },
      { label: s.copyImage, shortcut: "Ctrl+C", onSelect: () => void copyImage(assetId, null) },
      { label: s.copyPath, shortcut: "Ctrl+Shift+C", onSelect: () => void copyFilePath(assetId) },
      { label: s.duplicates, onSelect: () => void navigate({ to: "/duplicates", search: { q: assetId } }) },
      { type: "separator" },
      {
        label: targets.length > 1 ? strings.edit.removeMany(targets.length) : s.remove,
        danger: true,
        onSelect: () => execute.mutate({ type: "removeFromLibrary", assetIds: targets }, { onSuccess: () => ui().clearSelection() }),
      },
    ];
  };
  return <ContextMenu items={items}>{children}</ContextMenu>;
}
