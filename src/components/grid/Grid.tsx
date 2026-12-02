import { useQueries } from "@tanstack/react-query";
import { PersonLink, PlaceLink } from "@/components/Links";
import { useNavigate } from "@tanstack/react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "@/ipc";
import { keys } from "@/ipc/keys";
import { useExecute } from "@/ipc/queries";
import type { CardView, SearchResult } from "@/ipc/types";
import { TRAY_PAD, computeLayout, hitTest, neighbor, positions, type Layout, type LayoutItem } from "@/lib/layout";
import { revealInExplorer } from "@/lib/actions";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { IconClose } from "@/components/icons";
import { Card, captionLines, cardImage } from "./Card";
import { CardMenu } from "./CardMenu";
import { Cover } from "./Cover";
import { ListRow } from "./ListRow";
import { startCardDrag } from "./drag";

const PAGE = 120;
/** Covers are fetched by group, this many at a time. */
const COVER_PAGE = 48;
const GAP_JUSTIFIED = 6;
const GAP_UNIFORM = 12;
/** Rows stand further apart than images in a row, so the gallery doesn't feel packed. */
const ROW_EXTRA = 12;
/** Three caption lines: the work (15 px, the display face), then who it is by and where (12 px). */
const CAPTION_H = 60;
const HEADER_H = 56;
const LIST_ROW_H = 52;

/** Card view models for the pages of items in view, fetched in pages of 120. */
function useCards(result: SearchResult, from: number, to: number): Map<string, CardView> {
  const pages = useMemo(() => {
    const out: number[] = [];
    for (let p = Math.floor(from / PAGE); p <= Math.floor(Math.max(from, to) / PAGE); p++) out.push(p);
    return out;
  }, [from, to]);
  return useQueries({
    queries: pages.map((p) => {
      const ids = result.ids.slice(p * PAGE, (p + 1) * PAGE);
      const kinds = result.kinds.slice(p * PAGE, (p + 1) * PAGE);
      return { queryKey: keys.cards(kinds, ids), queryFn: () => api.cards(kinds, ids), enabled: ids.length > 0, staleTime: Infinity };
    }),
    combine: (results) => {
      const m = new Map<string, CardView>();
      for (const q of results) for (const c of q.data ?? []) m.set(c.id, c);
      return m;
    },
  });
}

/** The first card of each group in view (its cover), fetched by pages of groups. */
function useCoverCards(result: SearchResult, from: number, to: number): Map<string, CardView> {
  const pages = useMemo(() => {
    const out: number[] = [];
    if (to >= from && from >= 0) for (let p = Math.floor(from / COVER_PAGE); p <= Math.floor(to / COVER_PAGE); p++) out.push(p);
    return out;
  }, [from, to]);
  return useQueries({
    queries: pages.map((p) => {
      const groups = result.groups.slice(p * COVER_PAGE, (p + 1) * COVER_PAGE);
      const ids = groups.map((g) => result.ids[g.start]!);
      const kinds = groups.map((g) => result.kinds[g.start] ?? "a").join("");
      return { queryKey: keys.cards(kinds, ids), queryFn: () => api.cards(kinds, ids), enabled: ids.length > 0, staleTime: Infinity };
    }),
    combine: (results) => {
      const m = new Map<string, CardView>();
      for (const q of results) for (const c of q.data ?? []) m.set(c.id, c);
      return m;
    },
  });
}

export type GridHandle = { layout: Layout | null };

