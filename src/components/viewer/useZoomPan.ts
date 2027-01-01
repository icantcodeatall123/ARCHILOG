// Zoom and pan with motion values. Drag tracks the pointer 1:1, release projects momentum and
// settles with a spring (apple-design §2, §5, §6); past the edges the image rubber-bands (§9).
import { animate, useMotionValue, type MotionValue } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { motionTokens, project, rubberband } from "@/lib/motion";
import { onPinch } from "@/lib/pinch";

export type Rect = { x: number; y: number; w: number; h: number };

export type ZoomPan = {
  x: MotionValue<number>;
  y: MotionValue<number>;
  s: MotionValue<number>;
  fit: (animated?: boolean) => void;
  actual: (at?: { x: number; y: number }) => void;
  zoomBy: (factor: number, at?: { x: number; y: number }, animated?: boolean) => void;
  zoomToRect: (r: Rect, animated?: boolean, margin?: number) => void;
  /** Pan (without zooming) so a rect in image pixels is on screen. */
  reveal: (r: Rect) => void;
  setInstant: (t: { x: number; y: number; s: number }) => void;
  isFit: () => boolean;
  fitScale: () => number;
  onPointerDown: (e: React.PointerEvent) => void;
  /** The wheel and the trackpad over the container, until the returned function is called. */
  listen: (el: HTMLElement) => () => void;
  onDoubleClick: (e: React.MouseEvent) => void;
};

