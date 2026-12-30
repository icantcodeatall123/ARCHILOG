import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { keys } from "@/ipc/keys";
import { useClaude, useSettings } from "@/ipc/queries";
import { costText, sendToClaude } from "@/lib/identify";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

const s = strings.claude;
const OFFER = "identify-offer";

/**
 * Before many images are identified the user sees what it costs (D-171): a dialog for images they
 * picked, and a note that waits for an answer for images that arrived on their own.
 */
export function IdentifyAsk() {
  const client = useQueryClient();
  const model = useSettings().data?.claudeModel;
  const offered = useClaude().data?.offered ?? 0;
  const ids = useUiStore((st) => st.identifyAsk);
  const close = () => useUiStore.getState().set({ identifyAsk: null });

  useEffect(() => {
    if (offered === 0) {
      toast.dismiss(OFFER);
      return;
    }
    const answer = (accept: boolean) =>
      void api
        .answerIdentifyOffer(accept)
        .catch((e) => toast.error(errorMessage(e)))
        .finally(() => void client.invalidateQueries({ queryKey: keys.claude }));
    toast(s.offer(offered, costText(model, offered)), {
      id: OFFER,
      duration: Infinity,
      action: { label: s.offerYes, onClick: () => answer(true) },
      cancel: { label: s.offerNo, onClick: () => answer(false) },
    });
  }, [offered, model, client]);

  return (
    <Dialog open={ids !== null} onOpenChange={(o) => !o && close()} title={s.askTitle(ids?.length ?? 0)} description={s.askBody(costText(model, ids?.length ?? 0))}>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={close}>
          {strings.add.cancel}
        </Button>
        <Button
          variant="primary"
          autoFocus
          onClick={() => {
            if (ids) void sendToClaude(client, ids);
            close();
          }}
        >
          {s.offerYes}
        </Button>
      </div>
    </Dialog>
  );
}
