import { useState } from "react";
import { titleCase } from "@/lib/titleCase";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { useUpdateStatus } from "@/ipc/queries";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { PopoverContent, PopoverRoot, PopoverTrigger } from "@/components/ui/popover";

const s = strings.update;

/** Apply the staged update and restart into it. The window closes; the new one opens by itself. */
export async function restartToUpdate() {
  try {
    await api.restartToUpdate();
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

/**
 * Shows in the top bar only while an update is staged. Nothing is forced: the update is applied
 * when the app restarts, now from here or whenever it is next started.
 */
export function UpdateButton() {
  const status = useUpdateStatus();
  const [open, setOpen] = useState(false);
  const ready = status.data?.ready;
  if (!ready) return null;
  return (
    <PopoverRoot open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" className="gap-2 border-(length:--al-accent-line) border-brand px-3 text-brand hover:bg-brand-tint">
          <span aria-hidden className="block size-1.5 rounded-full bg-brand" />
          {s.ready}
        </Button>
      </PopoverTrigger>
      <PopoverContent open={open} align="end" className="w-[340px] p-5">
        <h2 className="font-display text-md font-bold text-ink">{titleCase(s.title)}</h2>
        <p className="mt-1 text-sm text-ink-2">{s.body}</p>
        {ready.notes.length > 0 && (
          <ul aria-label={s.whatsNew} className="mt-3 list-disc space-y-1 pl-4 text-sm text-ink-2 marker:text-ink-4">
            {ready.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            {s.later}
          </Button>
          <Button variant="primary" size="sm" onClick={() => void restartToUpdate()}>
            {s.restart}
          </Button>
        </div>
      </PopoverContent>
    </PopoverRoot>
  );
}
