// Annotate mode: draw, select, move, resize (8 handles), nudge, delete, duplicate, z-order.
// Pointer input is hit-tested in JS against the boxes' rects, so even 300 boxes cost one SVG
// and one set of handles. Direct manipulation tracks the pointer 1:1 with no easing
// (apple-design §2); each gesture commits one undoable command on release, nudges after a pause.
import { motion, useTransform, type MotionValue } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { useExecute } from "@/ipc/queries";
import { keys } from "@/ipc/keys";
import type { RegionView, ViewerItem } from "@/ipc/types";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { useRecent } from "@/state/recent";
import { strings } from "@/strings";
import { isWhole } from "@/lib/snips";
import { TagPicker } from "@/components/tagging/TagPicker";
import { groupColor, groupInk } from "@/components/viewer/BoxOverlay";
import { boxAt, contains, fromPoints, HANDLE_CURSOR, HANDLE_POS, HANDLES, minNormSize, moveRect, readingOrder, resizeRect, type Handle, type Pt, type R } from "./geometry";

/** Pointer travel (screen px) before a press becomes a drag. */
const DRAG_THRESHOLD = 3;
/** Arrow-key nudges are saved as one change after this pause. */
const NUDGE_COMMIT_MS = 500;
/** Above this many boxes, only the selected and hovered boxes show labels. */
const LABELS_ALL = 40;
/** Under this screen size a press inside the box moves it (handles would cover it). */
const SMALL_BOX_PX = 40;

// Space held: the stage pans instead of drawing (read by the viewer's pan gate).
let spaceHeld = false;
let panLocked = false;
/** Dragging pans instead of drawing: Space is held, or the Pan button is on. */
export const isSpaceHeld = () => spaceHeld || panLocked;
/** The Pan button in the draw bar: the same as holding Space, until it is turned off. */
export const setPanLocked = (on: boolean) => {
  panLocked = on;
};

export type AnnotatorKeys = (e: KeyboardEvent) => boolean;
export type AnnotatorPointer = (e: React.PointerEvent) => void;

const rectOf = (r: RegionView): R => ({ x: r.rect.x ?? 0, y: r.rect.y ?? 0, w: r.rect.w ?? 0, h: r.rect.h ?? 0 });
const labelOf = (r: RegionView) => r.tags.find((t) => t.facetKey === "elements")?.name ?? r.label ?? r.tags[0]?.name ?? "";

type Live = { id: string; rect: R; base: RegionView[]; committed: boolean };
type Anchor = { x: number; top: number; bottom: number };

