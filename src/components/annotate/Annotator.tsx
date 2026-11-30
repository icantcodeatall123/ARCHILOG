// Annotate mode: draw, select, move, resize (8 handles), nudge, delete, duplicate, z-order.
// Pointer input is hit-tested in JS against the boxes' rects, so even 300 boxes cost one SVG
// and one set of handles. Direct manipulation tracks the pointer 1:1 with no easing
// (apple-design §2); each gesture commits one undoable command on release, nudges after a pause.
import { motion, useTransform, type MotionValue } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useExecute } from "@/ipc/queries";
import type { RegionView, ViewerItem } from "@/ipc/types";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { useRecent } from "@/state/recent";
import { strings } from "@/strings";
import { TagPicker } from "@/components/tagging/TagPicker";
import { groupColor } from "@/components/viewer/BoxOverlay";
import { boxAt, contains, fromPoints, HANDLE_CURSOR, HANDLE_POS, HANDLES, moveRect, readingOrder, resizeRect, type Handle, type Pt, type R } from "./geometry";

/** Smallest box side, in image pixels. */
const MIN_PX = 8;
/** Pointer travel (screen px) before a press becomes a drag. */
const DRAG_THRESHOLD = 3;
/** Arrow-key nudges are saved as one change after this pause. */
const NUDGE_COMMIT_MS = 500;
/** Above this many boxes, only the selected and hovered boxes show labels. */
const LABELS_ALL = 40;

// Space held: the stage pans instead of drawing (read by the viewer's pan gate).
let spaceHeld = false;
export const isSpaceHeld = () => spaceHeld;

export type AnnotatorKeys = (e: KeyboardEvent) => boolean;

const rectOf = (r: RegionView): R => ({ x: r.rect.x ?? 0, y: r.rect.y ?? 0, w: r.rect.w ?? 0, h: r.rect.h ?? 0 });
const labelOf = (r: RegionView) => r.tags.find((t) => t.facetKey === "elements")?.name ?? r.label ?? r.tags[0]?.name ?? "";

type Live = { id: string; rect: R; base: RegionView[]; committed: boolean };

