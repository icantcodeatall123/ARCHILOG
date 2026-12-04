import { useSyncExternalStore } from "react";
import { useUiStore } from "@/state/ui";

const dark = () => window.matchMedia("(prefers-color-scheme: dark)");

/** Whether the interface is dark now: chosen, or following a dark system. */
export function useIsDark(): boolean {
  const pref = useUiStore((s) => s.theme);
  const system = useSyncExternalStore(
    (on) => {
      const mq = dark();
      mq.addEventListener("change", on);
      return () => mq.removeEventListener("change", on);
    },
    () => dark().matches,
    () => false,
  );
  return pref === "dark" || (pref === "system" && system);
}

function reduceMotion(): boolean {
  const pref = useUiStore.getState().reducedMotion;
  return pref === "reduce" || (pref === "system" && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

/**
 * Switch between light and dark (from System, to the other of what is shown). The whole window
 * cross-fades instead of jumping in brightness, unless motion is reduced (D-125).
 */
export function toggleTheme() {
  const { theme, set } = useUiStore.getState();
  const isDark = theme === "dark" || (theme === "system" && dark().matches);
  const next = isDark ? "light" : "dark";
  const apply = () => {
    document.documentElement.dataset.theme = next;
    set({ theme: next });
  };
  if (!document.startViewTransition || reduceMotion()) apply();
  else document.startViewTransition(apply);
}
