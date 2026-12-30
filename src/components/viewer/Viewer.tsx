import { generatedName, itemName } from "@/lib/names";
import { keys } from "@/ipc/keys";
import { contextFrame, pieceRect, type Rect } from "@/lib/snipFrame";
import { useQueryClient } from "@tanstack/react-query";
import { isTauri } from "@/lib/platform";
import { WindowControls } from "@/components/shell/WindowControls";
import { AnimatePresence, animate, motion, useMotionValue } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { imageUrls } from "@/ipc/images";
import { useExecute, usePrefetchViewer, useViewerItem } from "@/ipc/queries";
import type { RegionView, ViewerItem } from "@/ipc/types";
import { copyFilePath, copyImage, cropToPiece, openWithDefaultApp, revealInExplorer } from "@/lib/actions";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { isWhole } from "@/lib/snips";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { IconChevron, IconClose, IconCrop, IconFolder, IconImage, IconInfo, IconStar } from "@/components/icons";
import { BoxOverlay } from "./BoxOverlay";
import { InfoPanel } from "./InfoPanel";
import { CropBar, CropEditor, nudged, type CropPointer } from "./CropEditor";
import { StageBar, StageBarButton, StageBarHint, StageBarLine } from "./StageBar";
import { useZoomPan } from "./useZoomPan";
import { Annotator, isSpaceHeld, setPanLocked, type AnnotatorKeys, type AnnotatorPointer } from "@/components/annotate/Annotator";
import { typing } from "@/lib/shortcuts";

const PREVIEW_EDGE = 2560;
const GRID_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", " ", "Delete", "Backspace", "Home", "End", "PageUp", "PageDown"]);

export function Viewer() {
  const viewer = useUiStore((s) => s.viewer);
  return <AnimatePresence>{viewer && <ViewerOverlay key="viewer" assetId={viewer.assetId} regionId={viewer.regionId} from={viewer.from} />}</AnimatePresence>;
}

function ViewerOverlay({ assetId, regionId, from }: { assetId: string; regionId: string | null; from: "grid" | "snip" | "step" }) {
  const q = useViewerItem(assetId);
  const set = useUiStore((s) => s.set);
  const infoOpen = useUiStore((s) => s.infoOpen);
  const result = useUiStore((s) => s.result);
  const prefetch = usePrefetchViewer();
  const reduce = useReduceMotion();
  const m = motionTokens();
  const client = useQueryClient();

  // Next/previous through the visible result set (instant: repeated with the keyboard).
  const index = useMemo(() => {
    if (!result) return -1;
    const id = regionId ?? assetId;
    const i = result.ids.indexOf(id);
    return i >= 0 ? i : result.assetIds.indexOf(assetId);
  }, [result, assetId, regionId]);
  const step = useCallback(
    (d: number) => {
      if (!result || index < 0) return;
      const i = index + d;
      if (i < 0 || i >= result.ids.length) return;
      set({ viewer: { assetId: result.assetIds[i]!, regionId: result.kinds[i] === "r" ? result.ids[i]! : null, from: "step" } });
    },
    [result, index, set],
  );
  // Prefetch the two next and two previous items (data and preview image).
  useEffect(() => {
    if (!result || index < 0) return;
    const imgs: HTMLImageElement[] = [];
    for (const d of [1, 2, -1, -2]) {
      const a = result.assetIds[index + d];
      if (!a) continue;
      void prefetch(a).then(() => {
        const it = client.getQueryData<ViewerItem>(keys.viewer(a));
        if (it) {
          const im = new Image();
          im.src = imageUrls.preview(a, it.contentHash).split("#")[0]!;
          imgs.push(im);
        }
      });
    }
    return () => imgs.forEach((im) => (im.src = ""));
  }, [result, index, prefetch, client]);

  const close = useCallback(() => set({ viewer: null }), [set]);
  // Take focus so keys don't reach the grid underneath; give it back on close.
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus({ preventScroll: true });
    return () => prev?.focus?.({ preventScroll: true });
  }, []);

  return (
    <motion.div
      ref={dialogRef}
      tabIndex={-1}
      className="fixed inset-0 z-40 flex flex-col outline-none"
      role="dialog"
      aria-modal="true"
      aria-label={q.data ? itemName(q.data) : strings.viewer.close}
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: reduce ? 0 : m.durExit, ease: m.easeExit } }}
    >
      <motion.div
        className="absolute inset-0 bg-viewer"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1, transition: { duration: reduce ? 0 : m.durSlow, ease: m.easeOut } }}
      />
      {/* The viewer covers the top bar, so it carries its own caption strip (native window only). */}
      {isTauri() && (
        <div className="drag-region relative z-10 flex shrink-0 justify-end bg-viewer-chrome" style={{ height: "var(--al-titlebar-h)" }} data-tauri-drag-region="deep">
          <WindowControls tone="viewer" />
        </div>
      )}
      {q.data ? (
        <Stage key={regionId ?? assetId} item={q.data} regionId={regionId} from={from} onClose={close} onStep={step} index={index} total={result?.ids.length ?? 0} infoOpen={infoOpen} />
      ) : (
        <div className="relative flex flex-1 items-center justify-center text-viewer-ink-2">{q.isError ? strings.errors.notFound("image") : null}</div>
      )}
    </motion.div>
  );
}

