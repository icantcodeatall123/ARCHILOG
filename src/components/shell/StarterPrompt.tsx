import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { keys } from "@/ipc/keys";
import { useAppInfo } from "@/ipc/queries";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

/** First run: "Load a starter catalog of architects and buildings?" */
export function StarterPrompt() {
  const info = useAppInfo();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const open = info.data?.starterCatalog === "ask";
  const answer = async (load: boolean) => {
    setBusy(true);
    try {
      const r = await api.starterCatalog(load);
      if (load) toast(strings.welcome.starterLoaded(r.people, r.buildings));
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      void client.invalidateQueries({ queryKey: keys.appInfo });
      void client.invalidateQueries({ queryKey: keys.projects });
      void client.invalidateQueries({ queryKey: keys.people });
      void client.invalidateQueries({ queryKey: keys.indexCounts });
    }
  };
  return (
    <Dialog open={open} onOpenChange={() => {}} title={strings.welcome.starterTitle} description={strings.welcome.starterBody}>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={() => void answer(false)}>
          {strings.welcome.starterNo}
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void answer(true)}>
          {strings.welcome.starterYes}
        </Button>
      </div>
    </Dialog>
  );
}
