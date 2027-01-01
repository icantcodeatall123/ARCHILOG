// Compare: two to four images side by side. Zoom and pan are linked by default, so the same
// detail lines up across photos. Direct manipulation: transforms follow the input with no easing.
import { itemName } from "@/lib/names";
import { WindowBar } from "@/components/shell/WindowBar";
import { Button } from "@/components/ui/button";
import { titleCase } from "@/lib/titleCase";
import { Dialog as D } from "radix-ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useViewerItem } from "@/ipc/queries";
import { imageUrls } from "@/ipc/images";
import type { ViewerItem } from "@/ipc/types";
import { onPinch } from "@/lib/pinch";
import { typing } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { IconClose } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";

/** Zoom relative to fit, and the image point at the pane's center (0..1). */
export type View = { k: number; cx: number; cy: number };
const FIT: View = { k: 1, cx: 0.5, cy: 0.5 };
const MAX_K = 24;

/** Pane transform for a view: scale and top-left offset in pane pixels. */
export function transformFor(v: View, pane: { w: number; h: number }, img: { w: number; h: number }) {
  const fit = Math.min((pane.w - 24) / Math.max(1, img.w), (pane.h - 24) / Math.max(1, img.h));
  const s = fit * v.k;
  return { s, x: pane.w / 2 - v.cx * img.w * s, y: pane.h / 2 - v.cy * img.h * s };
}

/** Zoom by `f` keeping the image point under (px, py) in place. */
export function zoomAt(v: View, f: number, p: { x: number; y: number }, pane: { w: number; h: number }, img: { w: number; h: number }): View {
  const t = transformFor(v, pane, img);
  const u = (p.x - t.x) / (img.w * t.s);
  const w = (p.y - t.y) / (img.h * t.s);
  const k = Math.min(MAX_K, Math.max(1, v.k * f));
  const s2 = t.s * (k / v.k);
  return clampView({ k, cx: u - (p.x - pane.w / 2) / (img.w * s2), cy: w - (p.y - pane.h / 2) / (img.h * s2) });
}

export function clampView(v: View): View {
  // At fit the image is centered; zoomed in, the center can reach the image edges.
  if (v.k <= 1) return FIT;
  return { k: v.k, cx: Math.min(1, Math.max(0, v.cx)), cy: Math.min(1, Math.max(0, v.cy)) };
}

export function Compare() {
  const items = useUiStore((s) => s.compare);
  const set = useUiStore((s) => s.set);
  if (!items || items.length < 2) return null;
  return <CompareView items={items} onClose={() => set({ compare: null })} />;
}

function CompareView({ items, onClose }: { items: { assetId: string; regionId: string | null }[]; onClose: () => void }) {
  const [linked, setLinked] = useState(() => !items.some((it) => it.regionId));
  const [shared, setShared] = useState<View>(FIT);
  const [own, setOwn] = useState<View[]>(() => items.map(() => FIT));
  const set = useUiStore((s) => s.set);
  const viewOf = (i: number) => (linked ? shared : (own[i] ?? FIT));
  const update = useCallback(
    (i: number, f: (v: View) => View) => {
      if (linked) setShared(f);
      else setOwn((o) => o.map((v, j) => (j === i ? f(v) : v)));
    },
    [linked],
  );
  // A pane's starting view (a snip's box) goes to that pane; the first one also seeds the link.
  const init = useCallback((i: number, v: View) => {
    setOwn((o) => o.map((x, j) => (j === i ? v : x)));
    if (i === 0) setShared(v);
  }, []);
  // Keyboard zoom and pan act on every pane when linked, else on the first.
  const center = (f: (v: View) => View) => (linked ? setShared(f) : setOwn((o) => o.map((v, j) => (j === 0 ? f(v) : v))));
  const fitAll = () => {
    setShared(FIT);
    setOwn(items.map(() => FIT));
  };

  useEffect(() => {
    set({ presenting: true });
    return () => set({ presenting: false });
  }, [set]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e)) return;
      if (e.repeat && (e.key === "l" || e.key === "L")) return;
      const k = e.key;
      const nudge = e.shiftKey ? 0.5 : 0.1;
      if (k === "+" || k === "=") center((v) => clampView({ ...v, k: Math.min(MAX_K, v.k * 1.25) }));
      else if (k === "-") center((v) => clampView({ ...v, k: v.k / 1.25 }));
      else if (k === "ArrowLeft") center((v) => clampView({ ...v, cx: v.cx - nudge / v.k }));
      else if (k === "ArrowRight") center((v) => clampView({ ...v, cx: v.cx + nudge / v.k }));
      else if (k === "ArrowUp") center((v) => clampView({ ...v, cy: v.cy - nudge / v.k }));
      else if (k === "ArrowDown") center((v) => clampView({ ...v, cy: v.cy + nudge / v.k }));
      else if (e.key === "l" || e.key === "L") {
        // Unlinking keeps every pane where it is; linking takes the first pane's view.
        if (linked) setOwn(items.map(() => shared));
        else setShared(own[0] ?? FIT);
        setLinked(!linked);
      } else if (e.key === "0") fitAll();
      else if (e.key === "Escape" || e.key === "Tab") return;
      else {
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const cols = items.length === 4 ? 2 : items.length;
  return (
    <D.Root open onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        {/* Focus goes to the screen itself, not its first button: on the close button its tooltip would
            open, and the first Esc would only close the tooltip. */}
        <D.Content
          className="fixed inset-0 z-50 flex flex-col bg-viewer text-viewer-ink outline-none"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.target as HTMLElement | null)?.focus();
          }}
        >
          <D.Title className="sr-only">{titleCase(strings.compare.title(items.length))}</D.Title>
          <WindowBar className="flex h-11 shrink-0 items-center gap-4 pr-4 pl-[max(16px,var(--al-lights-w))] text-xs text-viewer-ink-2">
            <Tooltip label={strings.viewer.close} shortcut="Esc">
              <D.Close asChild>
                <Button variant="viewer" size="icon" aria-label={strings.viewer.close}>
                  <IconClose />
                </Button>
              </D.Close>
            </Tooltip>
            <span>{strings.compare.title(items.length)}</span>
            <div className="flex-1" />
            <Tooltip label={strings.compare.linked} shortcut="L">
              <button type="button" aria-pressed={linked} aria-keyshortcuts="L" onClick={() => (linked ? (setOwn(items.map(() => shared)), setLinked(false)) : (setShared(own[0] ?? FIT), setLinked(true)))} className={cn("flex h-7 items-center rounded-md px-2 hover:bg-viewer-hover hover:text-viewer-ink", linked && "text-viewer-ink underline decoration-[var(--al-accent)] decoration-2 underline-offset-4")}>
                {strings.compare.linked}
              </button>
            </Tooltip>
            <Tooltip label={strings.viewer.fit} shortcut="0">
              <button type="button" aria-keyshortcuts="0" onClick={fitAll} className="flex h-7 items-center rounded-md px-2 hover:bg-viewer-hover hover:text-viewer-ink">
                {strings.viewer.fit}
              </button>
            </Tooltip>
          </WindowBar>
          <div className="grid min-h-0 flex-1 gap-px bg-viewer-line" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {items.map((it, i) => (
              <Pane key={`${it.assetId}-${i}`} assetId={it.assetId} regionId={it.regionId} view={viewOf(i)} onView={(f) => update(i, f)} onInit={(v) => init(i, v)} />
            ))}
          </div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