export function Annotator({
  item,
  scale,
  selected,
  onSelect,
  keyRef,
  pointerRef,
  onReveal,
}: {
  item: ViewerItem;
  scale: MotionValue<number>;
  selected: string | null;
  onSelect: (id: string | null) => void;
  keyRef?: React.RefObject<AnnotatorKeys | null>;
  /** The stage forwards presses outside the image here, so a box can start at the edge. */
  pointerRef?: React.RefObject<AnnotatorPointer | null>;
  /** Pan a box (image pixels) into view. */
  onReveal?: (r: R) => void;
}) {
  const W = Math.max(1, item.width);
  const H = Math.max(1, item.height);
  const execute = useExecute();
  const client = useQueryClient();
  // The mutation object changes every render; keep the latest in a ref for stable callbacks.
  const exec = useRef(execute);
  useLayoutEffect(() => {
    exec.current = execute;
  });
  const lastElement = useRecent((s) => s.lastElement);
  const rootRef = useRef<HTMLDivElement>(null);
  const inv = useTransform(scale, (v) => 1 / Math.max(0.0001, v));
  const [draft, setDraft] = useState<R | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [pending, setPending] = useState<{ rect: R; id: string | null } | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [overSel, setOverSel] = useState(false);
  const [tagFor, setTagFor] = useState<{ id: string; at: Anchor } | null>(null);
  const nudge = useRef<{ id: string; rect: R; timer: ReturnType<typeof setTimeout> } | null>(null);

  // A whole-photo snip has no box: nothing to draw, move or resize.
  const regions = useMemo(() => item.regions.filter((r) => !isWhole(r.rect)).sort((a, b) => a.zIndex - b.zIndex), [item.regions]);
  // A committed edit shows until the refreshed item arrives (no flash back to the old rect).
  const current = live && (!live.committed || live.base === item.regions) ? live : null;
  const rectFor = useCallback((r: RegionView): R => (current?.id === r.id ? current.rect : rectOf(r)), [current]);
  const sel = regions.find((r) => r.id === selected) ?? null;
  // A drawn box stays visible until the store has it.
  const pendingShown = pending && !(pending.id && item.regions.some((r) => r.id === pending.id)) ? pending : null;
  // The store's minimum (8 px at preview resolution), so a box never grows after saving.
  const minN = useMemo(() => minNormSize(W, H), [W, H]);

  const pt = (e: { clientX: number; clientY: number }): Pt => {
    const b = rootRef.current!.getBoundingClientRect();
    return { x: (e.clientX - b.left) / Math.max(1, b.width), y: (e.clientY - b.top) / Math.max(1, b.height) };
  };
  /** Screen anchor for the tag popover: below the box, or above when there is no room. */
  const anchorFor = (r: R): Anchor => {
    const b = rootRef.current?.getBoundingClientRect();
    if (!b) return { x: 0, top: 0, bottom: 0 };
    return { x: b.left + r.x * b.width, top: b.top + r.y * b.height, bottom: b.top + (r.y + r.h) * b.height };
  };
  const screenSize = (r: R) => Math.min(r.w * W, r.h * H) * scale.get();

  const commit = useCallback(
    (id: string, rect: R) => {
      setLive({ id, rect, base: item.regions, committed: true });
      exec.current.mutateAsync({ type: "updateRegion", regionId: id, patch: { rect } }).catch(() => setLive(null));
    },
    [item.regions],
  );

  const flushNudge = useCallback(() => {
    const n = nudge.current;
    if (!n) return;
    clearTimeout(n.timer);
    nudge.current = null;
    commit(n.id, n.rect);
  }, [commit]);
  const flushRef = useRef(flushNudge);
  useLayoutEffect(() => {
    flushRef.current = flushNudge;
  });
  // Save a pending nudge when annotate mode closes.
  useEffect(() => () => flushRef.current(), []);

  const create = (rect: R) => {
    const at = anchorFor(rect);
    setPending({ rect, id: null });
    exec.current
      .mutateAsync({ type: "createRegion", assetId: item.id, rect, tagIds: [], label: null })
      .then((r) => {
        const id = r.created[0];
        if (!id) return setPending(null);
        // Show the new box at once (the refetch replaces this entry with the stored one).
        client.setQueryData<ViewerItem>(keys.viewer(item.id), (old) =>
          old && !old.regions.some((x) => x.id === id)
            ? { ...old, regions: [...old.regions, { id, rect, label: null, note: null, zIndex: Math.max(0, ...old.regions.map((x) => x.zIndex)) + 1, version: 1, needsReview: false, tags: [], color: null }] }
            : old,
        );
        setPending({ rect, id });
        onSelect(id);
        setTagFor({ id, at });
      })
      .catch(() => setPending(null));
  };

  const begin = (e: React.PointerEvent, fromStage: boolean) => {
    // Events from the tag popover reach here through the React tree (it is a portal): ignore.
    const host = fromStage ? (e.currentTarget as Element) : rootRef.current;
    if (!host?.contains(e.target as Node)) return;
    if (e.button !== 0 || isSpaceHeld() || !rootRef.current) return; // Space or Pan: let the stage pan
    e.stopPropagation();
    flushRef.current();
    const el = (fromStage ? e.currentTarget : rootRef.current) as HTMLElement;
    el.setPointerCapture?.(e.pointerId);
    const p0 = pt(e);
    let handle = fromStage ? undefined : ((e.target as HTMLElement).dataset.handle as Handle | undefined);
    const start = sel ? rectFor(sel) : null;
    // On a small box, a press inside it moves it instead of grabbing a handle.
    if (handle && start && contains(start, p0) && screenSize(start) < SMALL_BOX_PX) handle = undefined;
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
    const detach = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", cancel);
    };
    // An interrupted gesture (pen lifted out of range, system dialog) saves nothing.
    const cancel = () => {
      detach();
      setDraft(null);
      setLive((l) => (l && !l.committed ? null : l));
    };
    const up = () => {
      detach();
      if (!moved) {
        // A click selects the box under the pointer (or clears the selection).
        if (mode !== "resize") onSelect(boxAt(regions, rectFor, p0));
        return;
      }
      if (mode === "draw") {
        setDraft(null);
        if (next && next.w >= minN.w && next.h >= minN.h) create(next);
      } else if (sel && next) commit(sel.id, next);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (e.buttons !== 0 || !rootRef.current?.contains(e.target as Node)) return;
    const p = pt(e);
    const id = boxAt(regions, rectFor, p);
    if (id !== hovered) setHovered(id);
    const inside = !!sel && contains(rectFor(sel), p);
    if (inside !== overSel) setOverSel(inside);
  };

  // Keys, called by the viewer before its own shortcuts. Returns true when handled.
  const onKey = (e: KeyboardEvent): boolean => {
    if (tagFor) return false;
    const k = e.key;
    if (k === " ") {
      spaceHeld = true;
      return true;
    }
    if (k === "Tab" && regions.length > 0) {
      flushRef.current();
      const order = readingOrder(regions, rectFor);
      const i = order.findIndex((r) => r.id === selected);
      const n = order.length;
      const next = order[(i < 0 ? (e.shiftKey ? n - 1 : 0) : i + (e.shiftKey ? -1 : 1) + n) % n]!;
      onSelect(next.id);
      const b = rectFor(next);
      onReveal?.({ x: b.x * W, y: b.y * H, w: b.w * W, h: b.h * H });
      return true;
    }
    if (!sel) return false;
    if (k === "Escape") {
      flushRef.current();
      onSelect(null);
      return true;
    }
    if (k.startsWith("Arrow") && !e.ctrlKey && !e.altKey) {
      // A pending nudge on another box is saved first.
      if (nudge.current && nudge.current.id !== sel.id) flushRef.current();
      // One screen pixel (ten with Shift) at the current zoom.
      const step = (e.shiftKey ? 10 : 1) / Math.max(0.0001, scale.get());
      const dx = k === "ArrowLeft" ? -step / W : k === "ArrowRight" ? step / W : 0;
      const dy = k === "ArrowUp" ? -step / H : k === "ArrowDown" ? step / H : 0;
      const base = nudge.current?.id === sel.id ? nudge.current.rect : rectFor(sel);
      const rect = moveRect(base, dx, dy);
      if (nudge.current) clearTimeout(nudge.current.timer);
      nudge.current = { id: sel.id, rect, timer: setTimeout(() => flushRef.current(), NUDGE_COMMIT_MS) };
      setLive({ id: sel.id, rect, base: item.regions, committed: false });
      return true;
    }
    // Commands below act once per key press, not on key repeat.
    const once = (f: () => void) => {
      if (!e.repeat) f();
      return true;
    };
    if (k === "Delete" || k === "Backspace") {
      return once(() => {
        flushRef.current();
        exec.current.mutate({ type: "deleteRegions", regionIds: [sel.id] });
        onSelect(null);
      });
    }
    if ((k === "d" || k === "D") && (e.ctrlKey || e.metaKey)) {
      return once(() => {
        flushRef.current();
        exec.current
          .mutateAsync({ type: "duplicateRegion", regionId: sel.id })
          .then((r) => r.created[0] && onSelect(r.created[0]))
          .catch(() => {});
      });
    }
    if (k === "]" || k === "[") {
      return once(() => {
        const zs = regions.map((r) => r.zIndex);
        const z = k === "]" ? Math.max(...zs) + 1 : Math.min(...zs) - 1;
        exec.current.mutate({ type: "updateRegion", regionId: sel.id, patch: { rect: null, zIndex: z } });
      });
    }
    if (k === "Enter" || ((k === "t" || k === "T") && !e.ctrlKey)) {
      return once(() => setTagFor({ id: sel.id, at: anchorFor(rectFor(sel)) }));
    }
    return false;
  };
  useLayoutEffect(() => {
    if (keyRef) keyRef.current = onKey;
    if (pointerRef) pointerRef.current = (e) => begin(e, true);
    return () => {
      if (keyRef) keyRef.current = null;
      if (pointerRef) pointerRef.current = null;
    };
  });

  // Space is pressed through onKey; release it here (and when the window loses focus).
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

  // Closing the popover hands focus back to the viewer, so its keys keep working.
  const closeTags = () => {
    rootRef.current?.closest<HTMLElement>("[tabindex=\"-1\"]")?.focus({ preventScroll: true });
    setTagFor(null);
  };

  const selRect = sel ? rectFor(sel) : null;
  const many = regions.length > LABELS_ALL;
  const order = sel ? readingOrder(regions, rectFor) : [];
  const announce = sel ? strings.annotate.selected(labelOf(sel) || strings.annotate.untagged, order.findIndex((r) => r.id === sel.id) + 1, order.length) : "";
  const tagRegion = tagFor ? (item.regions.find((r) => r.id === tagFor.id) ?? null) : null;
  // Preselect the last element only for a box without one (Enter must not toggle it off).
  const preselect = tagRegion?.tags.some((t) => t.facetKey === "elements") ? null : lastElement;

  return (
    <div
      ref={rootRef}
      className="absolute inset-0 touch-none"
      style={{ cursor: overSel ? "move" : "crosshair" }}
      onPointerDown={(e) => begin(e, false)}
      onPointerMove={onPointerMove}
      onPointerLeave={() => {
        setHovered(null);
        setOverSel(false);
      }}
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
        {pendingShown && (
          <rect x={pendingShown.rect.x * W} y={pendingShown.rect.y * H} width={pendingShown.rect.w * W} height={pendingShown.rect.h * H} fill="none" style={{ stroke: "var(--al-viewer-ink)" }} strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
        )}
        {draft && <rect x={draft.x * W} y={draft.y * H} width={draft.w * W} height={draft.h * H} fill="none" style={{ stroke: "var(--al-viewer-ink)" }} strokeWidth={1.5} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />}
      </svg>
      {regions.map((r) => {
        const active = r.id === selected || r.id === hovered;
        if (many && !active) return null;
        const label = labelOf(r);
        if (!label) return null;
        const b = rectFor(r);
        // At the top edge the label sits inside the box so it isn't clipped.
        const inside = b.y < 0.01;
        return (
          <motion.span
            key={r.id}
            data-box-label
            className={active ? "pointer-events-none absolute px-1 py-px text-2xs whitespace-nowrap" : "pointer-events-none absolute max-w-[14em] truncate px-1 py-px text-2xs whitespace-nowrap"}
            style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, scale: inv, transformOrigin: inside ? "0 0" : "0 100%", y: inside ? 0 : "-100%", backgroundColor: groupColor(r.color), color: groupInk(r.color) }}
          >
            {label}
          </motion.span>
        );
      })}
      {sel && selRect && (
        <div className="pointer-events-none absolute" style={{ left: `${selRect.x * 100}%`, top: `${selRect.y * 100}%`, width: `${selRect.w * 100}%`, height: `${selRect.h * 100}%` }}>
          {HANDLES.filter((h) => h.length === 2 || (h === "n" || h === "s" ? selRect.w * W : selRect.h * H) * scale.get() >= SMALL_BOX_PX).map((h) => (
            <motion.div
              key={h}
              data-handle={h}
              role="presentation"
              className="pointer-events-auto absolute -m-2 flex size-4 items-center justify-center"
              style={{ left: `${HANDLE_POS[h][0] * 100}%`, top: `${HANDLE_POS[h][1] * 100}%`, scale: inv, cursor: HANDLE_CURSOR[h] }}
            >
              <span data-handle={h} className="block size-2.5 rounded-xs border border-viewer bg-viewer-ink" />
            </motion.div>
          ))}
        </div>
      )}
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
      {tagFor &&
        createPortal(<BoxTagPopover key={tagFor.id} region={tagRegion} regionId={tagFor.id} at={tagFor.at} preselect={preselect} onClose={closeTags} />, document.body)}
    </div>
  );
}

