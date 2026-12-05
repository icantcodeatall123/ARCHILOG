// Measuring on a drawing (D-142). A line drawn along a length the user knows sets the image's
// scale, kept with the image (and undoable); every line after it reads its length in that unit.
// Lines last while the image is open; the scale stays.
import { motion, useTransform, type MotionValue } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { DrawingScale, ViewerItem } from "@/ipc/types";
import { useExecute } from "@/ipc/queries";
import { formatLength, parseLength } from "@/lib/length";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { Tooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";

const s = strings.measure;

/** A point in image pixels (of the oriented image). */
type Pt = { x: number; y: number };
type Line = { id: number; a: Pt; b: Pt };

/** Screen pixels a press must move before it draws. */
const DRAG_THRESHOLD = 4;
/** A line shorter than this on screen is a slip, not a measurement. */
const MIN_LINE = 8;

let spaceHeld = false;
/** Space held while measuring: a drag pans instead of drawing. */
export const isMeasureSpaceHeld = () => spaceHeld;

const lengthPx = (l: { a: Pt; b: Pt }) => Math.hypot(l.b.x - l.a.x, l.b.y - l.a.y);

/** Meters per image pixel, when the scale measures anything. */
const metersPerPx = (s: DrawingScale | null): number | null => (s && s.px && s.meters && s.px > 0 && s.meters > 0 ? s.meters / s.px : null);

/** The end point turned to the nearest 45°, so a line runs straight along a wall or a grid. */
function straighten(a: Pt, b: Pt): Pt {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const angle = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / (Math.PI / 4)) * (Math.PI / 4);
  return { x: a.x + Math.cos(angle) * len, y: a.y + Math.sin(angle) * len };
}

export type Measure = {
  lines: Line[];
  draft: Line | null;
  /** The line waiting for the length the user knows. */
  asking: Line | null;
  /** The next line sets the scale (always, until there is one). */
  setting: boolean;
  /** The length the scale was set from, as it reads; null until there is a scale. */
  scaleText: string | null;
  /** A press on the stage; false when it is not ours (Space held, another button). */
  begin: (e: React.PointerEvent) => boolean;
  /** Keys while measuring, before the viewer's own. True when handled. */
  onKey: (e: KeyboardEvent) => boolean;
  setScaleAgain: () => void;
  clear: () => void;
  removeScale: () => void;
  answer: (text: string) => boolean;
  cancelAsk: () => void;
  /** The length of a line as it reads, once there is a scale. */
  read: (l: { a: Pt; b: Pt }) => string | null;
};

