import { useQueries } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "@/ipc";
import { keys } from "@/ipc/keys";
import { useExecute } from "@/ipc/queries";
import type { CardView, SearchResult } from "@/ipc/types";
import { computeLayout, hitTest, neighbor, positions, type Layout } from "@/lib/layout";
import { revealInExplorer } from "@/lib/actions";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Caption, Card, cardImage } from "./Card";
import { CardMenu } from "./CardMenu";
import { ListRow } from "./ListRow";
import { startCardDrag } from "./drag";

const PAGE = 120;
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

export type GridHandle = { layout: Layout | null };

export function Grid({
  result,
  onOpen,
  label,
  padding: shownPadding,
  joined = false,
}: {
  result: SearchResult;
  onOpen: (index: number) => void;
  label: string;
  padding?: number;
  /** Draw the result's groups as joined blocks (one outline around each) instead of under headers. */
  joined?: boolean;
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
  const set = useUiStore((s) => s.set);
  const toggle = useUiStore((s) => s.toggle);
  const select = useUiStore((s) => s.select);
  const selectRange = useUiStore((s) => s.selectRange);
  const execute = useExecute();

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth - 48));
    ro.observe(el);
    setWidth(el.clientWidth - 48);
    return () => ro.disconnect();
  }, []);

  const captionH = captions && view !== "list" ? CAPTION_H : 0;
  const layout = useMemo(
    () =>
      width > 0
        ? computeLayout({
            aspects: result.aspects.map((a) => a ?? 1),
            groups: result.groups,
            joined,
            width,
            view,
            size: view === "uniform" ? size * 1.1 : size,
            gap: view === "uniform" ? GAP_UNIFORM : GAP_JUSTIFIED,
            rowGap: (view === "uniform" ? GAP_UNIFORM : GAP_JUSTIFIED) + ROW_EXTRA,
            captionHeight: captionH,
            headerHeight: HEADER_H,
            listRowHeight: LIST_ROW_H,
          })
        : null,
    [result.aspects, result.groups, joined, width, view, size, captionH],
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
  // The outlines of the blocks that reach into the rows on screen.
  const blocks = layout?.blocks;
  const firstRow = rows[virtualRows[0]?.index ?? -1];
  const lastRow = rows[virtualRows[virtualRows.length - 1]?.index ?? -1];
  const shownBlocks = blocks && firstRow && lastRow ? blocks.flatMap((b, i) => (b.y < lastRow.top + lastRow.height && b.y + b.h > firstRow.top ? [{ ...b, key: i }] : [])) : [];
  // The span of items on screen. In joined blocks a row's items are not one run of the result
  // (blocks stand side by side), so it is the least and greatest of all of them.
  const [firstIndex, lastIndex] = useMemo(() => {
    let lo = Infinity;
    let hi = -1;
    for (const vr of virtualRows) {
      const r = rows[vr.index];
      if (r?.kind !== "items" || r.items.length === 0) continue;
      lo = Math.min(lo, r.items[0]!.index);
      hi = Math.max(hi, r.items[r.items.length - 1]!.index);
    }
    return hi < 0 ? [0, 0] : [lo, hi];
  }, [virtualRows, rows]);
  // Fetch one screen ahead so cards are ready when scrolled to.
  const span = Math.max(40, lastIndex - firstIndex);
  const cards = useCards(result, firstIndex, Math.min(result.ids.length - 1, lastIndex + span));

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

  // Keyboard: arrows move focus instantly (no animation), Enter opens, Space quick look.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!layout || result.ids.length === 0) return;
    const cur = focus ? (indexOf.get(focus) ?? -1) : -1;
    const dirs: Record<string, "left" | "right" | "up" | "down"> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
    const dir = dirs[e.key];
    if (dir) {
      e.preventDefault();
      const next = neighbor(layout, cur, dir, result.ids.length);
      const id = result.ids[next];
      if (!id) return;
      if (e.shiftKey) selectRange(result.ids, id);
      else select([id]);
      const rowIdx = positions(layout).get(next)?.row;
      if (rowIdx !== undefined) virtualizer.scrollToIndex(rowIdx, { align: "auto" });
      return;
    }
    if (e.key === "Enter" && !e.ctrlKey && cur >= 0) {
      e.preventDefault();
      onOpen(cur);
    } else if (e.key === " " && cur >= 0) {
      e.preventDefault();
      const id = result.ids[cur]!;
      set({ quickLook: useUiStore.getState().quickLook ? null : id });
    } else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      select(result.ids);
    } else if (e.key === "Escape") {
      useUiStore.getState().clearSelection();
    }
  };

  if (result.ids.length === 0) return null;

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
        {shownBlocks.map((b) => (
          <svg key={b.key} aria-hidden className="pointer-events-none absolute" style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
            <path d={b.d} className="fill-surface-2 stroke-line-strong" />
          </svg>
        ))}
        {virtualRows.map((vr) => {
          const row = rows[vr.index];
          if (!row) return null;
          if (row.kind === "header") {
            return (
              <div key={vr.key} role="row" className="absolute right-0 left-0 flex items-end gap-3 border-b border-line pb-2" style={{ transform: `translateY(${row.top}px)`, height: row.height - 12 }}>
                <h3 className="text-sm font-medium text-ink">{row.label || strings.grid.noGroup}</h3>
                <span className="tabular text-sm text-ink-3">{row.count.toLocaleString()}</span>
              </div>
            );
          }
          return (
            <div key={vr.key} role="row" className="pointer-events-none absolute right-0 left-0" style={{ transform: `translateY(${row.top}px)`, height: row.height }}>
              {row.items.map((it) => {
                const id = result.ids[it.index]!;
                const card = cards.get(id);
                const assetId = result.assetIds[it.index]!;
                if (view === "list") {
                  return (
                    <div key={id} className="pointer-events-auto absolute right-0 left-0" style={{ height: it.h }}>
                      <CardMenu card={card} assetId={assetId} id={id}>
                        <ListRow card={card} selected={selection.has(id)} focused={focus === id} onPointerDown={(e) => onItemPointerDown(e, id)} onOpen={() => onOpen(it.index)} padding={0} />
                      </CardMenu>
                    </div>
                  );
                }
                return (
                  <div key={id} className="pointer-events-auto absolute" style={{ transform: `translate(${it.x}px, ${it.y}px)` }}>
                    <CardMenu card={card} assetId={assetId} id={id}>
                      <Card
                        card={card}
                        width={it.w}
                        height={it.h}
                        selected={selection.has(id)}
                        focused={focus === id}
                        captions={captionH > 0 && !blocks}
                        captionHeight={captionH}
                        fit={view === "uniform" ? "contain" : "cover"}
                        padding={padding}
                        onPointerDown={(e) => onItemPointerDown(e, id)}
                        onOpen={() => onOpen(it.index)}
                        onToggleSelect={() => toggle(id)}
                        onFavorite={() => card && execute.mutate({ type: "setFavorite", assetIds: [card.assetId], favorite: !card.favorite })}
                        onReveal={() => void revealInExplorer(assetId)}
                      />
                    </CardMenu>
                  </div>
                );
              })}
              {/* A joined block is captioned once, at its head, from the card of its first image. */}
              {row.labels?.map((l) => {
                const card = cards.get(result.ids[l.index]!);
                return card ? (
                  <div key={`caption-${l.index}`} className="pointer-events-auto absolute" style={{ transform: `translate(${l.x}px, ${l.y}px)`, width: l.w }}>
                    <Caption card={card} height={captionH} block />
                  </div>
                ) : null;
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
