import { motion, useTransform, type MotionValue } from "motion/react";
import { useLayoutEffect, useMemo, useRef } from "react";
import type { Rect } from "@/lib/snipFrame";
import { strings } from "@/strings";
import { contains, fromPoints, HANDLE_CURSOR, HANDLE_POS, HANDLES, minNormSize, moveRect, resizeRect, type Handle, type Pt } from "@/components/annotate/geometry";
import { StageBar, StageBarButton, StageBarHint, StageBarLine } from "./StageBar";

/** Pointer travel (screen px) before a press becomes a drag. */
const DRAG_THRESHOLD = 3;

const isAll = (r: Rect) => r.w >= 1 && r.h >= 1;

export type CropPointer = (e: React.PointerEvent) => void;

/**
 * The frame around the piece, while it is being set (D-170): its edges and corners resize it, a
 * drag inside moves it, a drag beside it (or anywhere, while it is the whole photo) draws a new
 * one. Nothing is saved from here; the bar does that.
 */
export function CropEditor({ rect, onChange, width, height, scale, pointerRef }: { rect: Rect; onChange: (r: Rect) => void; width: number; height: number; scale: MotionValue<number>; pointerRef: React.RefObject<CropPointer | null> }) {
  const root = useRef<HTMLDivElement>(null);
  const inv = useTransform(scale, (v) => 1 / Math.max(0.0001, v));
  const min = useMemo(() => minNormSize(width, height), [width, height]);

  const at = (e: { clientX: number; clientY: number }): Pt => {
    const b = root.current!.getBoundingClientRect();
    return { x: (e.clientX - b.left) / Math.max(1, b.width), y: (e.clientY - b.top) / Math.max(1, b.height) };
  };

  // The stage hands every press over, so a frame can also start beside the image.
  const begin: CropPointer = (e) => {
    if (e.button !== 0 || !root.current) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture?.(e.pointerId);
    const from = at(e);
    const handle = (e.target as HTMLElement).dataset.handle as Handle | undefined;
    const mode = handle ? "resize" : contains(rect, from) && !isAll(rect) ? "move" : "draw";
    const press = { x: e.clientX, y: e.clientY };
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < DRAG_THRESHOLD) return;
      moved = true;
      const p = at(ev);
      if (mode === "resize") onChange(resizeRect(rect, handle!, p.x - from.x, p.y - from.y, min));
      else if (mode === "move") onChange(moveRect(rect, p.x - from.x, p.y - from.y));
      else {
        const drawn = fromPoints(from, p);
        if (drawn.w >= min.w && drawn.h >= min.h) onChange(drawn);
      }
    };
    const detach = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", detach);
      el.removeEventListener("pointercancel", cancel);
    };
    const cancel = () => {
      detach();
      onChange(rect);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", detach);
    el.addEventListener("pointercancel", cancel);
  };
  useLayoutEffect(() => {
    pointerRef.current = begin;
    return () => {
      pointerRef.current = null;
    };
  });

  const [x, y, w, h] = [rect.x * width, rect.y * height, rect.w * width, rect.h * height];
  return (
    <div ref={root} className="absolute inset-0 touch-none" data-testid="crop-editor">
      <svg className="pointer-events-none absolute inset-0 overflow-visible" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden>
        <path fillRule="evenodd" style={{ fill: "var(--al-viewer-dim)" }} d={`M0 0H${width}V${height}H0Z M${x} ${y}h${w}v${h}h${-w}Z`} />
        <rect x={x} y={y} width={w} height={h} fill="none" style={{ stroke: "var(--al-viewer-ink)" }} strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="absolute" style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%`, cursor: isAll(rect) ? "crosshair" : "move" }}>
        {HANDLES.map((k) => (
          <motion.div key={k} data-handle={k} role="presentation" className="absolute -m-2 flex size-4 items-center justify-center" style={{ left: `${HANDLE_POS[k][0] * 100}%`, top: `${HANDLE_POS[k][1] * 100}%`, scale: inv, cursor: HANDLE_CURSOR[k] }}>
            <span data-handle={k} className="block size-2.5 rounded-xs border border-viewer bg-viewer-ink" />
          </motion.div>
        ))}
      </div>
    </div>
  );
}

/** Arrow keys move the frame by one screen pixel (ten with Shift). */
export function nudged(rect: Rect, e: KeyboardEvent, scale: number, width: number, height: number): Rect | null {
  const step = (e.shiftKey ? 10 : 1) / Math.max(0.0001, scale);
  const by: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  const d = by[e.key];
  return d ? moveRect(rect, d[0] / width, d[1] / height) : null;
}

export function CropBar({ whole, onFind, onWhole, onCancel, onDone }: { whole: boolean; onFind: () => void; onWhole: () => void; onCancel: () => void; onDone: () => void }) {
  const c = strings.crop;
  return (
    <StageBar label={c.mode}>
      <StageBarHint>{whole ? c.hintDraw : c.hintAdjust}</StageBarHint>
      <StageBarLine />
      <StageBarButton label={c.find} onClick={onFind} />
      <StageBarButton label={c.whole} onClick={onWhole} />
      <StageBarLine />
      <StageBarButton label={c.cancel} keys="Esc" onClick={onCancel} />
      <StageBarButton label={c.done} keys="Enter" onClick={onDone} />
    </StageBar>
  );
}