export function useMeasure(item: ViewerItem, W: number, H: number, zoom: MotionValue<number>, rootRef: React.RefObject<HTMLDivElement | null>): Measure {
  const execute = useExecute();
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState<Line | null>(null);
  const [asking, setAsking] = useState<Line | null>(null);
  const [settingAgain, setSettingAgain] = useState(false);
  const perPx = metersPerPx(item.drawingScale);
  const scale = perPx ? item.drawingScale : null;
  const setting = !scale || settingAgain;
  const nextId = useRef(1);

  const pt = (e: { clientX: number; clientY: number }): Pt => {
    const b = rootRef.current!.getBoundingClientRect();
    const x = ((e.clientX - b.left) / Math.max(1, b.width)) * W;
    const y = ((e.clientY - b.top) / Math.max(1, b.height)) * H;
    return { x: Math.min(W, Math.max(0, x)), y: Math.min(H, Math.max(0, y)) };
  };

  const read = (l: { a: Pt; b: Pt }) => (scale && perPx ? formatLength(lengthPx(l) * perPx, scale.unit) : null);

  const begin = (e: React.PointerEvent): boolean => {
    if (e.button !== 0 || spaceHeld || !rootRef.current || asking) return false;
    e.stopPropagation();
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture?.(e.pointerId);
    const a = pt(e);
    const origin = { x: e.clientX, y: e.clientY };
    let moved = false;
    let line: Line | null = null;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < DRAG_THRESHOLD) return;
      moved = true;
      const p = pt(ev);
      line = { id: 0, a, b: ev.shiftKey ? straighten(a, p) : p };
      setDraft(line);
    };
    const detach = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
    };
    const cancel = () => {
      detach();
      setDraft(null);
    };
    const up = () => {
      detach();
      setDraft(null);
      if (!moved || !line || lengthPx(line) * zoom.get() < MIN_LINE) return;
      const done = { ...line, id: nextId.current++ };
      if (setting) setAsking(done);
      else setLines((ls) => [...ls, done]);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    return true;
  };

  const answer = (text: string): boolean => {
    const line = asking;
    const known = parseLength(text, scale?.unit ?? "m");
    if (!line || !known) return false;
    execute.mutate({ type: "setDrawingScale", assetId: item.id, scale: { px: lengthPx(line), meters: known.meters, unit: known.unit } });
    // The line the scale was set from stays, now with its length.
    setLines((ls) => [...ls, line]);
    setAsking(null);
    setSettingAgain(false);
    return true;
  };

  const clear = () => {
    setLines([]);
    setAsking(null);
  };

  const onKey = (e: KeyboardEvent): boolean => {
    const k = e.key;
    if (k === " ") {
      spaceHeld = true;
      return true;
    }
    if (k === "Escape") {
      if (asking) {
        setAsking(null);
        return true;
      }
      if (settingAgain) {
        setSettingAgain(false);
        return true;
      }
      return false;
    }
    if (e.repeat) return false;
    if (k === "Delete" || k === "Backspace") {
      clear();
      return true;
    }
    if ((k === "s" || k === "S") && !e.ctrlKey && !e.metaKey) {
      setSettingAgain(true);
      return true;
    }
    return false;
  };

  // Space is pressed through onKey; release it here, and when the window loses focus.
  useEffect(() => {
    const up = (e: KeyboardEvent) => {
      if (e.key === " ") spaceHeld = false;
    };
    const blur = () => (spaceHeld = false);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      spaceHeld = false;
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  return {
    lines,
    draft,
    asking,
    setting,
    scaleText: scale ? formatLength(scale.meters ?? 0, scale.unit) : null,
    begin,
    onKey,
    setScaleAgain: () => setSettingAgain(true),
    clear,
    removeScale: () => {
      execute.mutate({ type: "setDrawingScale", assetId: item.id, scale: null });
      setSettingAgain(false);
    },
    answer,
    cancelAsk: () => setAsking(null),
    read,
  };
}

/** The lines on the image, in its own pixels; their ends and lengths keep their size at any zoom. */
export function MeasureLayer({ m, rootRef, W, H, zoom }: { m: Measure; rootRef: React.RefObject<HTMLDivElement | null>; W: number; H: number; zoom: MotionValue<number> }) {
  const inv = useTransform(zoom, (v) => 1 / Math.max(0.0001, v));
  const shown: { line: Line; label: string | null; pending: boolean }[] = [
    ...m.lines.map((line) => ({ line, label: m.read(line), pending: false })),
    ...(m.asking ? [{ line: m.asking, label: null, pending: true }] : []),
    ...(m.draft ? [{ line: m.draft, label: m.setting ? null : m.read(m.draft), pending: m.setting }] : []),
  ];
  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0">
      <svg className="absolute inset-0 overflow-visible" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
        {shown.map(({ line, pending }) => (
          <line
            key={`${line.id}-${pending}`}
            x1={line.a.x}
            y1={line.a.y}
            x2={line.b.x}
            y2={line.b.y}
            style={{ stroke: "var(--al-accent)" }}
            strokeWidth={2}
            strokeLinecap="round"
            strokeDasharray={pending ? "6 4" : undefined}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {shown.flatMap(({ line, pending }) =>
        [line.a, line.b].map((p, i) => (
          <motion.span
            key={`${line.id}-${pending}-${i}`}
            aria-hidden
            className="absolute size-2 rounded-full bg-brand ring-2 ring-viewer"
            style={{ left: p.x, top: p.y, x: "-50%", y: "-50%", scale: inv }}
          />
        )),
      )}
      {shown.map(({ line, label }) =>
        label ? (
          <motion.span
            key={`label-${line.id}`}
            className="tabular absolute rounded-xs bg-brand px-1.5 py-0.5 text-xs whitespace-nowrap text-on-brand"
            style={{ left: (line.a.x + line.b.x) / 2, top: (line.a.y + line.b.y) / 2, x: "-50%", y: "-50%", scale: inv }}
          >
            {label}
          </motion.span>
        ) : null,
      )}
    </div>
  );
}

/** Asks for the length of the line just drawn, beside it. */
export function LengthPrompt({ m, rootRef, zoom }: { m: Measure; rootRef: React.RefObject<HTMLDivElement | null>; zoom: MotionValue<number> }) {
  const ref = useRef<HTMLFormElement>(null);
  const reduce = useReduceMotion();
  const mt = motionTokens();
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState(false);
  const line = m.asking;
  // Beside the middle of the line, inside the window.
  useLayoutEffect(() => {
    const el = ref.current;
    const root = rootRef.current;
    if (!el || !root || !line) return;
    const b = root.getBoundingClientRect();
    const k = b.width / Math.max(1, root.offsetWidth);
    const x = b.left + ((line.a.x + line.b.x) / 2) * k;
    const y = b.top + ((line.a.y + line.b.y) / 2) * k;
    el.style.left = `${Math.max(16, Math.min(window.innerWidth - 16 - el.offsetWidth, x - el.offsetWidth / 2))}px`;
    el.style.top = `${Math.max(16, Math.min(window.innerHeight - 16 - el.offsetHeight, y + 16))}px`;
    el.style.visibility = "visible";
    // Only now can it take focus: a hidden field can't.
    el.querySelector("input")?.focus({ preventScroll: true });
  }, [line, rootRef, zoom]);
  // A press elsewhere, or a zoom, leaves the line unmeasured.
  useEffect(() => {
    const inside = (e: Event) => !!ref.current?.contains(e.target as Node);
    const away = (e: Event) => {
      if (!inside(e)) m.cancelAsk();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("wheel", away, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("wheel", away, true);
    };
  }, [m]);
  if (!line) return null;
  return createPortal(
    <motion.form
      ref={ref}
      role="dialog"
      aria-label={s.askTitle}
      data-annotate-popover
      className="fixed z-50 w-72 rounded-lg border border-line bg-raised p-3 text-ink shadow-popover"
      style={{ left: 0, top: 0, visibility: "hidden" }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reduce ? 0 : mt.durPress, ease: mt.easeOut } }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          m.cancelAsk();
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!m.answer(text)) setWrong(true);
      }}
    >
      <label className="block text-sm font-medium text-ink" htmlFor="measure-length">
        {s.askTitle}
      </label>
      <p className="mt-0.5 text-xs text-ink-3">{s.askHint}</p>
      <div className="mt-2.5 flex items-center gap-2">
        <input
          id="measure-length"
          value={text}
          placeholder={s.askPlaceholder}
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? "measure-length-error" : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setWrong(false);
          }}
          className={cn("h-8 min-w-0 flex-1 rounded-md border bg-canvas px-2.5 text-sm text-ink outline-none placeholder:text-ink-4 focus:border-ink", wrong ? "border-danger" : "border-line-strong")}
        />
        <Button type="submit" size="sm" variant="primary">
          {s.askSave}
        </Button>
      </div>
      {wrong && (
        <p id="measure-length-error" className="mt-1.5 text-xs text-danger">
          {s.askInvalid}
        </p>
      )}
    </motion.form>,
    document.body,
  );
}

