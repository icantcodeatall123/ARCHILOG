import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { Toaster } from "sonner";
import { events } from "@/ipc/bindings";
import { invalidateFor, keys } from "@/ipc/keys";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useUiStore } from "@/state/ui";
import { isTauri } from "@/lib/platform";
import { resetMotionTokens } from "@/lib/motion";

export function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Data only changes through our own commands and events, which invalidate precisely.
        staleTime: Infinity,
        gcTime: 5 * 60_000,
        refetchOnWindowFocus: false,
        retry: 1,
      },
    },
  });
}

/** Invalidate only the queries that a backend change touches. */
function ChangeEvents() {
  const client = useQueryClient();
  useEffect(() => {
    let off: (() => void) | undefined;
    let cancelled = false;
    void events.archilogChanged
      .listen((e) => invalidateFor(client, e.payload.changes))
      .then((u) => {
        if (cancelled) u();
        else off = u;
      })
      .catch(() => {});
    void events.archilogJobs
      .listen((e) => client.setQueryData(keys.jobs, e.payload.jobs))
      .then((u) => {
        const prev = off;
        off = () => {
          prev?.();
          u();
        };
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      off?.();
    };
  }, [client]);
  return null;
}

/** Apply the theme and UI scale to the document. */
function ThemeSync() {
  const theme = useUiStore((s) => s.theme);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const t = theme === "system" ? (mq.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = t;
      resetMotionTokens();
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);
  return null;
}

export function Providers({ client, children }: { client: QueryClient; children: React.ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <TooltipProvider>
        {isTauri() || typeof window !== "undefined" ? <ChangeEvents /> : null}
        <ThemeSync />
        {children}
        <Toaster
          position="bottom-left"
          gap={8}
          toastOptions={{
            unstyled: true,
            classNames: {
              toast: "flex w-[360px] items-center gap-3 rounded-sm border border-line bg-raised px-4 py-3 text-base text-ink shadow-popover",
              title: "flex-1",
              description: "text-sm text-ink-3",
              actionButton: "caps text-xs font-semibold text-brand hover:text-brand-hover",
              cancelButton: "caps text-xs text-ink-3",
              error: "border-danger",
            },
          }}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