/** After drawing: pick the element (the last one used is first; Enter applies it). */
function BoxTagPopover({ region, regionId, at, preselect, onClose }: { region: RegionView | null; regionId: string; at: Anchor; preselect: string | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const counts = useMemo(() => new Map((region?.tags ?? []).map((t) => [t.id, 1])), [region]);
  useEffect(() => {
    const inside = (e: Event) => !!ref.current?.contains(e.target as Node);
    const away = (e: PointerEvent) => {
      if (!inside(e)) onClose();
    };
    // Zooming moves the box away from the popover: close it.
    const wheel = (e: WheelEvent) => {
      if (!inside(e)) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("wheel", wheel, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("wheel", wheel, true);
    };
  }, [onClose]);
  // Place below the box, or above it when it doesn't fit; measured, not assumed. The pop-up is
  // as wide as its longest row, so it is placed again whenever its size changes, and it only
  // grows: typing narrows the list, and a pop-up that shrank and grew under the keys would jump.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let widest = 0;
    const place = () => {
      widest = Math.max(widest, el.offsetWidth);
      el.style.minWidth = `${widest}px`;
      const h = el.offsetHeight;
      const w = el.offsetWidth;
      const below = at.bottom + 8;
      const above = at.top - 8 - h;
      const fitsBelow = below + h <= window.innerHeight - 16;
      const top = fitsBelow || above < 16 ? Math.max(16, Math.min(window.innerHeight - 16 - h, below)) : above;
      el.style.left = `${Math.max(16, Math.min(window.innerWidth - 16 - w, at.x))}px`;
      el.style.top = `${top}px`;
      el.style.visibility = "visible";
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [at.x, at.top, at.bottom]);
  return (
    <motion.div
      ref={ref}
      role="dialog"
      aria-label={strings.annotate.tagBox}
      data-annotate-popover
      className="fixed z-50 w-max max-w-[min(44rem,calc(100vw-32px))] min-w-80 overflow-hidden rounded-lg border border-line bg-raised text-ink shadow-popover"
      style={{ left: 0, top: 0, visibility: "hidden" }}
      // Opens after every drawn box: a quick fade, no scale.
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reduce ? 0 : m.durPress, ease: m.easeOut } }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <TagPicker targets={[{ kind: "region", id: regionId }]} counts={counts} appliesTo="region" initialFacet="elements" preselect={preselect} onDone={onClose} onPicked={onClose} />
    </motion.div>
  );
}
