import type { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { keys } from "@/ipc/keys";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { openAdd } from "@/components/intake/AddDialog";

/** Add whole folders right away, without the Add dialog (Settings: "Add the whole folder"). */
export async function addFolders(paths: string[], client: ReturnType<typeof useQueryClient>) {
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

/** First run: add folders or single photos (or drop them on the window). */
export function WelcomeScreen() {
  return (
    <div className="flex h-full items-center px-16">
      <div className="max-w-2xl">
        <div className="mb-8 h-1 w-14 bg-brand" />
        <h1 className="display text-display font-medium">{strings.welcome.title}</h1>
        <p className="mt-6 max-w-xl text-lg text-ink-2">{strings.welcome.body}</p>
        <div className="mt-10 flex items-center gap-6">
          <Button variant="primary" size="lg" onClick={() => openAdd()}>
            {strings.welcome.add}
          </Button>
          <span className="text-base text-ink-3">{strings.welcome.drop}</span>
        </div>
      </div>
    </div>
  );
}
