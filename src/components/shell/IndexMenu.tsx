import { useNavigate, useRouterState } from "@tanstack/react-router";
import { railItem } from "@/components/ui/rail";
import { Count } from "@/components/ui/count";
import { useCityLabel } from "@/lib/useCityLabel";
import { titleCase } from "@/lib/titleCase";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { saveSettings, useFacetCountsAll, useIndexCombinations, useIndexCounts, useSearch, useSettings } from "@/ipc/queries";
import { useQueryClient } from "@tanstack/react-query";
import { keys } from "@/ipc/keys";
import type { AppSettings } from "@/ipc/types";
import type { FacetCounts, FacetValueCount } from "@/ipc/types";
import { imageUrls } from "@/ipc/images";
import { useCards } from "@/components/grid/useCards";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { Swatch, swatchWord } from "@/components/ui/swatch";
import { ALPHABET, GROUPED_FACETS, HIDDEN_FACETS, ORDERED_FACETS, SWATCH_FACETS, TREE_FACETS, blocksOf, byLetter, decadeSpan, indexGroups, letterOf, treeRows, withLetters, type IndexLink } from "@/lib/indexShape";
import { cn } from "@/lib/utils";
import { useRecent } from "@/state/recent";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Segmented } from "@/components/ui/controls";
import { IconArrow, IconCheck, IconChevron, IconClose } from "@/components/icons";
import { FilterTokens } from "@/components/grid/FilterTokens";
import { Tooltip } from "@/components/ui/tooltip";
import { togglePick, pickState } from "@/lib/queryText";

const s = strings.index;

type RailEntry = { key: string; label: string; kind: "facet"; group: string } | { key: string; label: string; kind: "link"; group: string; link: IndexLink };
type Row = FacetValueCount & { facetName?: string; facetKey?: string; heading?: boolean; depth?: number };

/** The item nearest in height in the next (or previous) column of a CSS-columns list. */
function columnNeighbor(root: HTMLElement | null, from: number, dir: 1 | -1): number | null {
  if (!root) return null;
  const items = [...root.querySelectorAll<HTMLElement>("[data-vi]")];
  const cur = items.find((el) => Number(el.dataset.vi) === from);
  if (!cur) return null;
  const x = cur.offsetLeft;
  const others = items.filter((el) => (dir > 0 ? el.offsetLeft > x + 4 : el.offsetLeft < x - 4));
  if (!others.length) return null;
  const colX = dir > 0 ? Math.min(...others.map((el) => el.offsetLeft)) : Math.max(...others.map((el) => el.offsetLeft));
  const col = others.filter((el) => Math.abs(el.offsetLeft - colX) < 4);
  const best = col.reduce((a, b) => (Math.abs(b.offsetTop - cur.offsetTop) < Math.abs(a.offsetTop - cur.offsetTop) ? b : a));
  return Number(best.dataset.vi);
}

export function IndexMenu() {
  const open = useUiStore((st) => st.indexOpen);
  const set = useUiStore((st) => st.set);
  const reduce = useReduceMotion();
  const m = motionTokens();
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          id="index-menu"
          className="absolute inset-x-3 top-2 z-20 origin-top overflow-hidden rounded-xl border border-line bg-canvas shadow-popover"
          // Opened by Ctrl+2 many times a day: a quick fade, no movement.
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: reduce ? 0 : 0.1, ease: m.easeOut } }}
          exit={{ opacity: 0, transition: { duration: reduce ? 0 : 0.08, ease: m.easeExit } }}
        >
          <IndexMenuBody onClose={() => set({ indexOpen: false })} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** The search the library is filtered by, when the Index is opened over it. */
function useCurrentQuery(): string {
  return useRouterState({ select: (r) => (r.location.pathname === "/browse" ? ((r.location.search as { q?: string }).q ?? "") : "") }).trim();
}

