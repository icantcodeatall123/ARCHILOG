import { isMac } from "@/lib/platform";

/** WebKit's own event, which the DOM types do not have. `scale` counts from the start of the pinch. */
type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number };

/**
 * A pinch on the trackpad over `el`, as the zoom factor of each step and where it is in `el`.
 * Only for WebKit: WebView2 sends a pinch as the wheel.
 */
export function onPinch(el: HTMLElement, zoom: (factor: number, at: { x: number; y: number }) => void): () => void {
  if (!isMac) return () => {};
  let last = 1;
  const start = (e: Event) => {
    e.preventDefault();
    last = 1;
  };
  const change = (e: Event) => {
    e.preventDefault();
    const { scale, clientX, clientY } = e as GestureEvent;
    const box = el.getBoundingClientRect();
    zoom(scale / last, { x: clientX - box.left, y: clientY - box.top });
    last = scale;
  };
  el.addEventListener("gesturestart", start);
  el.addEventListener("gesturechange", change);
  return () => {
    el.removeEventListener("gesturestart", start);
    el.removeEventListener("gesturechange", change);
  };
}
