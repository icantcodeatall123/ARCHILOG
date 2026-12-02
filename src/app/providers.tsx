import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { installMomentumScroll } from "@/lib/momentumScroll";
import { useEffect, useRef } from "react";
import { api } from "@/ipc";
import { saveSettings } from "@/ipc/queries";
import type { AppSettings } from "@/ipc/types";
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

/** Preferences the UI changes in place, saved to settings (and loaded from them at start). */
const SYNCED = ["theme", "reducedMotion", "gridView", "gridSize", "captions", "cropPadding", "snipContext", "uiScale"] as const;

function SettingsSync() {
  const client = useQueryClient();
  const loaded = useRef(false);
  useEffect(() => {
    let cancelled = false;
    void client.fetchQuery({ queryKey: keys.settings, queryFn: api.getSettings }).then((s: AppSettings) => {
      if (cancelled) return;
      useUiStore.getState().set({
        theme: (s.theme as never) ?? "light",
        reducedMotion: (s.reducedMotion as never) ?? "system",
        gridView: (s.gridView as never) ?? "justified",
        gridSize: s.gridSize ?? 220,
        captions: s.captions ?? true,
        cropPadding: s.cropPadding ?? 0.05,
        snipContext: s.snipContext ?? 0.5,
        uiScale: s.uiScale ?? 1,
      });
      loaded.current = true;
    }, () => (loaded.current = true));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = useUiStore.subscribe((now, prev) => {
      if (!loaded.current || !SYNCED.some((k) => now[k] !== prev[k])) return;
      clearTimeout(timer);
      // Sliders change many times a second: save once they settle.
      timer = setTimeout(() => {
        const st = useUiStore.getState();
        void saveSettings(client, { theme: st.theme, reducedMotion: st.reducedMotion, gridView: st.gridView, gridSize: st.gridSize, captions: st.captions, cropPadding: st.cropPadding, snipContext: st.snipContext, uiScale: st.uiScale }).catch(() => {});
      }, 400);
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      off();
    };
  }, [client]);
  return null;
}

/** Apply the theme and UI scale to the document. */
function ThemeSync() {
  const theme = useUiStore((s) => s.theme);
  const scale = useUiStore((s) => s.uiScale);
  const motionPref = useUiStore((s) => s.reducedMotion);
  useEffect(() => {
    document.documentElement.dataset.motion = motionPref;
  }, [motionPref]);
  // Wheel scrolling glides and springs at the ends, everywhere (D-115).
  useEffect(() => installMomentumScroll(), []);
  useEffect(() => {
    // CSS zoom scales the whole interface (WebView2 keeps pointer coordinates consistent).
    document.documentElement.style.zoom = scale === 1 ? "" : String(scale);
  }, [scale]);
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
        <SettingsSync />
        {children}
        <Toaster
          position="bottom-left"
          gap={8}
          toastOptions={{
            unstyled: true,
            classNames: {
              toast: "flex w-[380px] items-center gap-4 rounded-lg border border-line bg-raised px-5 py-4 text-base text-ink shadow-popover",
              title: "flex-1",
              description: "text-sm text-ink-3",
              actionButton: "text-xs font-medium text-brand hover:text-brand-hover",
              cancelButton: "text-xs text-ink-3",
              error: "border-danger",
            },
          }}
        />
      </TooltipProvider>
    </QueryClientProvider>
  );
}
