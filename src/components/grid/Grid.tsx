import { useQueries } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence, animate, motion, useMotionValue, type Transition } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "@/ipc";
import { keys } from "@/ipc/keys";
import { useExecute, useProjects } from "@/ipc/queries";
import type { CardView, SearchResult } from "@/ipc/types";
import { computeLayout, hitTest, neighbor, positions, type LayoutItem, type LayoutRow } from "@/lib/layout";
import { revealInExplorer } from "@/lib/actions";
import { motionTokens, useReduceMotion, type MotionTokens } from "@/lib/motion";
import { command, modified, shownPath } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { selectedAssetIds, useUiStore, type GridView } from "@/state/ui";
import { ANONYMOUS_GROUP, groupName } from "@/lib/works";
import { strings } from "@/strings";
import { useBrowse, workQuery } from "@/components/Links";
import { Count } from "@/components/ui/count";
import { Card, cardImage, type CardActions } from "./Card";
import { CardMenu } from "./CardMenu";
import { WorkEditor } from "@/components/edit/WorkEditor";
import { Cover } from "./Cover";
import { ListRow } from "./ListRow";
import { Tray } from "./Tray";
import { startCardDrag } from "./drag";

const PAGE = 120;
const COVER_PAGE = 48;
const GAP_JUSTIFIED = 6;
const GAP_UNIFORM = 12;
/** Rows stand further apart than the images in a row. */
const ROW_EXTRA = 12;
/** Three caption lines: the work, then who it is by and where. */
const CAPTION_H = 64;
const HEADER_H = 56;
const LIST_ROW_H = 52;
/** Opening, swapping and closing a tray move much of the page: they run this much slower than the app's motion (D-102). */
const SLOW = 1.15;

function coverMotion(): MotionTokens {
  const t = motionTokens();
  const glide = (t.glideMove as { duration?: number }).duration ?? 0.4;
  return { ...t, durExit: t.durExit * SLOW, durFast: t.durFast * SLOW, durBase: t.durBase * SLOW, glideMove: { ...t.glideMove, duration: glide * SLOW } as Transition };
}

const byId = (results: { data?: CardView[] }[]) => {
  const out = new Map<string, CardView>();
  for (const q of results) for (const c of q.data ?? []) out.set(c.id, c);
  return out;
};

/** Card view models for items `from..to` of a list, fetched a page at a time. */
function usePagedCards(kinds: string, ids: string[], from: number, to: number, page: number): Map<string, CardView> {
  const first = Math.floor(Math.max(0, from) / page);
  const count = to < from ? 0 : Math.floor(to / page) - first + 1;
  return useQueries({
    queries: Array.from({ length: count }, (_, i) => {
      const at = (first + i) * page;
      const pageIds = ids.slice(at, at + page);
      const pageKinds = kinds.slice(at, at + page);
      return { queryKey: keys.cards(pageKinds, pageIds), queryFn: () => api.cards(pageKinds, pageIds), enabled: pageIds.length > 0, staleTime: Infinity };
    }),
    combine: byId,
  });
}

/**
 * A row of covers at its place in the page, with the open work's tray under it. It is moved by a
 * value animated here, started in the same moment as the tray's edges and the page's offset, so
 * all of them keep one clock: left to Motion, a position starts on the compositor at once while a
 * height waits for the next frame, and after a late frame the rows run ahead of the tray's edge.
 */
function SlideRow({ top, from, glide, children }: { top: number; from: number | undefined; glide: Transition | null; children: React.ReactNode }) {
  const y = useMotionValue(from ?? top);
  useLayoutEffect(() => {
    if (!glide) {
      y.stop();
      y.set(top);
      return;
    }
    if (y.get() === top && !y.isAnimating()) return;
    const run = animate(y, top, glide);
    return () => run.stop();
  }, [top, glide, y]);
  return (
    <motion.div className="pointer-events-none absolute inset-x-0" style={{ y }}>
      {children}
    </motion.div>
  );
}

/** What stood where when a cover was pressed or the tray closed, kept while the page moves to its new arrangement. */
type Move = { key: string; top: number; name: string | null; scroll: number; tops: Map<string, number>; held: Set<string> };

type ItemsRow = Extract<LayoutRow, { kind: "items" }>;
const inTray = (row: LayoutRow) => row.kind === "items" && row.tray !== undefined;

