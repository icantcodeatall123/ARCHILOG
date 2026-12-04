import { useSyncExternalStore } from "react";
import { useUiStore } from "@/state/ui";

const dark = () => window.matchMedia("(prefers-color-scheme: dark)");

/** Marks the button the switch sweeps out from. */
export const themeSwitchAttr = "data-theme-switch";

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
 * Where the circle the new theme is revealed through starts and how far it must grow, handed to
 * the stylesheet (al-theme-sweep). Everything is a share of the window, so it holds at any
 * interface scale: the centre is the switch's (the top right corner when the switch is not on
 * screen), and at full size the circle reaches the farthest corner. A circle's radius in percent
 * is measured against the box's diagonal divided by the square root of two.
 */
function aimSweep() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const r = document.querySelector(`[${themeSwitchAttr}]`)?.getBoundingClientRect();
  const x = r ? r.left + r.width / 2 : w;
  const y = r ? r.top + r.height / 2 : 0;
  const reach = Math.hypot(Math.max(x, w - x), Math.max(y, h - y));
  const root = document.documentElement.style;
  root.setProperty("--al-sweep-x", `${((x / w) * 100).toFixed(3)}%`);
  root.setProperty("--al-sweep-y", `${((y / h) * 100).toFixed(3)}%`);
  root.setProperty("--al-sweep-r", `${((reach / (Math.hypot(w, h) / Math.SQRT2)) * 100).toFixed(3)}%`);
}

/**
 * Switch between light and dark (from System, to the other of what is shown). The new theme
 * sweeps out from the switch in the top bar and spreads across the window (D-127); with reduced
 * motion it changes at once.
 */
export function toggleTheme() {
  const { theme, set } = useUiStore.getState();
  const isDark = theme === "dark" || (theme === "system" && dark().matches);
  const next = isDark ? "light" : "dark";
  const apply = () => {
    document.documentElement.dataset.theme = next;
    set({ theme: next });
  };
  if (!document.startViewTransition || reduceMotion()) return apply();
  aimSweep();
  document.startViewTransition(apply);
}