/** A mode of the bar that only art has: its name where there is room, its icon in a narrow window. */
const BAR_MODE = "@max-[820px]:w-8 @max-[820px]:px-0";
function BarModeLabel({ icon, children }: { icon: React.ReactNode; children: string }) {
  return (
    <>
      <span className="@max-[820px]:hidden">{children}</span>
      <span className="hidden @max-[820px]:inline">{icon}</span>
    </>
  );
}

/** A snip in focus takes about half the stage, so the photo around it stays in view. */
const FOCUS_MARGIN = 0.55;

/** What a snip in focus is called: what it marks, then the building. */
function snipName(r: RegionView, item: ViewerItem): string {
  const subjects = r.tags.length ? r.tags.slice(0, 2).map((t) => t.name) : r.label ? [r.label] : [];
  return generatedName(subjects, item.buildings[0]?.name, true);
}

/** The draw bar. Commands that act on a snip wait for one to be selected. */
function DrawBar({ count, selected, panning, onPan, onKey, onDone }: { count: number; selected: boolean; panning: boolean; onPan: () => void; onKey: (key: string, ctrl?: boolean) => void; onDone: () => void }) {
  const a = strings.annotate;
  const waits = !selected && a.needsSnip;
  return (
    <StageBar label={a.mode}>
      <span className="tabular mr-2">{a.boxCount(count)}</span>
      <StageBarHint>{a.dragToDraw}</StageBarHint>
      <StageBarHint>{a.clickToSelect}</StageBarHint>
      <StageBarLine />
      <StageBarButton label={a.hintTag} keys="Enter" waits={waits} onClick={() => onKey("Enter")} />
      <StageBarButton label={a.hintDelete} keys="Del" waits={waits} onClick={() => onKey("Delete")} />
      <StageBarButton label={a.hintDuplicate} keys="Ctrl+D" waits={waits} secondary onClick={() => onKey("d", true)} />
      <StageBarButton label={a.hintBack} keys="[" waits={waits} secondary onClick={() => onKey("[")} />
      <StageBarButton label={a.hintFront} keys="]" waits={waits} secondary onClick={() => onKey("]")} />
      <StageBarButton label={a.hintPan} keys="Space" secondary pressed={panning} onClick={onPan} />
      <StageBarLine />
      <StageBarButton label={a.hintDone} keys="Esc" onClick={onDone} />
    </StageBar>
  );
}

/** Only this part of the image shows; null shows all of it, with room for what overhangs its edges. */
const cutTo = (r: Rect | null) => (r ? `inset(${r.y * 100}% ${(1 - r.x - r.w) * 100}% ${(1 - r.y - r.h) * 100}% ${r.x * 100}%)` : "inset(-10% -10% -10% -10%)");