export function Annotator({
  item,
  scale,
  selected,
  onSelect,
  keyRef,
}: {
  item: ViewerItem;
  scale: MotionValue<number>;
  selected: string | null;
  onSelect: (id: string | null) => void;
  keyRef?: React.RefObject<AnnotatorKeys | null>;
}) {
  const W = Math.max(1, item.width);
  const H = Math.max(1, item.height);
  const execute = useExecute();
  const lastElement = useRecent((s) => s.lastElement);
  const rootRef = useRef<HTMLDivElement>(null);
  const inv = useTransform(scale, (v) => 1 / Math.max(0.0001, v));
  const [draft, setDraft] = useState<R | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [tagFor, setTagFor] = useState<{ id: string; at: Pt } | null>(null);
  const nudge = useRef<{ id: string; rect: R; timer: ReturnType<typeof setTimeout> } | null>(null);

  const regions = useMemo(() => [...item.regions].sort((a, b) => a.zIndex - b.zIndex), [item.regions]);
  // A committed edit shows until the refreshed item arrives (no flash back to the old rect).
  const current = live && (!live.committed || live.base === item.regions) ? live : null;
  const rectFor = useCallback((r: RegionView): R => (current?.id === r.id ? current.rect : rectOf(r)), [current]);
  const sel = regions.find((r) => r.id === selected) ?? null;
  const minN = { w: MIN_PX / W, h: MIN_PX / H };

  const pt = (e: { clientX: number; clientY: number }): Pt => {
    const b = rootRef.current!.getBoundingClientRect();
    return { x: (e.clientX - b.left) / Math.max(1, b.width), y: (e.clientY - b.top) / Math.max(1, b.height) };
  };
  /** Screen position of a point in the image, for anchoring the tag popover. */
  const screenAt = (p: Pt): Pt => {
    const b = rootRef.current?.getBoundingClientRect();
    return b ? { x: b.left + p.x * b.width, y: b.top + p.y * b.height } : { x: 0, y: 0 };
  };

  const commit = useCallback(
    (id: string, rect: R) => {
      setLive({ id, rect, base: item.regions, committed: true });
      execute.mutate({ type: "updateRegion", regionId: id, patch: { rect } }, { onError: () => setLive(null) });
    },
    [execute, item.regions],
  );

  const flushNudge = useCallback(() => {
    const n = nudge.current;
    if (!n) return;
    clearTimeout(n.timer);
    nudge.current = null;
    commit(n.id, n.rect);
  }, [commit]);

  const create = (rect: R) => {
    const at = screenAt({ x: rect.x, y: rect.y + rect.h });
    execute.mutate(
      { type: "createRegion", assetId: item.id, rect, tagIds: [], label: null },
      {
        onSuccess: (r) => {
          const id = r.created[0];
          if (!id) return;
          onSelect(id);
          setTagFor({ id, at });
        },
      },
    );
  };

  const openTagsFor = (r: RegionView) => {
    const b = rectFor(r);
    setTagFor({ id: r.id, at: screenAt({ x: b.x, y: b.y + b.h }) });
  };

  const onPointerDown = (e: React.PointerEvent) => {
    // Events from the tag popover reach here through the React tree (it is a portal): ignore.
    if (!rootRef.current?.contains(e.target as Node)) return;
    if (e.button !== 0 || spaceHeld) return; // let the stage pan
    e.stopPropagation();
    flushNudge();
    const el = rootRef.current!;
    el.setPointerCapture(e.pointerId);
    const p0 = pt(e);
    const handle = (e.target as HTMLElement).dataset.handle as Handle | undefined;
    const start = sel ? rectFor(sel) : null;
    let mode: "pending" | "draw" | "move" | "resize" = handle && sel ? "resize" : sel && start && contains(start, p0) ? "move" : "pending";
    const origin = { x: e.clientX, y: e.clientY };
    let moved = false;
    let next: R | null = null;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < DRAG_THRESHOLD) return;
      moved = true;
      const p = pt(ev);
      if (mode === "pending") mode = "draw";
      if (mode === "draw") {
        next = fromPoints(p0, p, ev.shiftKey ? W / H : null);
        setDraft(next);
      } else if (sel && start) {
        next = mode === "move" ? moveRect(start, p.x - p0.x, p.y - p0.y) : resizeRect(start, handle!, p.x - p0.x, p.y - p0.y, minN);
        setLive({ id: sel.id, rect: next, base: item.regions, committed: false });
      }
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      if (!moved) {
        // A click selects the box under the pointer (or clears the selection).
        if (mode !== "resize") onSelect(boxAt(regions, rectFor, p0));
        return;
      }
      if (mode === "draw") {
        setDraft(null);
        if (next && next.w * W >= MIN_PX && next.h * H >= MIN_PX) create(next);
      } else if (sel && next) commit(sel.id, next);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (e.buttons !== 0 || !rootRef.current?.contains(e.target as Node)) return;
    const id = boxAt(regions, rectFor, pt(e));
    if (id !== hovered) setHovered(id);
  };

  // Keys, called by the viewer before its own shortcuts. Returns true when handled.
  const onKey = (e: KeyboardEvent): boolean => {
    if (tagFor) return false;
    const k = e.key;
    if (k === "Tab" && regions.length > 0) {
      const order = readingOrder(regions, rectFor);
      const i = order.findIndex((r) => r.id === selected);
      const n = order.length;
      onSelect(order[(i < 0 ? (e.shiftKey ? n - 1 : 0) : i + (e.shiftKey ? -1 : 1) + n) % n]!.id);
      return true;
    }
    if (!sel) return false;
    if (k === "Escape") {
      flushNudge();
      onSelect(null);
      return true;
    }
    if (k === "Delete" || k === "Backspace") {
      flushNudge();
      execute.mutate({ type: "deleteRegions", regionIds: [sel.id] });
      onSelect(null);
      return true;
    }
    if ((k === "d" || k === "D") && (e.ctrlKey || e.metaKey)) {
      flushNudge();
      execute.mutate({ type: "duplicateRegion", regionId: sel.id }, { onSuccess: (r) => r.created[0] && onSelect(r.created[0]) });
      return true;
    }
    if (k.startsWith("Arrow") && !e.ctrlKey && !e.altKey) {
      // One screen pixel (ten with Shift) at the current zoom.
      const step = (e.shiftKey ? 10 : 1) / Math.max(0.0001, scale.get());
      const dx = k === "ArrowLeft" ? -step / W : k === "ArrowRight" ? step / W : 0;
      const dy = k === "ArrowUp" ? -step / H : k === "ArrowDown" ? step / H : 0;
      const base = nudge.current?.id === sel.id ? nudge.current.rect : rectFor(sel);
      const rect = moveRect(base, dx, dy);
      if (nudge.current) clearTimeout(nudge.current.timer);
      nudge.current = { id: sel.id, rect, timer: setTimeout(flushNudge, NUDGE_COMMIT_MS) };
      setLive({ id: sel.id, rect, base: item.regions, committed: false });
      return true;
    }
    if (k === "]" || k === "[") {
      const zs = regions.map((r) => r.zIndex);
      const z = k === "]" ? Math.max(...zs) + 1 : Math.min(...zs) - 1;
      execute.mutate({ type: "updateRegion", regionId: sel.id, patch: { rect: null, zIndex: z } });
      return true;
    }
    if (k === "Enter" || ((k === "t" || k === "T") && !e.ctrlKey)) {
      openTagsFor(sel);
      return true;
    }
    return false;
  };
  useLayoutEffect(() => {
    if (!keyRef) return;
    keyRef.current = onKey;
    return () => {
      keyRef.current = null;
    };
  });

  // Space to pan; pending nudges are saved when annotate mode closes.
  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    const down = (e: KeyboardEvent) => {
      if (e.key === " " && !typing(e.target)) {
        spaceHeld = true;
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === " ") spaceHeld = false;
    };
    const blur = () => (spaceHeld = false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      spaceHeld = false;
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);
  useEffect(() => () => flushNudge(), [flushNudge]);

  const selRect = sel ? rectFor(sel) : null;
  const cursor = hovered && hovered === selected ? "move" : "crosshair";
  const many = regions.length > LABELS_ALL;

  return (
    <div
      ref={rootRef}
      className="absolute inset-0"
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerLeave={() => setHovered(null)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      data-testid="annotator"
      data-box-count={regions.length}
    >
      <svg className="pointer-events-none absolute inset-0 overflow-visible" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
        {selRect && !current?.committed && (
          <path fillRule="evenodd" style={{ fill: "var(--al-viewer-dim)" }} d={`M0 0H${W}V${H}H0Z M${selRect.x * W} ${selRect.y * H}h${selRect.w * W}v${selRect.h * H}h${-selRect.w * W}Z`} />
        )}
        {regions.map((r) => {
          const b = rectFor(r);
          const active = r.id === selected;
          return (
            <rect
              key={r.id}
              data-box={r.id}
              x={b.x * W}
              y={b.y * H}
              width={b.w * W}
              height={b.h * H}
              fill="none"
              style={{ stroke: groupColor(r.color) }}
              strokeWidth={active ? 2.5 : r.id === hovered ? 2 : 1.5}
              vectorEffect="non-scaling-stroke"
              strokeDasharray={r.needsReview ? "6 4" : undefined}
            />
          );
        })}
        {draft && <rect x={draft.x * W} y={draft.y * H} width={draft.w * W} height={draft.h * H} fill="none" style={{ stroke: "var(--al-viewer-ink)" }} strokeWidth={1.5} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />}
      </svg>
      {regions.map((r) => {
        if (many && r.id !== selected && r.id !== hovered) return null;
        const label = labelOf(r);
        if (!label) return null;
        const b = rectFor(r);
        return (
          <motion.span
            key={r.id}
            className="caps pointer-events-none absolute px-1 py-px text-2xs whitespace-nowrap"
            style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, scale: inv, transformOrigin: "0 100%", y: "-100%", backgroundColor: groupColor(r.color), color: "var(--al-ink-inverse)" }}
          >
            {label}
          </motion.span>
        );
      })}
      {sel && selRect && (
        <div className="pointer-events-none absolute" style={{ left: `${selRect.x * 100}%`, top: `${selRect.y * 100}%`, width: `${selRect.w * 100}%`, height: `${selRect.h * 100}%` }}>
          {HANDLES.map((h) => (
            <motion.div
              key={h}
              data-handle={h}
              role="presentation"
              className="pointer-events-auto absolute -m-2 flex size-4 items-center justify-center"
              style={{ left: `${HANDLE_POS[h][0] * 100}%`, top: `${HANDLE_POS[h][1] * 100}%`, scale: inv, cursor: HANDLE_CURSOR[h] }}
            >
              <span data-handle={h} className="block size-2.5 border border-viewer bg-viewer-ink" />
            </motion.div>
          ))}
        </div>
      )}
      {tagFor &&
        createPortal(
          <BoxTagPopover key={tagFor.id} region={item.regions.find((r) => r.id === tagFor.id) ?? null} regionId={tagFor.id} at={tagFor.at} preselect={lastElement} onClose={() => setTagFor(null)} />,
          document.body,
        )}
    </div>
  );
}

/** After drawing: pick the element (the last one used is first; Enter applies it). */
function BoxTagPopover({ region, regionId, at, preselect, onClose }: { region: RegionView | null; regionId: string; at: Pt; preselect: string | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const counts = useMemo(() => new Map((region?.tags ?? []).map((t) => [t.id, 1])), [region]);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [onClose]);
  const left = Math.max(16, Math.min(window.innerWidth - 336, at.x));
  const top = Math.max(16, Math.min(window.innerHeight - 420, at.y + 8));
  return (
    <motion.div
      ref={ref}
      role="dialog"
      aria-label={strings.annotate.tagBox}
      className="fixed z-50 w-80 border border-line bg-canvas text-ink shadow-popover"
      style={{ left, top, transformOrigin: "0 0" }}
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: m.popoverScaleFrom }}
      animate={{ opacity: 1, scale: 1, transition: { duration: m.durFast, ease: m.easeOut } }}
    >
      <TagPicker targets={[{ kind: "region", id: regionId }]} counts={counts} appliesTo="region" initialFacet="elements" preselect={preselect} onDone={onClose} onPicked={onClose} />
    </motion.div>
  );
}