export function IndexMenuBody({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const cityLabel = useCityLabel();
  const library = useIndexCounts();
  const query = useCurrentQuery();
  // Opened over a search: its values first, and the whole library one click away (D-135).
  const [scope, setScope] = useState<"search" | "library">(query ? "search" : "library");
  // What is picked, as query text: it starts as what the library shows, and nothing changes
  // until ✓ shows it or ✕ clears it (D-147).
  const [draft, setDraft] = useState(query);
  const narrowed = useFacetCountsAll(query, scope === "search");
  const counts = scope === "search" && query ? narrowed : library;
  const settings = useSettings();
  const recent = useRecent();
  const [active, setActive] = useState("elements");
  const combos = useIndexCombinations(active === "combinations");
  const hideEmpty = settings.data?.hideEmptyIndexValues ?? false;
  // All values, or only those with images (D-148). The same setting as in Settings, so it holds
  // from one opening to the next; shown at once, then saved.
  const client = useQueryClient();
  const setHideEmpty = (on: boolean) => {
    const current = client.getQueryData<AppSettings>(keys.settings);
    if (current) client.setQueryData<AppSettings>(keys.settings, { ...current, hideEmptyIndexValues: on });
    void saveSettings(client, { hideEmptyIndexValues: on }).catch(() => client.invalidateQueries({ queryKey: keys.settings }));
  };
  const hoverPreview = settings.data?.indexHoverPreview ?? true;
  // Facets with a tree open as one; places always do, since a city means little without its country.
  const [grouped, setGrouped] = useState(true);
  const [filter, setFilter] = useState("");
  const [focusIdx, setFocusIdx] = useState(-1);
  const [zone, setZone] = useState<"rail" | "values">("rail");
  const railRef = useRef<HTMLDivElement>(null);
  const valuesRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);

  const byKey = useMemo(() => new Map((counts.data ?? []).map((f) => [f.key, f])), [counts.data]);
  const allFacets = useMemo(() => new Map((library.data ?? []).map((f) => [f.key, f])), [library.data]);
  const rail: RailEntry[] = useMemo(() => {
    const out: RailEntry[] = [];
    const named = (key: string) => (key === "general" ? s.general : key === "combinations" ? s.combinations : allFacets.get(key)?.name ?? key);
    for (const g of indexGroups()) {
      for (const key of g.facets) if (key === "general" || key === "combinations" || allFacets.has(key)) out.push({ key, label: named(key), kind: "facet", group: g.label });
      for (const link of g.links ?? []) out.push({ key: link.key, label: link.label, kind: "link", group: g.label, link });
    }
    // Facets the user made, shown in the index, come last.
    for (const f of library.data ?? []) {
      if (!GROUPED_FACETS.has(f.key) && !HIDDEN_FACETS.has(f.key) && f.values.length) out.push({ key: f.key, label: f.name, kind: "facet", group: s.groups.more });
    }
    return out;
  }, [allFacets, library.data]);

  const facet: FacetCounts | undefined = active === "general" || active === "combinations" ? undefined : byKey.get(active);
  const isTree = TREE_FACETS.has(active) && (grouped || active === "places");
  const f = filter.trim().toLowerCase();
  // In use: it has images here, or it is picked (so it can be taken out again).
  const inUse = useCallback((v: FacetValueCount) => v.count > 0 || pickState(draft, v.clause) !== null, [draft]);
  const values: Row[] = useMemo(() => {
    let vs: Row[];
    if (active === "general") {
      vs = (counts.data ?? [])
        .filter((x) => !HIDDEN_FACETS.has(x.key) && !["decade", "places", "colors"].includes(x.key))
        .flatMap((x) => x.values.map((v) => ({ ...v, facetName: x.name, facetKey: x.key })));
    } else if (active === "combinations") {
      vs = [...(combos.data ?? [])];
    } else if (!facet || active === "decade") {
      vs = [];
    } else if (isTree && !f) {
      return treeRows(facet.values, hideEmpty ? inUse : undefined);
    } else {
      vs = [...facet.values];
    }
    if (hideEmpty) vs = vs.filter(inUse);
    if (f) return byLetter(vs.filter((v) => v.label.toLowerCase().includes(f)));
    // The general index is a dictionary: a letter heading before each run.
    return active === "general" ? withLetters(vs) : ORDERED_FACETS.has(active) ? vs : byLetter(vs);
  }, [active, facet, isTree, f, hideEmpty, inUse, counts.data, combos.data]);
  const selectable = useMemo(() => values.filter((v) => !v.heading), [values]);
  const viOf = useMemo(() => new Map(selectable.map((v, i) => [v, i])), [selectable]);
  // The first value under each letter, for the letter strip (A to Z lists only).
  const firstOfLetter = useMemo(() => {
    const out = new Map<string, number>();
    if (isTree || f || active === "combinations" || ORDERED_FACETS.has(active)) return out;
    selectable.forEach((v, i) => {
      const l = letterOf(v.label);
      if (!out.has(l)) out.set(l, i);
    });
    return out;
  }, [selectable, isTree, f, active]);

  // A pick: in or out of the draft (Alt: left out of the results instead). Nothing is shown yet.
  const pick = useCallback(
    (v: Row, exclude = false) => {
      const key = v.facetKey ?? (active === "combinations" ? undefined : active);
      if (key && !pickState(draft, v.clause)) recent.useIndexValue({ facet: key, id: v.id, label: v.label, clause: v.clause });
      setDraft((d) => togglePick(d, v.clause, exclude));
    },
    [active, draft, recent],
  );
  // ✓ shows the library filtered by what is picked; ✕ clears it and shows the whole library.
  const show = () => {
    onClose();
    const q = draft.trim();
    void navigate(q ? { to: "/browse", search: { q, title: undefined } } : { to: "/" });
  };
  const clear = () => {
    setDraft("");
    onClose();
    if (query) void navigate({ to: "/" });
  };
  const openRail = (e: RailEntry) => {
    if (e.kind === "link") {
      onClose();
      if (e.link.query) void navigate({ to: e.link.to, search: { q: e.link.query, title: e.label } });
      else void navigate({ to: e.link.to });
    } else {
      setActive(e.key);
      setFilter("");
      setFocusIdx(-1);
    }
  };

  // Safe triangle: while the pointer travels from the active rail row toward the values, other
  // rows don't take over.
  const pointer = useRef<{ x: number; y: number }[]>([]);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);
  const towardValues = () => {
    const pts = pointer.current;
    const panel = valuesRef.current?.getBoundingClientRect();
    if (!panel || pts.length < 2) return false;
    const a = pts[pts.length - 2]!;
    const p = pts[pts.length - 1]!;
    const t = { x: panel.left, y: panel.top };
    const b = { x: panel.left, y: panel.bottom };
    const sign = (p1: { x: number; y: number }, p2: { x: number; y: number }, p3: { x: number; y: number }) => (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
    const d1 = sign(p, a, t);
    const d2 = sign(p, t, b);
    const d3 = sign(p, b, a);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(neg && pos) && p.x > a.x;
  };
  const hoverRail = (e: RailEntry) => {
    if (e.kind !== "facet" || e.key === active) return;
    if (pending.current) clearTimeout(pending.current);
    if (towardValues()) {
      pending.current = setTimeout(() => setActive(e.key), 320);
    } else {
      setActive(e.key);
      setFilter("");
    }
  };
  useEffect(() => () => {
    if (pending.current) clearTimeout(pending.current);
  }, []);

  const railIdx = rail.findIndex((r) => r.key === active);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      show();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      if (filter) setFilter("");
      else onClose();
      return;
    }
    if (zone === "rail") {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next = rail[(railIdx + (e.key === "ArrowDown" ? 1 : -1) + rail.length) % rail.length]!;
        setActive(next.key);
      } else if (e.key === "ArrowRight" && selectable.length) {
        e.preventDefault();
        setZone("values");
        setFocusIdx(0);
      } else if (e.key === "Enter") {
        const r = rail[railIdx];
        if (r) openRail(r);
      }
    } else {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setFocusIdx((i) => Math.min(selectable.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setFocusIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        const next = columnNeighbor(valuesRef.current, focusIdx, e.key === "ArrowRight" ? 1 : -1);
        if (next !== null) setFocusIdx(next);
        else if (e.key === "ArrowLeft") setZone("rail");
      } else if (e.key === "Enter" && selectable[focusIdx]) {
        e.preventDefault();
        pick(selectable[focusIdx]!, e.altKey);
      }
    }
    // Typing filters the values.
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && document.activeElement !== filterRef.current) {
      setZone("values");
      setFocusIdx(0);
      filterRef.current?.focus();
    }
  };
  useEffect(() => railRef.current?.focus(), []);
  useEffect(() => {
    if (zone === "values" && focusIdx >= 0) valuesRef.current?.querySelector<HTMLElement>(`[data-vi="${focusIdx}"]`)?.scrollIntoView({ block: "nearest" });
  }, [zone, focusIdx]);
  const jumpTo = (letter: string) => {
    const i = firstOfLetter.get(letter);
    if (i === undefined) return;
    valuesRef.current?.querySelector<HTMLElement>(`[data-vi="${i}"]`)?.scrollIntoView({ block: "start", behavior: "auto" });
    setZone("values");
    setFocusIdx(i);
  };

  const [hovered, setHovered] = useState<FacetValueCount | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Values of this facet opened lately, still present here.
  const recentHere = useMemo(() => {
    if (!facet || f) return [];
    const ids = new Set(facet.values.map((v) => v.id));
    return recent.index.filter((r) => r.facet === active && ids.has(r.id)).slice(0, 6);
  }, [recent.index, facet, active, f]);

  const label = (v: Row) => (v.facetKey === "cities" || active === "cities" ? cityLabel(v.label) : v.label);
  const valueButton = (v: Row) => {
    const vi = viOf.get(v) ?? -1;
    const focused = zone === "values" && vi === focusIdx;
    const top = isTree && v.depth === 0;
    const state = pickState(draft, v.clause);
    return (
      <li key={`${v.id}-${v.facetName ?? ""}`} className={cn("break-inside-avoid", top && "break-after-avoid")}>
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={state === "on"}
          title={state ? strings.grid.pickedHint : strings.grid.pickHint}
          data-vi={vi}
          onClick={(e) => pick(v, e.altKey)}
          onPointerEnter={() => {
            if (!hoverPreview) return;
            if (hoverTimer.current) clearTimeout(hoverTimer.current);
            hoverTimer.current = setTimeout(() => setHovered(v), motionTokens().hoverIntent);
          }}
          onPointerLeave={() => {
            if (hoverTimer.current) clearTimeout(hoverTimer.current);
            setHovered((h) => (h === v ? null : h));
          }}
          className={cn(
            "group flex w-full items-baseline text-left transition-colors duration-[var(--al-dur-fast)] hover:text-brand",
            top ? "text-xs font-medium text-ink-2" : "text-md text-ink",
            focused && "text-brand",
            v.count === 0 && "text-ink-3",
            state === "off" && "text-danger line-through",
          )}
          style={{ lineHeight: "var(--al-leading-index)", paddingLeft: isTree && (v.depth ?? 0) > 1 ? ((v.depth ?? 0) - 1) * 16 : undefined }}
        >
          <PickBox state={state} />
          {SWATCH_FACETS.has(v.facetKey ?? active) && <Swatch word={swatchWord(v.label)} className="mr-2.5 self-center" />}
          <span className="min-w-0">{top ? titleCase(label(v)) : label(v)}</span>
          {v.count > 0 && <Count value={v.count} />}
          {v.facetName && <span className="ml-2 self-center text-xs text-ink-4">{v.facetName}</span>}
        </button>
      </li>
    );
  };

  let lastGroup = "";
  return (
    <div className="flex h-[min(84vh,840px)]" onKeyDown={onKeyDown} onPointerMove={(e) => {
      pointer.current = [...pointer.current.slice(-3), { x: e.clientX, y: e.clientY }];
    }}>
      <div ref={railRef} tabIndex={0} role="menu" aria-label={s.rail} className="al-scroll w-[var(--al-rail-w)] shrink-0 bg-surface px-3 pt-2 pb-3 outline-none" onFocus={() => setZone("rail")}>
        {rail.map((r, i) => {
          const heading = r.group !== lastGroup ? r.group : null;
          lastGroup = r.group;
          return (
            <div key={r.key}>
              {heading && <div className="px-4 pt-4 pb-1 text-2xs text-ink-3 first:pt-2">{heading}</div>}
              <button
                type="button"
                role="menuitem"
                aria-haspopup={r.kind === "facet" ? "true" : undefined}
                aria-current={r.key === active || undefined}
                onPointerEnter={() => hoverRail(r)}
                onClick={() => openRail(r)}
                className={railItem(r.key === active, cn("h-8 justify-between", zone === "rail" && i === railIdx && "underline decoration-brand decoration-2 underline-offset-4"))}
              >
                {titleCase(r.label)}
                {r.kind === "facet" && r.key !== "general" && r.key !== "combinations" && (
                  <span className={cn("text-ink-4", r.key === active && "text-ink")}>
                    <IconChevron />
                  </span>
                )}
              </button>
            </div>
          );
        })}
      </div>
      <div className="relative flex min-w-0 flex-1 flex-col bg-canvas">
        <div className="flex h-14 shrink-0 items-center gap-6 border-b border-line px-8">
          <input
            ref={filterRef}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setFocusIdx(0);
            }}
            placeholder={s.filter}
            aria-label={s.filter}
            className="h-8 min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-4 focus:outline-none"
          />
          {query && active !== "combinations" && (
            <Segmented<"search" | "library">
              label={s.scope}
              size="xs"
              value={scope}
              onChange={setScope}
              options={[
                { value: "search", label: s.inSearch },
                { value: "library", label: s.wholeLibrary },
              ]}
            />
          )}
          {active !== "decade" && (
            <Segmented<"all" | "used">
              label={s.which}
              size="xs"
              value={hideEmpty ? "used" : "all"}
              onChange={(v) => setHideEmpty(v === "used")}
              options={[
                { value: "all", label: s.allValues },
                { value: "used", label: s.inUse },
              ]}
            />
          )}
          {TREE_FACETS.has(active) && active !== "places" && (
            <Segmented<"az" | "grouped">
              label={s.order}
              size="xs"
              value={grouped ? "grouped" : "az"}
              onChange={(v) => setGrouped(v === "grouped")}
              options={[
                { value: "grouped", label: s.grouped },
                { value: "az", label: s.aToZ },
              ]}
            />
          )}
          <button
            type="button"
            title={s.fullIndexHint}
            onClick={() => {
              onClose();
              void navigate({ to: "/index" });
            }}
            className="flex shrink-0 items-center gap-1.5 text-xs text-ink-2 hover:text-ink [&_svg]:size-3.5"
          >
            {s.fullIndex}
            <IconArrow />
          </button>
          <div className="flex shrink-0 items-center gap-2">
            <Tooltip label={s.clear}>
              <button type="button" aria-label={s.clear} onClick={clear} className="flex size-8 items-center justify-center rounded-full border border-line-strong text-ink-2 transition-colors duration-[var(--al-dur-fast)] hover:border-ink hover:text-ink [&_svg]:size-3.5">
                <IconClose />
              </button>
            </Tooltip>
            <Tooltip label={s.show} shortcut="Ctrl+Enter">
              <button type="button" aria-label={s.show} aria-keyshortcuts="Control+Enter" onClick={show} className="flex size-8 items-center justify-center rounded-full bg-brand text-on-brand shadow-raised transition-colors duration-[var(--al-dur-fast)] hover:bg-brand-hover [&_svg]:size-4">
                <IconCheck />
              </button>
            </Tooltip>
          </div>
        </div>
        <div className="flex min-h-11 shrink-0 items-center border-b border-line px-8 py-2">
          {draft.trim() ? <FilterTokens query={draft} onQuery={setDraft} /> : <p className="text-xs text-ink-3">{s.pickHint}</p>}
        </div>
        {firstOfLetter.size > 8 && (
          <nav aria-label={s.letters} className="flex shrink-0 flex-wrap gap-x-1 border-b border-line px-7 py-1.5">
            {ALPHABET.map((l) => (
              <button key={l} type="button" disabled={!firstOfLetter.has(l)} onClick={() => jumpTo(l)} className="h-6 min-w-5 rounded-xs px-1 text-2xs text-ink-2 hover:bg-hover hover:text-ink disabled:text-ink-4 disabled:hover:bg-transparent">
                {l}
              </button>
            ))}
          </nav>
        )}
        <div ref={valuesRef} className="al-scroll flex-1 px-8 py-6" onFocus={() => setZone("values")}>
          {recentHere.length > 0 && (
            <div className="mb-5 flex flex-wrap items-baseline gap-x-5 gap-y-1 border-b border-line pb-4">
              <span className="text-2xs text-ink-3">{s.recent}</span>
              {recentHere.map((r) => (
                <button key={r.id} type="button" aria-pressed={pickState(draft, r.clause) === "on"} onClick={(e) => pick({ id: r.id, label: r.label, clause: r.clause, count: 0, parentId: null, facetKey: r.facet }, e.altKey)} className={cn("text-md hover:text-brand", pickState(draft, r.clause) === "on" ? "text-brand" : "text-ink")}>
                  {r.facet === "cities" ? cityLabel(r.label) : r.label}
                </button>
              ))}
            </div>
          )}
          {active === "decade" ? (
            <DecadeStrip facet={facet} onOpen={(v) => pick(v)} stateOf={(v) => pickState(draft, v.clause)} />
          ) : values.length === 0 ? (
            <p className="text-sm text-ink-3">{counts.isPending || (active === "combinations" && combos.isPending) ? " " : active === "combinations" ? s.noCombinations : s.empty}</p>
          ) : (
            <ul className="columns-2 gap-10 [column-fill:balance] lg:columns-3 min-[1800px]:columns-4" role="menu" aria-label={facet?.name ?? (active === "combinations" ? s.combinations : s.general)}>
              {/* A group and what is under it (or a letter and its names) stay in one column, and
                  every column starts level with the first (D-143). */}
              {blocksOf(values, isTree && !f).map((block) => {
                const first = block[0]!;
                const rows = block.map((v) =>
                  v.heading ? (
                    <li key={`h-${v.id}`} className="break-after-avoid pb-1 text-2xs font-medium text-ink-3">
                      {v.label}
                    </li>
                  ) : (
                    valueButton(v)
                  ),
                );
                if (!first.heading && !(isTree && !f)) return rows;
                return (
                  <li key={`block-${first.id}`} role="none" className="break-inside-avoid pb-3">
                    <ul role="group" aria-label={first.label}>
                      {rows}
                    </ul>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {hovered && hovered.count > 0 && <HoverPreview value={hovered} />}
      </div>
    </div>
  );
}

/** Beside each value: empty, ticked when picked, a dash when left out (D-147). */
function PickBox({ state }: { state: "on" | "off" | null }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mr-2.5 flex size-3.5 shrink-0 items-center justify-center self-center rounded-xs border text-on-brand transition-colors duration-[var(--al-dur-fast)]",
        state === "on" ? "border-brand bg-brand" : state === "off" ? "border-danger bg-danger" : "border-line-strong bg-canvas group-hover:border-brand",
      )}
    >
      {state && (
        <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6">
          {state === "on" ? <path d="M2 5.2l2 2 4-4.4" /> : <path d="M2 5h6" />}
        </svg>
      )}
    </span>
  );
}

/** The decades as a strip: a bar for each, its height the share of images, gaps left empty. */
export function DecadeStrip({ facet, onOpen, stateOf }: { facet: FacetCounts | undefined; onOpen: (v: FacetValueCount) => void; /** Picked decades (the Elements menu). */ stateOf?: (v: FacetValueCount) => "on" | "off" | null }) {
  const span = decadeSpan(facet?.values ?? []);
  if (!span.length) return <p className="text-sm text-ink-3">{s.noDecades}</p>;
  const max = Math.max(...span.map((d) => d.value?.count ?? 0), 1);
  return (
    // Slim bars standing on one baseline, the empty decades holding their place on it (D-143).
    <ol role="menu" aria-label={facet?.name} className="flex h-56 items-stretch overflow-x-auto pb-1">
      {span.map(({ decade, value }) => (
        <li key={decade} className="flex max-w-24 min-w-11 flex-1 flex-col">
          {value ? (
            <button
              type="button"
              role={stateOf ? "menuitemcheckbox" : "menuitem"}
              aria-checked={stateOf ? stateOf(value) === "on" : undefined}
              aria-label={s.decadeOf(value.label, value.count)}
              onClick={() => onOpen(value)}
              className="group flex min-h-0 flex-1 flex-col text-left"
            >
              <span className="flex min-h-0 flex-1 flex-col justify-end border-b border-line-strong">
                <span className="tabular mb-1 text-2xs text-brand">{value.count.toLocaleString()}</span>
                <span className={cn("block w-3/5 min-w-5 rounded-t-xs transition-colors duration-[var(--al-dur-fast)] group-hover:bg-brand", stateOf?.(value) === "on" ? "bg-brand" : "bg-ink-2")} style={{ height: `${Math.max(3, (value.count / max) * 82)}%` }} />
              </span>
              <span className={cn("tabular mt-2 text-xs group-hover:text-brand", stateOf?.(value) === "on" ? "text-brand" : "text-ink-2")}>{value.label}</span>
            </button>
          ) : (
            <div aria-hidden className="flex min-h-0 flex-1 flex-col">
              <span className="block flex-1 border-b border-line-strong" />
              <span className="tabular mt-2 text-xs text-ink-4">{decade}s</span>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

function HoverPreview({ value }: { value: FacetValueCount }) {
  const r = useSearch({ query: value.clause, mode: "fullImages" });
  const ids = r.data?.ids.slice(0, 4) ?? [];
  const cards = useCards(r.data?.kinds.slice(0, 4) ?? "", ids);
  const reduce = useReduceMotion();
  const m = motionTokens();
  if (!cards.length) return null;
  return (
    <motion.div
      className="pointer-events-none absolute right-6 bottom-6 flex gap-1.5 rounded-lg border border-line bg-raised p-1.5 shadow-popover"
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: m.popoverScaleFrom }}
      animate={{ opacity: 1, scale: 1, transition: { duration: m.durFast, ease: m.easeOut } }}
      style={{ transformOrigin: "bottom right" }}
      aria-hidden
    >
      {cards.map((c) => (
        <img key={c.id} src={imageUrls.thumb(c.assetId, c.contentHash).split("#")[0]} alt="" className="h-20 w-20 rounded-sm object-cover" />
      ))}
    </motion.div>
  );
}
