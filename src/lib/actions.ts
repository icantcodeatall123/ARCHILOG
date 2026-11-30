// File actions shared by cards, menus, the viewer, and shortcuts.
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { strings } from "@/strings";

export async function revealInExplorer(assetId: string, fileId: string | null = null) {
  try {
    const r = await api.revealInExplorer(assetId, fileId);
    if (!r.revealed && r.openedFolder) toast(strings.menu.revealedParent(r.openedFolder));
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

export async function openWithDefaultApp(assetId: string) {
  try {
    await api.openWithDefaultApp(assetId);
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

/** Copy an image, or a snip with the given crop padding (as its card shows it). */
export async function copyImage(assetId: string, regionId: string | null = null, padding = 0) {
  try {
    await api.copyImage(assetId, regionId, regionId ? padding : null);
    toast(strings.menu.copiedImage, { duration: 1800 });
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

/** Export a snip as a PNG through a save dialog (with the current crop padding). */
export async function exportSnip(regionId: string, padding: number, name: string | null = null) {
  try {
    const path = await api.exportSnip(regionId, padding, name);
    if (path) toast(strings.menu.exported(path), { duration: 4000 });
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

export async function copyFilePath(assetId: string) {
  try {
    await api.copyFilePath(assetId);
    toast(strings.menu.copiedPath, { duration: 1800 });
  } catch (e) {
    toast.error(errorMessage(e));
  }
}