/** `shown` is the part of the image that counts, in image pixels: all of it, or the piece. */
export function useZoomPan(container: React.RefObject<HTMLElement | null>, shown: Rect, opts: { panEnabled: () => boolean; reduce: boolean }): ZoomPan {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const s = useMotionValue(1);
  const shownRef = useRef(shown);
  useLayoutEffect(() => {
    shownRef.current = shown;
  });

  const box = () => {
    const el = container.current;
    return el ? { w: el.clientWidth, h: el.clientHeight } : { w: 1, h: 1 };
  };
  const fitScale = useCallback(() => {
    const c = box();
    const { w, h } = shownRef.current;
    // Never enlarge small images past 100% to fit.
    return Math.min(1 / (window.devicePixelRatio || 1), (c.w - 48) / Math.max(1, w), (c.h - 48) / Math.max(1, h));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const maxScale = () => Math.max(8, fitScale() * 4);
  const minScale = () => Math.min(fitScale() * 0.5, 0.05);

  /** Keep the image covering the view where it is larger than the view; center it otherwise. */
  const clampTo = (tx: number, ty: number, ts: number) => {
    const c = box();
    const r = shownRef.current;
    const along = (view: number, start: number, size: number, t: number) => {
      const at = t + start * ts;
      const kept = size * ts <= view ? (view - size * ts) / 2 : Math.min(0, Math.max(view - size * ts, at));
      return kept - start * ts;
    };
    return { x: along(c.w, r.x, r.w, tx), y: along(c.h, r.y, r.h, ty) };
  };

  const go = (t: { x: number; y: number; s: number }, animated = true, velocity?: { x: number; y: number }) => {
    const m = motionTokens();
    if (!animated || opts.reduce) {
      x.jump(t.x);
      y.jump(t.y);
      s.jump(t.s);
      return;
    }
    const spring = velocity ? m.springMomentum : m.glideMove;
    void animate(x, t.x, { ...spring, velocity: velocity?.x });
    void animate(y, t.y, { ...spring, velocity: velocity?.y });
    void animate(s, t.s, m.glideMove);
  };

  const fit = useCallback(
    (animated = true) => {
      const fs = fitScale();
      const c = box();
      const r = shownRef.current;
      go({ x: c.w / 2 - (r.x + r.w / 2) * fs, y: c.h / 2 - (r.y + r.h / 2) * fs, s: fs }, animated);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fitScale],
  );

  const zoomBy = (factor: number, at?: { x: number; y: number }, animated = true) => {
    const c = box();
    const p = at ?? { x: c.w / 2, y: c.h / 2 };
    const s0 = s.get();
    const s1 = Math.min(maxScale(), Math.max(minScale(), s0 * factor));
    const tx = p.x - (p.x - x.get()) * (s1 / s0);
    const ty = p.y - (p.y - y.get()) * (s1 / s0);
    const cl = clampTo(tx, ty, s1);
    go({ x: cl.x, y: cl.y, s: s1 }, animated);
  };

  const actual = (at?: { x: number; y: number }) => {
    const target = 1 / (window.devicePixelRatio || 1);
    zoomBy(target / s.get(), at);
  };

  const zoomToRect = (r: Rect, animated = true, margin = 0.7) => {
    const c = box();
    const ts = Math.min((c.w * margin) / Math.max(1, r.w), (c.h * margin) / Math.max(1, r.h), maxScale());
    go({ x: c.w / 2 - (r.x + r.w / 2) * ts, y: c.h / 2 - (r.y + r.h / 2) * ts, s: ts }, animated);
  };

  const reveal = (r: Rect) => {
    const c = box();
    const ts = s.get();
    const left = x.get() + r.x * ts;
    const top = y.get() + r.y * ts;
    const pad = 32;
    const inX = left >= pad && left + r.w * ts <= c.w - pad;
    const inY = top >= pad && top + r.h * ts <= c.h - pad;
    if (inX && inY) return;
    const tx = inX ? x.get() : c.w / 2 - (r.x + r.w / 2) * ts;
    const ty = inY ? y.get() : c.h / 2 - (r.y + r.h / 2) * ts;
    const cl = clampTo(tx, ty, ts);
    go({ x: cl.x, y: cl.y, s: ts });
  };

  const setInstant = (t: { x: number; y: number; s: number }) => {
    x.jump(t.x);
    y.jump(t.y);
    s.jump(t.s);
  };

  const isFit = () => Math.abs(s.get() - fitScale()) < fitScale() * 0.02;

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !opts.panEnabled()) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    x.stop();
    y.stop();
    s.stop();
    const start = { px: e.clientX, py: e.clientY, x: x.get(), y: y.get() };
    const hist: { t: number; x: number; y: number }[] = [{ t: performance.now(), x: e.clientX, y: e.clientY }];
    const move = (ev: PointerEvent) => {
      const tx = start.x + (ev.clientX - start.px);
      const ty = start.y + (ev.clientY - start.py);
      const cl = clampTo(tx, ty, s.get());
      const c = box();
      x.set(cl.x + rubberband(tx - cl.x, c.w));
      y.set(cl.y + rubberband(ty - cl.y, c.h));
      hist.push({ t: performance.now(), x: ev.clientX, y: ev.clientY });
      if (hist.length > 6) hist.shift();
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      const a = hist[0]!;
      const b = hist[hist.length - 1]!;
      const dt = Math.max(1, b.t - a.t) / 1000;
      const recent = performance.now() - b.t < 80;
      const vx = recent ? (b.x - a.x) / dt : 0;
      const vy = recent ? (b.y - a.y) / dt : 0;
      const cl = clampTo(x.get() + project(vx), y.get() + project(vy), s.get());
      // Bounce only after a real flick (apple-design §4).
      const flick = Math.hypot(vx, vy) > 300;
      go({ x: cl.x, y: cl.y, s: s.get() }, true, flick ? { x: vx, y: vy } : undefined);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  // Wheel zooms at the cursor, without animation (it is continuous input).
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const el = container.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
    zoomBy(factor, { x: e.clientX - r.left, y: e.clientY - r.top }, false);
  };

  const listen = (el: HTMLElement) => {
    // Not passive, so the page itself does not zoom.
    el.addEventListener("wheel", onWheel, { passive: false });
    const unpinch = onPinch(el, (factor, at) => zoomBy(factor, at, false));
    return () => {
      el.removeEventListener("wheel", onWheel);
      unpinch();
    };
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const el = container.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (isFit()) actual({ x: e.clientX - r.left, y: e.clientY - r.top });
    else fit();
  };

  // Refit on container resize when fitted.
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let wasFit = true;
    const ro = new ResizeObserver(() => {
      if (wasFit) fit(false);
    });
    const unsub = s.on("change", () => {
      wasFit = isFit();
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container, fit]);

  return { x, y, s, fit, actual, zoomBy, zoomToRect, reveal, setInstant, isFit, fitScale, onPointerDown, listen, onDoubleClick };
}