/** The measure bar, under the image, in the place and shape of the draw bar. */
export function MeasureBar({ m, onDone }: { m: Measure; onDone: () => void }) {
  const item = "inline-flex h-8 items-center gap-1.5 rounded-md px-2";
  const button = cn(item, "border border-viewer-line bg-viewer-hover px-3 text-viewer-ink transition-colors duration-[var(--al-dur-fast)] hover:bg-viewer-press");
  const secondary = "hidden @[920px]:inline-flex";
  const keepFocus = (e: React.MouseEvent) => e.preventDefault();
  const command = (label: string, keys: string | undefined, run: () => void, opts: { secondary?: boolean; pressed?: boolean } = {}) => (
    <Tooltip key={label} label={label} shortcut={keys} side="top">
      <button
        type="button"
        aria-pressed={opts.pressed}
        aria-keyshortcuts={keys?.replace("Del", "Delete").replace("Esc", "Escape")}
        onMouseDown={keepFocus}
        onClick={run}
        className={cn(button, opts.secondary && secondary, opts.pressed && "border-viewer-ink bg-viewer-ink text-viewer hover:bg-viewer-ink")}
      >
        {label}
      </button>
    </Tooltip>
  );
  return (
    <div role="toolbar" aria-label={s.mode} className="@container relative z-10 shrink-0 border-t border-viewer-line bg-viewer-chrome">
      <div className="flex h-12 flex-nowrap items-center justify-center gap-x-1.5 overflow-hidden px-4 text-sm whitespace-nowrap text-viewer-ink-2">
        <span aria-hidden className="mr-2 text-sm font-medium text-viewer-ink">{s.mode}</span>
        <span className="tabular mr-2" role="status">
          {m.setting || !m.scaleText ? s.dragKnown : s.scaleFrom(m.scaleText)}
        </span>
        {!m.setting && <span className={item}>{s.dragToMeasure}</span>}
        <span className={cn(item, secondary)}>{s.straight}</span>
        {(m.scaleText || m.lines.length > 0) && (
          <>
            <span aria-hidden className="mx-2 h-4 w-px bg-viewer-line" />
            {m.scaleText && command(s.setScale, "S", m.setScaleAgain, { pressed: m.setting })}
            {m.lines.length > 0 && command(s.clear, "Del", m.clear)}
            {m.scaleText && command(s.removeScale, undefined, m.removeScale, { secondary: true })}
          </>
        )}
        <span aria-hidden className="mx-2 h-4 w-px bg-viewer-line" />
        {command(s.done, "Esc", onDone)}
      </div>
    </div>
  );
}