export function Grid({
  result,
  onOpen,
  label,
  padding: shownPadding,
  covers = false,
  view: fixedView,
}: {
  result: SearchResult;
  onOpen: (index: number) => void;
  label: string;
  padding?: number;
  /** Draw the result's groups as covers that open, instead of under headers. */
  covers?: boolean;
  /** A view this grid always uses, whatever the library's is (the atlas: every tile the same size). */
  view?: GridView;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const storeView = useUiStore((s) => s.gridView);
  const view = fixedView ?? storeView;
  const size = useUiStore((s) => s.gridSize);
  const captions = useUiStore((s) => s.captions);
  const storePadding = useUiStore((s) => s.snipContext);
  const padding = shownPadding ?? storePadding;
  const selection = useUiStore((s) => s.selection);
  const focus = useUiStore((s) => s.focus);
  const openGroup = useUiStore((s) => s.openGroup);
  const set = useUiStore((s) => s.set);
  const toggle = useUiStore((s) => s.toggle);
  const select = useUiStore((s) => s.select);
  const selectRange = useUiStore((s) => s.selectRange);
  const { mutate } = useExecute();
  const browse = useBrowse();
  const projects = useProjects();
  const [editingWork, setEditingWork] = useState<string | null>(null);
  const editedWork = editingWork ? projects.data?.find((p) => p.id === editingWork) : undefined;
  const reduce = useReduceMotion();
  const m = useMemo(coverMotion, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      const next = { width: el.clientWidth - 48, height: el.clientHeight };
      setBox((b) => (b.width === next.width && b.height === next.height ? b : next));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);

  const captionH = captions && view !== "list" ? CAPTION_H : 0;
  // A result with one work (or none) is shown as its images, with no cover to open.
  const single = covers && result.groups.length <= 1;
  const asCovers = covers && !single && view !== "list";
  // The open work is remembered by name, so it stays open when the results are sorted again.
  const open = asCovers && openGroup !== null ? result.groups.findIndex((g) => g.label === openGroup) : -1;
  // In the tray only a snip needs words under it (what it marks).
  const trayCaptions = result.snipCount > 0 && captionH > 0;
  const layout = useMemo(() => {
    if (box.width <= 0) return null;
    const gap = view === "uniform" ? GAP_UNIFORM : GAP_JUSTIFIED;
    return computeLayout({
      aspects: result.aspects.map((a) => a ?? 1),
      groups: single ? [] : result.groups,
      covers: asCovers,
      open,
      trayCaptions,
      width: box.width,
      view,
      size: view === "uniform" ? size * 1.1 : size,
      gap,
      rowGap: gap + ROW_EXTRA,
      // A cover always carries its name, whatever the captions setting says about images.
      captionHeight: asCovers ? CAPTION_H : captionH,
      headerHeight: HEADER_H,
      listRowHeight: LIST_ROW_H,
    });
  }, [result.aspects, result.groups, single, asCovers, open, trayCaptions, box.width, view, size, captionH]);

  // The viewer steps through this result.
  useEffect(() => {
    set({ result: { kinds: result.kinds, ids: result.ids, assetIds: result.assetIds } });
  }, [result, set]);

  const rows = useMemo(() => layout?.rows ?? [], [layout]);
  const rowAt = useMemo(() => new Map(rows.map((r) => [r.key, r])), [rows]);
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual manages its own state
  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: (i) => rows[i]?.height ?? 100, overscan: 3, paddingEnd: 48 });
  useEffect(() => virtualizer.measure(), [layout, virtualizer]);
  const virtualRows = virtualizer.getVirtualItems();
  const visible = useMemo(() => virtualRows.map((vr) => rows[vr.index]).filter((r) => r !== undefined), [virtualRows, rows]);

  // The items and the groups in view, to fetch their cards (one screen of items ahead).
  const [firstIndex, lastIndex, firstGroup, lastGroup] = useMemo(() => {
    let lo = Infinity;
    let hi = -1;
    let glo = Infinity;
    let ghi = -1;
    for (const r of visible) {
      if (r.kind === "items" && r.items.length > 0) {
        lo = Math.min(lo, r.items[0]!.index);
        hi = Math.max(hi, r.items.at(-1)!.index);
      } else if (r.kind === "covers" && r.covers.length > 0) {
        glo = Math.min(glo, r.covers[0]!.group);
        ghi = Math.max(ghi, r.covers.at(-1)!.group);
      }
    }
    return [hi < 0 ? 0 : lo, hi < 0 ? 0 : hi, ghi < 0 ? 0 : glo, ghi];
  }, [visible]);
  const span = Math.max(40, lastIndex - firstIndex);
  const cards = usePagedCards(result.kinds, result.ids, firstIndex, Math.min(result.ids.length - 1, lastIndex + span), PAGE);
  const firsts = useMemo(() => ({ ids: result.groups.map((g) => result.ids[g.start]!), kinds: result.groups.map((g) => result.kinds[g.start] ?? "a").join("") }), [result]);
  const coverCards = usePagedCards(firsts.kinds, firsts.ids, firstGroup, lastGroup < 0 ? -1 : Math.min(result.groups.length - 1, lastGroup + 12), COVER_PAGE);

  // The thumbnails of the next screen are fetched ahead.
  useEffect(() => {
    const imgs: HTMLImageElement[] = [];
    for (let i = lastIndex + 1; i < Math.min(result.ids.length, lastIndex + 1 + span); i++) {
      const c = cards.get(result.ids[i]!);
      if (!c || c.width === 0) continue;
      const im = new Image();
      im.decoding = "async";
      im.src = cardImage(c, 0).split("#")[0]!;
      imgs.push(im);
    }
    return () => imgs.forEach((im) => (im.src = ""));
  }, [lastIndex, span, cards, result.ids]);

  const indexOf = useMemo(() => new Map(result.ids.map((id, i) => [id, i])), [result.ids]);

  const openItem = useRef(onOpen);
  useEffect(() => {
    openItem.current = onOpen;
  });
  const onItemPointerDown = useCallback(
    (e: React.PointerEvent, id: string) => {
      if (e.button !== 0) return;
      scrollRef.current?.focus({ preventScroll: true });
      startCardDrag(e, () => selectedAssetIds(id), (cmd) => mutate(cmd));
      const picked = useUiStore.getState().selection;
      if (e.shiftKey) selectRange(result.ids, id);
      else if (command(e)) toggle(id);
      else if (!picked.has(id) || picked.size > 1) select([id]);
      else set({ focus: id });
    },
    [result.ids, selectRange, toggle, select, set, mutate],
  );
  const actions = useMemo<CardActions>(
    () => ({
      pointerDown: onItemPointerDown,
      open: (index) => openItem.current(index),
      toggle,
      favorite: (c) => mutate({ type: "setFavorite", assetIds: [c.assetId], favorite: !c.favorite }),
      reveal: (assetId) => void revealInExplorer(assetId),
    }),
    [onItemPointerDown, toggle, mutate],
  );

  // A drag in empty space selects what it crosses; a click there clears the selection (Ctrl keeps it).
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const onBackgroundPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || e.target !== e.currentTarget || !layout) return;
    const list = e.currentTarget;
    const at = (ev: { clientX: number; clientY: number }) => {
      const r = list.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };
    const start = at(e);
    const base = command(e) ? new Set(selection) : new Set<string>();
    list.setPointerCapture(e.pointerId);
    setMarquee({ x0: start.x, y0: start.y, x1: start.x, y1: start.y });
    set({ selection: base });
    const move = (ev: PointerEvent) => {
      const { x, y } = at(ev);
      setMarquee({ x0: start.x, y0: start.y, x1: x, y1: y });
      const hits = hitTest(layout, { x: Math.min(start.x, x), y: Math.min(start.y, y), w: Math.abs(x - start.x), h: Math.abs(y - start.y) });
      set({ selection: new Set([...base, ...hits.map((i) => result.ids[i]!)]) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setMarquee(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // Covers. Opening a work brings its row to the top of the window (D-103); closing leaves the
  // page where it is, unless the window was down among the images, when it comes back to the row.
  // The scroll is set at once and the whole page is offset by the same amount, then eased back to
  // nothing with the rows: what is seen is the page gliding from how it was to how it is.
  const tray = layout?.tray;
  const trayGroup = tray ? result.groups[tray.group] : undefined;
  const [moving, setMoving] = useState<Move | null>(null);
  // It counts once the layout it asked for is the one being drawn.
  const anchor = moving && moving.name === openGroup ? moving : null;
  const anchorRow = anchor ? rowAt.get(anchor.key) : undefined;
  const offset = useMotionValue(0);
  const applied = useRef<Move | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!anchor || !anchorRow || !el || applied.current === anchor) return;
    applied.current = anchor;
    const kept = anchor.scroll + anchorRow.top - anchor.top;
    el.scrollTop = Math.max(0, anchor.name !== null ? anchorRow.top : Math.min(kept, anchorRow.top));
    // Whatever the scroll did (ours, or the browser's when the page grew shorter under it).
    const jump = el.scrollTop - anchor.scroll;
    if (jump !== 0 && !reduce) {
      offset.set(offset.get() + jump);
      animate(offset, 0, m.glideMove);
    }
  }, [anchor, anchorRow, reduce, offset, m]);
  useEffect(() => {
    if (!moving) return;
    const done = setTimeout(() => setMoving(null), 600 * SLOW);
    return () => clearTimeout(done);
  }, [moving]);
  const startMove = (name: string | null, row: LayoutRow) => {
    const tops = new Map<string, number>();
    for (const r of rows) if (r.kind === "covers") tops.set(r.key, r.top);
    // Rows in view stay drawn while the page moves, and the open tray's row until it has closed.
    const held = new Set(moving?.held);
    for (const r of visible) if (r.kind === "covers") held.add(r.key);
    if (tray) held.add(tray.row);
    setMoving({ key: row.key, top: row.top, name, scroll: scrollRef.current?.scrollTop ?? 0, tops, held });
    set({ openGroup: name });
  };
  const closeTray = () => {
    const row = tray && rowAt.get(tray.row);
    if (row) startMove(null, row);
  };

  // Arrows move the selection at once; Enter opens, Space is quick look, Esc clears then closes.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!layout || result.ids.length === 0) return;
    const cur = focus ? (indexOf.get(focus) ?? -1) : -1;
    const dir = ({ ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" } as const)[e.key];
    if (dir) {
      // With covers, the arrows walk the images of the open work; a cover is a button of its own.
      if (asCovers && !trayGroup) return;
      e.preventDefault();
      const placed = positions(layout);
      let next = neighbor(layout, placed.has(cur) ? cur : -1, dir, result.ids.length);
      if (trayGroup) next = placed.has(cur) ? Math.min(trayGroup.start + trayGroup.count - 1, Math.max(trayGroup.start, next)) : trayGroup.start;
      const id = result.ids[next];
      if (!id) return;
      if (e.shiftKey) selectRange(result.ids, id);
      else select([id]);
      const row = placed.get(next)?.row;
      if (row !== undefined) virtualizer.scrollToIndex(row, { align: "auto" });
    } else if (e.key === "Enter" && !modified(e) && cur >= 0 && e.target === e.currentTarget) {
      e.preventDefault();
      onOpen(cur);
    } else if (e.key === " " && cur >= 0 && e.target === e.currentTarget) {
      e.preventDefault();
      set({ quickLook: useUiStore.getState().quickLook ? null : result.ids[cur]! });
    } else if (e.key === "a" && command(e)) {
      e.preventDefault();
      select(trayGroup ? result.ids.slice(trayGroup.start, trayGroup.start + trayGroup.count) : result.ids);
    } else if (e.key === "Escape") {
      if (useUiStore.getState().selection.size > 0) useUiStore.getState().clearSelection();
      else closeTray();
    }
  };

  if (result.ids.length === 0) return null;

  const shown = [...visible];
  for (const key of new Set([...(anchor?.held ?? []), ...(tray ? [tray.row] : [])])) {
    const row = rowAt.get(key);
    if (row && !visible.includes(row)) shown.push(row);
  }
  const glide = reduce ? null : m.glideMove;
  const countOf = (n: number) => (result.snipCount > 0 ? strings.grid.results(n) : strings.grid.count(n, 0));
  const titleStarts = new Set(covers ? result.groups.map((g) => g.start) : []);

  const card = (it: LayoutItem, captionsOn: boolean) => {
    const id = result.ids[it.index]!;
    const c = cards.get(id);
    const assetId = result.assetIds[it.index]!;
    // Grouped by work, the first image of a group is the work's title image (D-144).
    const medal = !!c?.prominent && titleStarts.has(it.index);
    return (
      <div key={id} className="pointer-events-auto absolute" style={{ transform: `translate(${it.x}px, ${it.y}px)` }}>
        <CardMenu card={c} assetId={assetId} id={id}>
          <Card
            card={c}
            width={it.w}
            height={it.h}
            selected={selection.has(id)}
            focused={focus === id}
            captions={captionsOn}
            captionHeight={captionH}
            fit={view === "uniform" ? "contain" : "cover"}
            padding={padding}
            id={id}
            index={it.index}
            assetId={assetId}
            actions={actions}
            medal={medal}
          />
        </CardMenu>
      </div>
    );
  };

  return (
    <>
      <div ref={scrollRef} role="grid" aria-label={label} aria-rowcount={rows.length} aria-multiselectable tabIndex={0} onKeyDown={onKeyDown} className="al-scroll relative h-full outline-none">
        {/* While a work is open the page is long enough for its row to reach the top of the window. */}
        <motion.div
          className="relative mx-6 mt-6"
          style={{ height: Math.max(virtualizer.getTotalSize(), tray ? (rowAt.get(tray.row)?.top ?? 0) + box.height : 0), y: offset }}
          onPointerDown={onBackgroundPointerDown}
        >
          {shown.map((row) => {
            if (inTray(row)) return null;
            if (row.kind === "header") {
              return (
                <div key={row.key} role="row" className="absolute inset-x-0 flex items-end border-b border-line pb-2" style={{ transform: `translateY(${row.top}px)`, height: row.height - 12 }}>
                  <span className="flex min-w-0 items-baseline text-md">
                    <h3 className={cn("min-w-0 truncate font-display font-bold", row.label ? "text-ink" : "text-ink-3")}>{row.label === ANONYMOUS_GROUP ? strings.grid.elementImages : shownPath(row.label) || strings.grid.noGroup}</h3>
                    <Count value={row.count} />
                  </span>
                </div>
              );
            }
            if (row.kind === "covers") {
              return (
                // A row that comes into view while the page is moving starts from where it stood.
                <SlideRow key={row.key} top={row.top} from={anchor && !reduce ? anchor.tops.get(row.key) : undefined} glide={glide}>
                  <div role="row" className="relative" style={{ height: row.height }}>
                    {row.covers.map((c) => {
                      const g = result.groups[c.group]!;
                      const id = result.ids[c.index]!;
                      const coverCard = coverCards.get(id) ?? cards.get(id);
                      const workId = g.label && g.label !== ANONYMOUS_GROUP ? coverCard?.building?.id : undefined;
                      return (
                        <div key={c.group} className="pointer-events-auto absolute" style={{ transform: `translateX(${c.x}px)` }}>
                          <Cover
                            card={coverCard}
                            name={g.label === ANONYMOUS_GROUP ? strings.grid.elementImages : g.label}
                            count={c.count}
                            countLabel={countOf(c.count)}
                            width={c.w}
                            imageHeight={row.imageHeight}
                            captionHeight={CAPTION_H}
                            open={c.group === open}
                            padding={padding}
                            onToggle={() => startMove(openGroup === g.label ? null : g.label, row)}
                            onShowOnly={g.label === ANONYMOUS_GROUP ? () => browse("is:element", strings.grid.elementImages) : g.label ? () => browse(workQuery(g.label), g.label) : undefined}
                            onEdit={workId ? () => setEditingWork(workId) : undefined}
                          />
                        </div>
                      );
                    })}
                  </div>
                  <AnimatePresence initial={false}>
                    {tray?.row === row.key && trayGroup && (
                      <Tray
                        key={tray.key}
                        tray={tray}
                        top={tray.y - row.top}
                        width={layout?.width ?? 0}
                        label={groupName(trayGroup.label)}
                        rows={visible.filter((r): r is ItemsRow => inTray(r))}
                        renderItem={(it) => card(it, trayCaptions)}
                        fresh={!!anchor}
                        motionTokens={m}
                        reduce={reduce}
                      />
                    )}
                  </AnimatePresence>
                </SlideRow>
              );
            }
            return (
              <div key={row.key} role="row" className="pointer-events-none absolute inset-x-0" style={{ transform: `translateY(${row.top}px)`, height: row.height }}>
                {row.items.map((it) => {
                  if (view !== "list") return card(it, captionH > 0);
                  const id = result.ids[it.index]!;
                  const c = cards.get(id);
                  return (
                    <div key={id} className="pointer-events-auto absolute inset-x-0" style={{ height: it.h }}>
                      <CardMenu card={c} assetId={result.assetIds[it.index]!} id={id}>
                        <ListRow card={c} selected={selection.has(id)} focused={focus === id} onPointerDown={(e) => onItemPointerDown(e, id)} onOpen={() => onOpen(it.index)} padding={0} />
                      </CardMenu>
                    </div>
                  );
                })}
              </div>
            );
          })}
          {marquee && (
            <div
              aria-hidden
              className="al-redline pointer-events-none absolute bg-brand-tint"
              style={{ left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1), width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0) }}
            />
          )}
        </motion.div>
      </div>
      {/* Outside the grid, so keys typed in the dialog do not reach the grid's own keys through the portal. */}
      {editedWork && <WorkEditor key={editedWork.id} work={editedWork} open onOpenChange={(o) => !o && setEditingWork(null)} />}
    </>
  );
}
