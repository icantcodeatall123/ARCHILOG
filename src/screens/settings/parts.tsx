import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { errorMessage } from "@/ipc";
import { saveSettings } from "@/ipc/queries";
import type { AppSettings } from "@/ipc/types";
import { titleCase } from "@/lib/titleCase";

export function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section id={`settings-${id}`} className="py-8" aria-labelledby={`settings-${id}-h`}>
      <h2 id={`settings-${id}-h`} className="font-display text-md font-bold text-ink">
        {titleCase(title)}
      </h2>
      {intro && <p className="mt-1.5 max-w-2xl text-md text-ink-2">{intro}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-2.5">
      <div className="min-w-[200px] flex-1">
        <div className="text-base text-ink">{label}</div>
        {hint && <div className="text-sm text-ink-3">{hint}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

export function useSave() {
  const client = useQueryClient();
  return (patch: Partial<AppSettings>) => saveSettings(client, patch).catch((e) => toast.error(errorMessage(e)));
}