function Pane({ assetId, regionId, view, onView, onInit }: { assetId: string; regionId: string | null; view: View; onView: (f: (v: View) => View) => void; onInit: (v: View) => void }) {
  const q = useViewerItem(assetId);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1, h: 1 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const item = q.data;
  return (
    <div ref={ref} className="relative min-h-0 overflow-hidden bg-viewer" data-testid="compare-pane">
      {item ? <PaneImage item={item} regionId={regionId} size={size} view={view} onView={onView} onInit={onInit} /> : null}
    </div>
  );
}

function PaneImage({ item, regionId, size, view, onView, onInit }: { item: ViewerItem; regionId: string | null; size: { w: number; h: number }; view: View; onView: (f: (v: View) => View) => void; onInit: (v: View) => void }) {
  const img = { w: Math.max(1, item.width), h: Math.max(1, item.height) };
  const t = transformFor(view, size, img);
  const area = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  // A snip opens zoomed to its box (once).
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const r = item.regions.find((x) => x.id === regionId);
    if (!r) return;
    const w = r.rect.w ?? 1;
    const h = r.rect.h ?? 1;
    onInit(clampView({ k: Math.min(MAX_K, 0.7 / Math.max(w, h)), cx: (r.rect.x ?? 0) + w / 2, cy: (r.rect.y ?? 0) + h / 2 }));
  }, [item, regionId, onInit]);
  // Wheel zooms at the cursor (non-passive so the page doesn't scroll).
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = el.getBoundingClientRect();
      const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      onView((v) => zoomAt(v, f, { x: e.clientX - b.left, y: e.clientY - b.top }, size, img));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    const unpinch = onPinch(el, (f, at) => onView((v) => zoomAt(v, f, at, size, img)));
    return () => {
      el.removeEventListener("wheel", onWheel);
      unpinch();
    };
  });
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture?.(e.pointerId);
    let last = { x: e.clientX, y: e.clientY };
    const move = (ev: PointerEvent) => {
      if (!(ev.buttons & 1)) return up();
      const dx = ev.clientX - last.x;
      const dy = ev.clientY - last.y;
      last = { x: ev.clientX, y: ev.clientY };
      onView((v) => {
        const s = transformFor(v, size, img).s;
        return clampView({ k: v.k, cx: v.cx - dx / (img.w * s), cy: v.cy - dy / (img.h * s) });
      });
    };
    const up = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("lostpointercapture", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("lostpointercapture", up);
  };
  const caption = itemName(item);
  return (
    <div
      ref={area}
      className="absolute inset-0 cursor-grab touch-none active:cursor-grabbing"
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        const b = e.currentTarget.getBoundingClientRect();
        onView((v) => (v.k > 1 ? clampView({ ...v, k: 1 }) : zoomAt(v, 3, { x: e.clientX - b.left, y: e.clientY - b.top }, size, img)));
      }}
    >
      <img
        src={imageUrls.preview(item.id, item.contentHash).split("#")[0]}
        alt={itemName(item)}
        draggable={false}
        className="absolute top-0 left-0 max-w-none select-none"
        style={{ width: img.w, height: img.h, transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`, transformOrigin: "0 0" }}
      />
      <div className="absolute inset-x-0 bottom-0 truncate bg-viewer-chrome px-3 py-1.5 text-xs text-viewer-ink-2" title={caption}>
        {caption}
      </div>
    </div>
  );
}