function Stage({ item, regionId, from, onClose, onStep, index, total, infoOpen }: { item: ViewerItem; regionId: string | null; from: "grid" | "snip" | "step"; onClose: () => void; onStep: (d: number) => void; index: number; total: number; infoOpen: boolean }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const set = useUiStore((s) => s.set);
  const overlayOn = useUiStore((s) => s.overlayOn);
  const annotate = useUiStore((s) => s.annotate);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const execute = useExecute();
  const client = useQueryClient();
  const W = Math.max(1, item.width);
  const H = Math.max(1, item.height);
  const [selectedBox, setSelectedBox] = useState<string | null>(regionId);
  // Art shows as the piece alone (D-169). Snips are places in the photo, so drawing them or
  // looking at one brings the whole photo back, and so does setting the frame.
  const piece = pieceRect(item.crop);
  const [whole, setWhole] = useState(false);
  const [cropping, setCropping] = useState<Rect | null>(null);
  const framed = whole || annotate || cropping || selectedBox ? null : piece;
  const shown = framed ? { x: framed.x * W, y: framed.y * H, w: framed.w * W, h: framed.h * H } : { x: 0, y: 0, w: W, h: H };
  // In annotate mode a drag draws; hold Space to pan.
  const zp = useZoomPan(stageRef, shown, {
    panEnabled: () => {
      const st = useUiStore.getState();
      return st.annotate ? isSpaceHeld() : true;
    },
    reduce,
  });
  const cropPointer = useRef<CropPointer | null>(null);
  const canCrop = item.domain === "art" || !!piece;
  const annotKeys = useRef<AnnotatorKeys | null>(null);
  const annotPointer = useRef<AnnotatorPointer | null>(null);
  const [hoveredBox, setHoveredBox] = useState<string | null>(null);
  const [original, setOriginal] = useState(false);
  const fullOpacity = useMotionValue(from === "snip" && regionId ? 0 : 1);
  const region = item.regions.find((r) => r.id === regionId) ?? null;
  const boxRect = (r: RegionView) => ({ x: (r.rect.x ?? 0) * W, y: (r.rect.y ?? 0) * H, w: (r.rect.w ?? 0) * W, h: (r.rect.h ?? 0) * H });

  // Opening: grow from the card (or from the snip into its place in the full image).
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const card =
      from === "step"
        ? null
        : ([...document.querySelectorAll<HTMLElement>(`[data-card="${CSS.escape(regionId ?? item.id)}"]`)].find((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().width >= 1) ?? null);
    const sr = stage.getBoundingClientRect();
    const target = () => {
      if (region) {
        set({ overlayOn: true });
        zp.zoomToRect(boxRect(region), !reduce, FOCUS_MARGIN);
      } else zp.fit(!reduce);
    };
    if (card && !reduce) {
      const cr = card.getBoundingClientRect();
      const rel = { x: cr.left - sr.left, y: cr.top - sr.top, w: cr.width, h: cr.height };
      if (region) {
        // The card showed the snip inside this much of the photo: start from exactly there.
        const f = contextFrame({ x: region.rect.x ?? 0, y: region.rect.y ?? 0, w: region.rect.w ?? 1, h: region.rect.h ?? 1 }, useUiStore.getState().snipContext, W, H);
        const s0 = rel.w / Math.max(1, f.w * W);
        zp.setInstant({ x: rel.x - f.x * W * s0, y: rel.y - f.y * H * s0, s: s0 });
      } else {
        const s0 = Math.min(rel.w / shown.w, rel.h / shown.h);
        zp.setInstant({ x: rel.x + (rel.w - shown.w * s0) / 2 - shown.x * s0, y: rel.y + (rel.h - shown.h * s0) / 2 - shown.y * s0, s: s0 });
      }
      requestAnimationFrame(target);
    } else {
      if (region) zp.zoomToRect(boxRect(region), false, FOCUS_MARGIN);
      else zp.fit(false);
      if (region) set({ overlayOn: true });
    }
    if (from === "snip" && region) {
      // The snip grows to its place, then the rest of the image fades in.
      void animate(fullOpacity, 1, { duration: reduce ? 0 : m.durSlow, delay: reduce ? 0 : m.glideMove.duration ?? 0.4, ease: m.easeOut });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Between the piece and the whole photo: the view fits what shows now, unless it is on its way
  // to a snip.
  const frameKey = framed ? cutTo(framed) : "";
  const lastFrame = useRef(frameKey);
  useLayoutEffect(() => {
    if (lastFrame.current === frameKey) return;
    lastFrame.current = frameKey;
    if (!selectedBox) zp.fit();
  }, [frameKey, selectedBox, zp]);

  const startCrop = useCallback(() => {
    set({ annotate: false });
    setSelectedBox(null);
    setCropping(pieceRect(item.crop) ?? { x: 0, y: 0, w: 1, h: 1 });
  }, [item.crop, set, setCropping]);
  const saveCrop = useCallback(
    (rect: Rect | null) => {
      setCropping(null);
      setWhole(false);
      const full = !rect || (rect.w >= 1 && rect.h >= 1);
      execute.mutate({ type: "setCrop", frames: [{ assetId: item.id, rect: full ? null : rect }], byHand: true });
    },
    [execute, item.id, setCropping, setWhole],
  );
  const findPiece = async () => {
    if (await cropToPiece(client, [item.id])) {
      setCropping(null);
      setWhole(false);
    }
  };

  // Back to the whole photo, with every snip outlined so another one can be picked.
  const showFull = useCallback(() => {
    setSelectedBox(null);
    set({ overlayOn: true });
    zp.fit();
  }, [set, zp]);
  // The Pan button: drag pans instead of drawing until it is turned off, or draw mode ends.
  const [panning, setPanning] = useState(false);
  useEffect(() => {
    setPanLocked(annotate && panning);
    return () => setPanLocked(false);
  }, [annotate, panning]);
  // Leaving draw mode with a snip still selected would throw it into focus: clear it instead.
  const wasDrawing = useRef(annotate);
  useEffect(() => {
    if (wasDrawing.current && !annotate) {
      setSelectedBox(null);
      setPanning(false);
    }
    wasDrawing.current = annotate;
  }, [annotate]);

  // Load the full original once the zoom goes past the preview's resolution.
  useEffect(() => {
    const unsub = zp.s.on("change", (v) => {
      if (!original && Math.max(W, H) > PREVIEW_EDGE && v * Math.max(W, H) * (window.devicePixelRatio || 1) > PREVIEW_EDGE * 1.05) setOriginal(true);
    });
    return unsub;
  }, [zp.s, original, W, H]);

  // Wheel (non-passive so we can prevent page zoom).
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    el.addEventListener("wheel", zp.onWheel, { passive: false });
    return () => el.removeEventListener("wheel", zp.onWheel);
  }, [zp.onWheel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Text fields and the box tag popover keep their keys.
      if (typing(e) || (e.target instanceof Element && e.target.closest("[data-annotate-popover]"))) return;
      const k = e.key;
      const st = useUiStore.getState();
      if (st.annotate && annotKeys.current?.(e)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (cropping && !e.ctrlKey && !["+", "=", "-", "0"].includes(k)) {
        const to = nudged(cropping, e, zp.s.get(), W, H);
        if (to) setCropping(to);
        else if (k === "Enter") saveCrop(cropping);
        else if (k === "Escape") setCropping(null);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (k === "Escape") {
        if (st.annotate) set({ annotate: false });
        else if (st.infoEditing) set({ infoEditing: false, editSection: null });
        else onClose();
      } else if (k === "ArrowRight" && !st.annotate) onStep(1);
      else if (k === "ArrowLeft" && !st.annotate) onStep(-1);
      else if (k === "i" || k === "I") set({ infoOpen: !st.infoOpen });
      else if ((k === "t" || k === "T") && !e.ctrlKey) set({ infoOpen: true, infoEditing: true, editSection: "tags" });
      else if ((k === "b" || k === "B") && !e.ctrlKey) set({ infoOpen: true, infoEditing: true, editSection: "work" });
      else if ((k === "o" || k === "O") && !e.ctrlKey) set({ overlayOn: !st.overlayOn });
      else if ((k === "a" || k === "A") && !e.ctrlKey) set({ annotate: !st.annotate, overlayOn: true });
      else if ((k === "p" || k === "P") && !e.ctrlKey && pieceRect(item.crop)) setWhole((w) => !w);
      else if ((k === "c" || k === "C") && !e.ctrlKey && canCrop) startCrop();
      else if (k === "0") showFull();
      else if (k === "1") zp.actual();
      else if (k === "+" || k === "=") zp.zoomBy(1.25, undefined, false);
      else if (k === "-") zp.zoomBy(0.8, undefined, false);
      else if ((k === "e" || k === "E") && !e.ctrlKey) void revealInExplorer(item.id);
      else if ((k === "f" || k === "F") && !e.ctrlKey) execute.mutate({ type: "setFavorite", assetIds: [item.id], favorite: !item.favorite });
      else if (k === "Enter" && e.ctrlKey) void openWithDefaultApp(item.id);
      else if ((k === "c" || k === "C") && e.ctrlKey && e.shiftKey) void copyFilePath(item.id);
      else if ((k === "c" || k === "C") && e.ctrlKey) void copyImage(item.id, selectedBox, useUiStore.getState().cropPadding);
      else {
        // Keys the grid underneath would act on (move, open, quick look) stop here.
        if (GRID_KEYS.has(k) || ((k === "a" || k === "A") && e.ctrlKey)) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [item, onClose, onStep, set, zp, execute, selectedBox, showFull, cropping, canCrop, startCrop, saveCrop, W, H]);

  // The snip in focus (opened from a snip card, or picked in the image or the info panel).
  const focused = annotate ? null : (item.regions.find((r) => r.id === selectedBox) ?? null);
  const focusOn = (r: RegionView) => {
    setSelectedBox(r.id);
    set({ overlayOn: true });
    zp.zoomToRect(boxRect(r), true, FOCUS_MARGIN);
  };
  const preview = imageUrls.preview(item.id, item.contentHash).split("#")[0]!;
  const full = imageUrls.original(item.id, item.contentHash).split("#")[0]!;
  const v = strings.viewer;

  return (
    <div className="relative flex min-h-0 flex-1">
      <div className="relative flex min-w-0 flex-1 flex-col">
        <div
          ref={stageRef}
          className={cn("@container relative flex-1 overflow-hidden", (annotate && !panning) || cropping ? "cursor-crosshair" : "cursor-grab active:cursor-grabbing")}
          onPointerDown={(e) => {
            // Presses in portals (the tag popover) bubble here through React: not ours.
            if (!e.currentTarget.contains(e.target as Node)) return;
            if (cropping) return cropPointer.current?.(e);
            // In annotate mode a press beside the image starts a box at its edge.
            if (annotate && !isSpaceHeld() && annotPointer.current) annotPointer.current(e);
            else zp.onPointerDown(e);
          }}
          onDoubleClick={(e) => !annotate && !cropping && zp.onDoubleClick(e)}
          onClick={() => !annotate && setSelectedBox(null)}
        >
          <motion.div className="absolute top-0 left-0" style={{ x: zp.x, y: zp.y, scale: zp.s, width: W, height: H, transformOrigin: "0 0" }}>
            <motion.div className="absolute inset-0" initial={false} animate={{ clipPath: cutTo(framed) }} transition={reduce ? { duration: 0 } : m.glideMove}>
              {/* The snip's own pixels stay visible while the rest of the image fades in. */}
              {region && from === "snip" && (
                <img src={preview} alt="" draggable={false} className="absolute inset-0 h-full w-full select-none" style={{ clipPath: `inset(${(region.rect.y ?? 0) * 100}% ${(1 - (region.rect.x ?? 0) - (region.rect.w ?? 0)) * 100}% ${(1 - (region.rect.y ?? 0) - (region.rect.h ?? 0)) * 100}% ${(region.rect.x ?? 0) * 100}%)` }} />
              )}
              <motion.img src={preview} alt={itemName(item)} draggable={false} className="absolute inset-0 h-full w-full select-none" style={{ opacity: fullOpacity }} />
              {original && <img src={full} alt="" draggable={false} className="absolute inset-0 h-full w-full select-none" />}
              {overlayOn && !annotate && !cropping && (
                <BoxOverlay
                  regions={item.regions.filter((r) => !isWhole(r.rect))}
                  width={W}
                  height={H}
                  scale={zp.s}
                  hovered={hoveredBox}
                  selected={selectedBox}
                  onHover={setHoveredBox}
                  onSelect={(id) => {
                    const r = item.regions.find((x) => x.id === id);
                    if (r) focusOn(r);
                  }}
                />
              )}
            </motion.div>
            {cropping && <CropEditor rect={cropping} onChange={setCropping} width={W} height={H} scale={zp.s} pointerRef={cropPointer} />}
            {annotate && <Annotator item={item} scale={zp.s} selected={selectedBox} onSelect={setSelectedBox} keyRef={annotKeys} pointerRef={annotPointer} onReveal={zp.reveal} />}
          </motion.div>
          {index > 0 && !annotate && !cropping && (
            <button type="button" aria-label={v.previous} onClick={(e) => { e.stopPropagation(); onStep(-1); }} onPointerDown={(e) => e.stopPropagation()} className="absolute top-1/2 left-4 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-viewer-ink-2 opacity-70 transition-[opacity,background-color] duration-[var(--al-dur-fast)] hover:bg-viewer-hover hover:opacity-100">
              <IconChevron dir="left" />
            </button>
          )}
          {index >= 0 && index < total - 1 && !annotate && !cropping && (
            <button type="button" aria-label={v.next} onClick={(e) => { e.stopPropagation(); onStep(1); }} onPointerDown={(e) => e.stopPropagation()} className="absolute top-1/2 right-4 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-viewer-ink-2 opacity-70 transition-[opacity,background-color] duration-[var(--al-dur-fast)] hover:bg-viewer-hover hover:opacity-100">
              <IconChevron dir="right" />
            </button>
          )}
        </div>
        {/* Under the stage, not over it: the image refits to the space that is left. */}
        {annotate && (
          <DrawBar
            count={item.regions.length}
            selected={!!selectedBox && item.regions.some((r) => r.id === selectedBox)}
            panning={panning}
            onPan={() => setPanning((p) => !p)}
            // The bar runs the same handler as the keys, so a button and its key can't drift apart.
            onKey={(key, ctrl) => void annotKeys.current?.(new KeyboardEvent("keydown", { key, ctrlKey: !!ctrl }))}
            onDone={() => set({ annotate: false })}
          />
        )}
        {cropping && <CropBar whole={cropping.w >= 1 && cropping.h >= 1} onFind={() => void findPiece()} onWhole={() => saveCrop(null)} onCancel={() => setCropping(null)} onDone={() => saveCrop(cropping)} />}
        <div role="toolbar" aria-label={v.bar} className="@container relative z-10 shrink-0 border-t border-viewer-line bg-viewer-chrome text-viewer-ink">
          <div className="flex h-14 items-center gap-2 px-4 @max-[820px]:gap-1 [&>button]:shrink-0">
            <Tooltip label={v.close} shortcut="Esc" side="top">
              <Button variant="viewerBar" size="icon" aria-label={v.close} onClick={onClose}>
                <IconClose />
              </Button>
            </Tooltip>
            <span className="ml-2 min-w-0 truncate text-base text-viewer-ink">{focused ? snipName(focused, item) : itemName(item)}</span>
            {total > 0 && index >= 0 && <span className="tabular ml-2 shrink-0 text-sm text-viewer-ink-2">{index + 1} / {total.toLocaleString()}</span>}
            <div className="flex-1" />
            <Tooltip label={focused ? v.showFullHint : v.fit} shortcut="0" side="top">
              <Button variant="viewerBar" size="md" onClick={showFull}>
                {focused ? v.showFull : v.fit}
              </Button>
            </Tooltip>
            <Tooltip label={v.actual} shortcut="1" side="top">
              <Button variant="viewerBar" size="md" onClick={() => zp.actual()}>
                {v.actual}
              </Button>
            </Tooltip>
            {piece && (
              <Tooltip label={whole ? v.showPiece : v.showPhoto} shortcut="P" side="top">
                <Button variant="viewerBar" size="md" className={BAR_MODE} aria-label={v.wholePhoto} aria-pressed={whole} onClick={() => setWhole(!whole)}>
                  <BarModeLabel icon={<IconImage />}>{v.wholePhoto}</BarModeLabel>
                </Button>
              </Tooltip>
            )}
            {canCrop && (
              <Tooltip label={strings.crop.mode} shortcut="C" side="top">
                <Button variant="viewerBar" size="md" className={BAR_MODE} aria-label={strings.crop.action} aria-pressed={!!cropping} onClick={() => (cropping ? setCropping(null) : startCrop())}>
                  <BarModeLabel icon={<IconCrop />}>{strings.crop.action}</BarModeLabel>
                </Button>
              </Tooltip>
            )}
            <Tooltip label={v.overlay} shortcut="O" side="top">
              <Button variant="viewerBar" size="md" aria-pressed={overlayOn} onClick={() => set({ overlayOn: !overlayOn })}>
                {v.overlay}
              </Button>
            </Tooltip>
            <Tooltip label={v.annotate} shortcut="A" side="top">
              <Button variant="viewerBar" size="md" aria-pressed={annotate}
                onClick={() => {
                  setCropping(null);
                  set({ annotate: !annotate, overlayOn: true });
                }}
              >
                {v.annotate}
              </Button>
            </Tooltip>
            <span aria-hidden className="mx-1 h-5 w-px bg-viewer-line" />
            <Tooltip label={item.favorite ? strings.grid.unfavorite : strings.grid.favorite} shortcut="F" side="top">
              <Button variant="viewerBar" size="icon" aria-label={strings.grid.favorite} aria-pressed={item.favorite} className="aria-pressed:border-viewer-line aria-pressed:bg-viewer-hover aria-pressed:text-[var(--al-accent)]" onClick={() => execute.mutate({ type: "setFavorite", assetIds: [item.id], favorite: !item.favorite })}>
                <IconStar filled={item.favorite} />
              </Button>
            </Tooltip>
            <Tooltip label={strings.grid.showInExplorer} shortcut="E" side="top">
              <Button variant="viewerBar" size="icon" aria-label={strings.grid.showInExplorer} onClick={() => void revealInExplorer(item.id)}>
                <IconFolder />
              </Button>
            </Tooltip>
            <Tooltip label={v.info} shortcut="I" side="top">
              <Button variant="viewerBar" size="icon" aria-label={v.info} aria-pressed={infoOpen} onClick={() => set({ infoOpen: !infoOpen })}>
                <IconInfo />
              </Button>
            </Tooltip>
          </div>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {infoOpen && (
          <motion.aside
            className="relative z-10 w-[var(--al-panel-w)] shrink-0 border-l border-viewer-line bg-viewer"
            initial={reduce ? { opacity: 0 } : { x: "100%" }}
            animate={reduce ? { opacity: 1 } : { x: 0 }}
            exit={reduce ? { opacity: 0 } : { x: "100%", transition: { duration: m.durExit * 1.5, ease: m.easeExit } }}
            transition={m.glideSheet}
            aria-label={v.info}
          >
            <InfoPanel
              item={item}
              hoveredBox={hoveredBox}
              selectedBox={selectedBox}
              onHoverBox={setHoveredBox}
              onSelectBox={focusOn}
            />
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
}