export function Grid({
  result,
  onOpen,
  label,
  padding: shownPadding,
  covers = false,
}: {
  result: SearchResult;
  onOpen: (index: number) => void;
  label: string;
  padding?: number;
  /** Draw the result's groups as covers that open (one tile for each) instead of under headers. */
  covers?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const view = useUiStore((s) => s.gridView);
  const size = useUiStore((s) => s.gridSize);
  const captions = useUiStore((s) => s.captions);
  // Snip cards follow the context the layout was computed with (no swap before the reflow).
  const storePadding = useUiStore((s) => s.snipContext);
  const padding = shownPadding ?? storePadding;
  const selection = useUiStore((s) => s.selection);
  const focus = useUiStore((s) => s.focus);
  const openGroup = useUiStore((s) => s.openGroup);
  const set = useUiStore((s) => s.set);
  const toggle = useUiStore((s) => s.toggle);
  const select = useUiStore((s) => s.select);
  const selectRange = useUiStore((s) => s.selectRange);
  const execute = useExecute();
  const navigate = useNavigate();
  const reduce = useReduceMotion();
  const m = motionTokens();

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth - 48));
    ro.observe(el);
    setWidth(el.clientWidth - 48);
    return () => ro.disconnect();
  }, []);

  const captionH = captions && view !== "list" ? CAPTION_H : 0;
  // One work (its own page, or a search that finds only it) is shown as its images, with no cover to open.
  const single = covers && result.groups.length <= 1;
  const asCovers = covers && !single && view !== "list";
  // The open work is remembered by name, so it stays open when the results are sorted again.
  const open = asCovers && openGroup !== null ? result.groups.findIndex((g) => g.label === openGroup) : -1;
  // In the tray only a snip needs words under it (what it marks); the tray names the work.
  const trayCaptions = result.snipCount > 0 && captionH > 0;
  const countOf = (n: number) => (result.snipCount > 0 ? strings.grid.results(n) : strings.grid.count(n, 0));
  const layout = useMemo(
    () =>
      width > 0
        ? computeLayout({
            aspects: result.aspects.map((a) => a ?? 1),
            groups: single ? [] : result.groups,
            covers: asCovers,
            open,
            trayCaptions,
            width,
            view,
            size: view === "uniform" ? size * 1.1 : size,
            gap: view === "uniform" ? GAP_UNIFORM : GAP_JUSTIFIED,
            rowGap: (view === "uniform" ? GAP_UNIFORM : GAP_JUSTIFIED) + ROW_EXTRA,
            // A cover always carries its name, whatever the captions setting says about images.
            captionHeight: asCovers ? CAPTION_H : captionH,
            headerHeight: HEADER_H,
            listRowHeight: LIST_ROW_H,
          })
        : null,
    [result.aspects, result.groups, single, asCovers, open, trayCaptions, width, view, size, captionH],
  );

  // Publish the result set for the viewer's next/previous.
  useEffect(() => {
    set({ result: { kinds: result.kinds, ids: result.ids, assetIds: result.assetIds } });
  }, [result, set]);

  const rows = useMemo(() => layout?.rows ?? [], [layout]);
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual manages its own state
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => rows[i]?.height ?? 100,
    overscan: 3,
    paddingStart: 0,
    paddingEnd: 48,
  });
  useEffect(() => virtualizer.measure(), [layout, virtualizer]);

  const virtualRows = virtualizer.getVirtualItems();
  // The span of items on screen (the open tray's, with covers), and of groups whose covers are.
  const [firstIndex, lastIndex, firstGroup, lastGroup] = useMemo(() => {
    let lo = Infinity;
    let hi = -1;
    let glo = Infinity;
    let ghi = -1;
    for (const vr of virtualRows) {
      const r = rows[vr.index];
      if (r?.kind === "items" && r.items.length > 0) {
        lo = Math.min(lo, r.items[0]!.index);
        hi = Math.max(hi, r.items[r.items.length - 1]!.index);
      } else if (r?.kind === "covers" && r.covers.length > 0) {
        glo = Math.min(glo, r.covers[0]!.group);
        ghi = Math.max(ghi, r.covers[r.covers.length - 1]!.group);
      }
    }
    return [hi < 0 ? 0 : lo, hi < 0 ? 0 : hi, ghi < 0 ? 0 : glo, ghi];
  }, [virtualRows, rows]);
  // Fetch one screen ahead so cards are ready when scrolled to.
  const span = Math.max(40, lastIndex - firstIndex);
  const cards = useCards(result, firstIndex, Math.min(result.ids.length - 1, lastIndex + span));
  const coverCards = useCoverCards(result, firstGroup, lastGroup < 0 ? -1 : Math.min(result.groups.length - 1, lastGroup + 12));

  // Prefetch the thumbnails of the next screen.
  useEffect(() => {
    const ahead: string[] = [];
    for (let i = lastIndex + 1; i < Math.min(result.ids.length, lastIndex + 1 + span); i++) {
      const c = cards.get(result.ids[i]!);
      if (c && c.width > 0) ahead.push(cardImage(c, 0));
    }
    const imgs = ahead.map((src) => {
      const im = new Image();
      im.decoding = "async";
      im.src = src.split("#")[0]!;
      return im;
    });
    return () => imgs.forEach((im) => (im.src = ""));
  }, [lastIndex, span, cards, result.ids]);

  const indexOf = useMemo(() => {
    const m = new Map<string, number>();
    result.ids.forEach((id, i) => m.set(id, i));
    return m;
  }, [result.ids]);

  const onItemPointerDown = useCallback(
    (e: React.PointerEvent, id: string) => {
      if (e.button !== 0) return;
      scrollRef.current?.focus({ preventScroll: true });
      startCardDrag(
        e,
        () => {
          const st = useUiStore.getState();
          const ids = new Set<string>();
          result.ids.forEach((x, i) => {
            if (st.selection.has(x)) ids.add(result.assetIds[i]!);
          });
          const own = result.assetIds[result.ids.indexOf(id)];
          if (own) ids.add(own);
          return [...ids];
        },
        (cmd) => execute.mutate(cmd),
      );
      if (e.shiftKey) selectRange(result.ids, id);
      else if (e.ctrlKey || e.metaKey) toggle(id);
      else if (!selection.has(id) || selection.size > 1) select([id]);
      else set({ focus: id });
    },
    [result.ids, result.assetIds, selectRange, toggle, select, selection, set, execute],
  );

  // Marquee selection in empty space.
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const onBackgroundPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || e.target !== e.currentTarget || !layout) return;
    const el = scrollRef.current!;
    const box = el.getBoundingClientRect();
    const start = { x: e.clientX - box.left - 24 + el.scrollLeft, y: e.clientY - box.top + el.scrollTop - 24 };
    const base = e.ctrlKey || e.metaKey ? new Set(selection) : new Set<string>();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setMarquee({ x0: start.x, y0: start.y, x1: start.x, y1: start.y });
    // A plain click in empty space clears the selection; Ctrl keeps it and adds.
    set({ selection: base });
    const move = (ev: PointerEvent) => {
      const x = ev.clientX - box.left - 24 + el.scrollLeft;
      const y = ev.clientY - box.top + el.scrollTop - 24;
      setMarquee({ x0: start.x, y0: start.y, x1: x, y1: y });
      const rect = { x: Math.min(start.x, x), y: Math.min(start.y, y), w: Math.abs(x - start.x), h: Math.abs(y - start.y) };
      const hits = hitTest(layout, rect).map((i) => result.ids[i]!);
      set({ selection: new Set([...base, ...hits]) });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setMarquee(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  // --- Covers: opening, closing and moving between works -----------------------------------------
  // The cover that was just clicked, and where its row stood. Until the next frame this says that
  // a tray is opening (its images arrive) and lets the clicked cover be held still on screen.
  const [clicked, setAnchor] = useState<{ key: string; top: number; name: string | null } | null>(null);
  // It counts once the layout it asked for is the one being drawn.
  const anchor = clicked && clicked.name === openGroup ? clicked : null;
  const anchorRow = anchor ? rows.find((r) => r.key === anchor.key) : undefined;
  // A tray that closed above the clicked cover would carry the cover up the page with it. The
  // scroll takes up the difference instead, and the rows are placed at once rather than moved.
  const shift = anchor && anchorRow ? anchorRow.top - anchor.top : 0;
  const still = reduce || shift !== 0;
  useLayoutEffect(() => {
    if (!anchor) return;
    const el = scrollRef.current;
    const frame = requestAnimationFrame(() => setAnchor(null));
    if (el && shift !== 0) el.scrollTop += shift;
    else if (el && layout?.tray && anchorRow) {
      // Opened near the foot of the window: bring the cover up so its images are in view.
      if (layout.tray.y + 200 > el.scrollTop + el.clientHeight) el.scrollTo({ top: Math.max(0, anchorRow.top - 8), behavior: reduce ? "auto" : "smooth" });
    }
    return () => cancelAnimationFrame(frame);
  }, [anchor, anchorRow, shift, layout, reduce]);
  const toggleCover = (group: number, rowKey: string, rowTop: number) => {
    const name = result.groups[group]!.label;
    const next = openGroup === name ? null : name;
    setAnchor({ key: rowKey, top: rowTop, name: next });
    set({ openGroup: next });
  };
  // Rows move to their place on a spring with no overshoot; it starts from wherever they are, so
  // a second click part-way through turns them around without a jump.
  const move = still ? { duration: 0 } : m.springMove;
  const tray = layout?.tray;
  const trayGroup = tray ? result.groups[tray.group] : undefined;
  const trayCard = trayGroup ? (coverCards.get(result.ids[trayGroup.start]!) ?? cards.get(result.ids[trayGroup.start]!)) : undefined;
  const trayLines = trayCard ? captionLines({ ...trayCard, kind: "a" }) : ["", "", ""];

  // Keyboard: arrows move focus instantly (no animation), Enter opens, Space quick look.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!layout || result.ids.length === 0) return;
    const cur = focus ? (indexOf.get(focus) ?? -1) : -1;
    const dirs: Record<string, "left" | "right" | "up" | "down"> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
    const dir = dirs[e.key];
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
      const rowIdx = placed.get(next)?.row;
      if (rowIdx !== undefined) virtualizer.scrollToIndex(rowIdx, { align: "auto" });
      return;
    }
    if (e.key === "Enter" && !e.ctrlKey && cur >= 0 && e.target === e.currentTarget) {
      e.preventDefault();
      onOpen(cur);
    } else if (e.key === " " && cur >= 0 && e.target === e.currentTarget) {
      e.preventDefault();
      const id = result.ids[cur]!;
      set({ quickLook: useUiStore.getState().quickLook ? null : id });
    } else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      // With a work open, everything means its images.
      select(trayGroup ? result.ids.slice(trayGroup.start, trayGroup.start + trayGroup.count) : result.ids);
    } else if (e.key === "Escape") {
      // First the selection, then the open work.
      if (useUiStore.getState().selection.size > 0) useUiStore.getState().clearSelection();
      else if (tray) set({ openGroup: null });
    }
  };

  if (result.ids.length === 0) return null;

  const card = (it: LayoutItem, captionsOn: boolean) => {
    const id = result.ids[it.index]!;
    const c = cards.get(id);
    const assetId = result.assetIds[it.index]!;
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
            onPointerDown={(e) => onItemPointerDown(e, id)}
            onOpen={() => onOpen(it.index)}
            onToggleSelect={() => toggle(id)}
            onFavorite={() => c && execute.mutate({ type: "setFavorite", assetIds: [c.assetId], favorite: !c.favorite })}
            onReveal={() => void revealInExplorer(assetId)}
          />
        </CardMenu>
      </div>
    );
  };

  return (
    <div
      ref={scrollRef}
      role="grid"
      aria-label={label}
      aria-rowcount={rows.length}
      aria-multiselectable
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="al-scroll relative h-full outline-none"
    >
      <div className="relative mx-6 mt-6" style={{ height: virtualizer.getTotalSize() }} onPointerDown={onBackgroundPointerDown}>
        {/* The open work's tray. It grows down out of its row of covers and closes back up into it
            (one path, both ways); its height moves on the same spring as the rows it pushes, so
            the two never overlap. Its images are clipped by it while it moves. */}
        <AnimatePresence initial={false} custom={still}>
          {tray && trayGroup && (
            <motion.div
              key={tray.key}
              role="region"
              aria-label={trayGroup.label || strings.grid.noBuilding}
              className="pointer-events-none absolute right-0 left-0 overflow-hidden"
              initial={{ y: tray.y, height: reduce ? tray.h : 0, opacity: reduce ? 0 : 1 }}
              animate={{ y: tray.y, height: tray.h, opacity: 1 }}
              variants={{ gone: (now: boolean) => ({ height: reduce ? tray.h : 0, opacity: reduce ? 0 : 1, transition: now && !reduce ? { duration: 0 } : reduce ? { duration: m.durExit } : m.springMove }) }}
              exit="gone"
              // Held still (a tray closed above), the rows are already in place: the tray still opens.
              transition={reduce ? { duration: m.durBase } : { y: move, height: m.springMove, opacity: { duration: m.durBase } }}
            >
              <div className="absolute inset-x-0 top-2 bottom-0 rounded-xl border border-line-strong bg-surface" />
              {/* The pointer that ties the tray to its cover; it slides when another cover in the row is opened. */}
              <motion.span aria-hidden className="absolute top-0.5 left-0 block size-3.5" initial={false} animate={{ x: tray.pointer - 7 }} transition={move}>
                {/* Turned inside the span that moves, so the slide stays level. */}
                <span className="block size-full rotate-45 border-t border-l border-line-strong bg-surface" />
              </motion.span>
              <div className="pointer-events-auto absolute right-0 left-0 flex items-center gap-3 pr-3" style={{ top: 8, height: 48, paddingLeft: TRAY_PAD }}>
                <span className={cn("min-w-0 truncate font-display text-md", trayGroup.label ? "font-bold text-ink" : "text-ink-3")}>{trayGroup.label || strings.grid.noBuilding}</span>
                <span className="min-w-0 shrink truncate text-sm text-ink-2">
                  {trayCard?.architect && <PersonLink id={trayCard.architect.id} name={trayCard.architect.name} />}
                  {trayCard?.architect && trayLines[2] && ", "}
                  {trayCard && <PlaceLink city={trayCard.city} region={trayCard.region} country={trayCard.country} />}
                </span>
                <span className="tabular shrink-0 text-sm text-ink-3">{countOf(trayGroup.count)}</span>
                <span className="flex-1" />
                {trayCard?.building && (
                  <Button variant="ghost" size="sm" className="shrink-0" onClick={() => void navigate({ to: "/building/$id", params: { id: trayCard.building!.id } })}>
                    {strings.grid.workPage}
                  </Button>
                )}
                <Tooltip label={strings.grid.closeTray} shortcut="Esc">
                  <Button variant="ghost" size="iconSm" className="shrink-0" aria-label={strings.grid.closeTray} onClick={() => set({ openGroup: null })}>
                    <IconClose />
                  </Button>
                </Tooltip>
              </div>
              {virtualRows.map((vr) => {
                const row = rows[vr.index];
                if (!row || row.kind !== "items" || !row.tray) return null;
                // The images arrive just behind the tray, row after row, only when it has just opened
                // (a row that scrolls into view later is simply there).
                const order = Number(row.key.slice(row.key.lastIndexOf("-") + 1)) || 0;
                return (
                  <motion.div
                    key={row.key}
                    role="row"
                    className="absolute right-0 left-0"
                    style={{ top: row.top - tray.y, height: row.height }}
                    initial={anchor && !reduce ? { opacity: 0, y: 8 } : anchor ? { opacity: 0 } : false}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: m.durBase, ease: m.easeOut, delay: reduce ? 0 : 0.06 + Math.min(order, 5) * 0.035 }}
                  >
                    {row.items.map((it) => card(it, trayCaptions))}
                  </motion.div>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
        {virtualRows.map((vr) => {
          const row = rows[vr.index];
          if (!row || row.kind === "trayHead" || (row.kind === "items" && row.tray)) return null;
          if (row.kind === "header") {
            return (
              <div key={row.key} role="row" className="absolute right-0 left-0 flex items-end gap-3 border-b border-line pb-2" style={{ transform: `translateY(${row.top}px)`, height: row.height - 12 }}>
                <h3 className="text-sm font-medium text-ink">{row.label || strings.grid.noGroup}</h3>
                <span className="tabular text-sm text-ink-3">{row.count.toLocaleString()}</span>
              </div>
            );
          }
          if (row.kind === "covers") {
            return (
              <motion.div key={row.key} role="row" className="pointer-events-none absolute right-0 left-0" style={{ height: row.height }} initial={false} animate={{ y: row.top }} transition={move}>
                {row.covers.map((c) => {
                  const g = result.groups[c.group]!;
                  const id = result.ids[c.index]!;
                  return (
                    <div key={c.group} className="pointer-events-auto absolute" style={{ transform: `translateX(${c.x}px)` }}>
                      <Cover
                        card={coverCards.get(id) ?? cards.get(id)}
                        name={g.label}
                        count={c.count}
                        countLabel={countOf(c.count)}
                        width={c.w}
                        imageHeight={row.imageHeight}
                        captionHeight={CAPTION_H}
                        open={c.group === open}
                        padding={padding}
                        onToggle={() => toggleCover(c.group, row.key, row.top)}
                      />
                    </div>
                  );
                })}
              </motion.div>
            );
          }
          return (
            <div key={row.key} role="row" className="pointer-events-none absolute right-0 left-0" style={{ transform: `translateY(${row.top}px)`, height: row.height }}>
              {row.items.map((it) => {
                if (view === "list") {
                  const id = result.ids[it.index]!;
                  const c = cards.get(id);
                  const assetId = result.assetIds[it.index]!;
                  return (
                    <div key={id} className="pointer-events-auto absolute right-0 left-0" style={{ height: it.h }}>
                      <CardMenu card={c} assetId={assetId} id={id}>
                        <ListRow card={c} selected={selection.has(id)} focused={focus === id} onPointerDown={(e) => onItemPointerDown(e, id)} onOpen={() => onOpen(it.index)} padding={0} />
                      </CardMenu>
                    </div>
                  );
                }
                return card(it, captionH > 0);
              })}
            </div>
          );
        })}
        {marquee && (
          <div
            aria-hidden
            className={cn("pointer-events-none absolute border border-brand bg-brand-tint")}
            style={{ left: Math.min(marquee.x0, marquee.x1), top: Math.min(marquee.y0, marquee.y1), width: Math.abs(marquee.x1 - marquee.x0), height: Math.abs(marquee.y1 - marquee.y0) }}
          />
        )}
      </div>
    </div>
  );
}
