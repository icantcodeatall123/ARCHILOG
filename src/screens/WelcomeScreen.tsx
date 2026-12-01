import { open } from "@tauri-apps/plugin-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { keys } from "@/ipc/keys";
import { isTauri } from "@/lib/platform";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";

type Client = ReturnType<typeof useQueryClient>;

export async function addFolders(paths: string[], client: Client) {
  for (const p of paths) {
    try {
      const r = await api.addRoot(p);
      toast(strings.toast.folderAdded(r.label));
    } catch (e) {
      toast.error(errorMessage(e));
    }
  }
  void client.invalidateQueries({ queryKey: keys.roots });
}

export async function pickFolders(client: Client) {
  if (!isTauri()) return;
  const picked = await open({ directory: true, multiple: true, title: strings.welcome.addFolders });
  const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
  if (paths.length) await addFolders(paths, client);
}

/**
 * Add single photos where they are: only those files join the library, not the rest of their
 * folder. `onShow` adds a toast action that opens where new photos land.
 */
export async function addPhotos(paths: string[], client: Client, onShow?: () => void) {
  try {
    const r = await api.addFiles(paths);
    const description = r.skipped ? strings.toast.photosSkipped(r.skipped) : undefined;
    if (r.added) toast(strings.toast.photosAdded(r.added), { description, action: onShow && { label: strings.toast.openInbox, onClick: onShow } });
    else if (r.covered) toast(strings.toast.photosCovered(r.covered), { description });
    else if (r.skipped) toast(strings.toast.photosSkipped(r.skipped));
  } catch (e) {
    toast.error(errorMessage(e));
  }
  void client.invalidateQueries({ queryKey: keys.roots });
}

export async function pickPhotos(client: Client, onShow?: () => void) {
  if (!isTauri()) return;
  const types = await api.getSettings().then(
    (s) => s.fileTypes,
    () => [],
  );
  const picked = await open({ multiple: true, title: strings.welcome.addPhotos, filters: types.length ? [{ name: strings.welcome.imageFiles, extensions: types }] : undefined });
  const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
  if (paths.length) await addPhotos(paths, client, onShow);
}

/** First run: add folders or single photos (or drop them on the window). */
export function WelcomeScreen() {
  const client = useQueryClient();
  return (
    <div className="flex h-full items-center px-16">
      <div className="max-w-2xl">
        <div className="mb-8 h-1 w-14 bg-brand" />
        <h1 className="display text-display font-medium">{strings.welcome.title}</h1>
        <p className="mt-6 max-w-xl text-lg text-ink-2">{strings.welcome.body}</p>
        <div className="mt-10 flex items-center gap-3">
          <Button variant="primary" size="lg" onClick={() => void pickFolders(client)}>
            {strings.welcome.addFolders}
          </Button>
          <Button variant="secondary" size="lg" onClick={() => void pickPhotos(client)}>
            {strings.welcome.addPhotos}
          </Button>
        </div>
        <p className="mt-5 text-base text-ink-3">{strings.welcome.drop}</p>
      </div>
    </div>
  );
}
