import { useEffect, useLayoutEffect, useRef, type ComponentProps } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { commands, events } from "@/ipc/bindings";
import { isMac, isTauri } from "@/lib/platform";

/** macOS draws the buttons of the window itself, over the bar at the top of the page (D-177). */
export const systemButtons = () => isMac && isTauri();

/** The bars on screen, the last one over the others. */
const bars: HTMLElement[] = [];
let scale = 1;

function placeButtons() {
  const bar = bars.at(-1);
  if (bar) void commands.placeWindowButtons(bar.offsetHeight * scale);
}

/**
 * The bar at the top of the window, or of what covers the window. The system centers its buttons
 * in the one on top. It leaves `--al-lights-w` free at its left.
 */
export function WindowBar(props: ComponentProps<"div">) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !systemButtons()) return;
    bars.push(el);
    placeButtons();
    return () => {
      bars.splice(bars.indexOf(el), 1);
      placeButtons();
    };
  }, []);
  return <div ref={ref} {...props} />;
}

/** Keeps the page in step with the window of a Mac: the interface size, and full screen, where the buttons are gone. */
export function useSystemWindow(uiScale: number) {
  useEffect(() => {
    if (!systemButtons()) return;
    scale = uiScale;
    document.documentElement.style.setProperty("--al-ui-scale", String(uiScale));
    void getCurrentWebview().setZoom(uiScale).then(placeButtons);
  }, [uiScale]);
  useEffect(() => {
    if (!systemButtons()) return;
    const root = document.documentElement;
    root.dataset.window = "buttons";
    const show = (full: boolean) => {
      root.dataset.window = full ? "full" : "buttons";
      placeButtons();
    };
    // The window can start in full screen, as it was left.
    void getCurrentWindow().isFullscreen().then(show);
    const off = events.archilogFullscreen.listen((e) => show(e.payload.full));
    return () => void off.then((stop) => stop());
  }, []);
}
