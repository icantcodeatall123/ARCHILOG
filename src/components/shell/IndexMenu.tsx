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
import { cardImage } from "@/components/grid/Card";
import { Thumb } from "@/components/grid/Thumb";
import { useCards } from "@/components/grid/useCards";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { command, modified } from "@/lib/platform";
import { Swatch, swatchWord } from "@/components/ui/swatch";
import { ALPHABET, GROUPED_FACETS, HIDDEN_FACETS, LINK_NEEDS, ORDERED_FACETS, SWATCH_FACETS, TREE_FACETS, byLetter, decadeSpan, indexGroups, letterOf, treeRows, withLetters, type IndexLink } from "@/lib/indexShape";
import { cn } from "@/lib/utils";
import { useRecent } from "@/state/recent";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Segmented } from "@/components/ui/controls";
import { IconArrow, IconCheck, IconChevron, IconClose } from "@/components/icons";
import { FilterTokens } from "@/components/grid/FilterTokens";
import { Tooltip } from "@/components/ui/tooltip";
import { togglePick, pickState } from "@/lib/queryText";
import { ariaKeys } from "@/lib/shortcuts";

const s = strings.index;

type RailEntry = { key: string; label: string; kind: "facet"; group: string } | { key: string; label: string; kind: "link"; group: string; link: IndexLink };
type Row = FacetValueCount & { facetName?: string; facetKey?: string; heading?: boolean; depth?: number };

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
          // As wide as its columns, never the window (D-155).
          className="absolute top-2 left-3 z-20 max-w-[calc(100%-1.5rem)]"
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
  const [chosen, setActive] = useState("elements");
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
  const [zone, setZone] = useState<"rail" | "values" | "deep">("rail");
  const [openId, setOpenId] = useState<string | null>(null);
  const [deepIdx, setDeepIdx] = useState(-1);
  const railRef = useRef<HTMLDivElement>(null);
  const valuesRef = useRef<HTMLDivElement>(null);
  const deepRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);

  const byKey = useMemo(() => new Map((counts.data ?? []).map((f) => [f.key, f])), [counts.data]);
  const allFacets = useMemo(() => new Map((library.data ?? []).map((f) => [f.key, f])), [library.data]);
  const rail: RailEntry[] = useMemo(() => {
    const out: RailEntry[] = [];
    const named = (key: string) => (key === "general" ? s.general : key === "combinations" ? s.combinations : allFacets.get(key)?.name ?? key);
    for (const g of indexGroups()) {
      for (const key of g.facets) if (key === "general" || key === "combinations" || allFacets.has(key)) out.push({ key, label: named(key), kind: "facet", group: g.label });
      for (const link of g.links ?? []) if (!LINK_NEEDS[link.key] || allFacets.has(LINK_NEEDS[link.key]!)) out.push({ key: link.key, label: link.label, kind: "link", group: g.label, link });
    }
    // Facets the user made, shown in the index, come last.
    for (const f of library.data ?? []) {
      if (!GROUPED_FACETS.has(f.key) && !HIDDEN_FACETS.has(f.key) && f.values.length) out.push({ key: f.key, label: f.name, kind: "facet", group: s.groups.more });
    }
    return out;
  }, [allFacets, library.data]);
  // A list that is not in this half of the library (Elements, among art) gives way to the first.
  const active = rail.length === 0 || rail.some((r) => r.key === chosen) ? chosen : (rail.find((r) => r.kind === "facet")?.key ?? chosen);
  const combos = useIndexCombinations(active === "combinations");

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
  // A tree is two columns (D-155): its top values, and beside them the open one with all under it.
  const cascade = isTree && !f && !!facet && active !== "decade";
  const under = useMemo(() => {
    const out = new Map<string, Row[]>();
    if (!cascade) return out;
    let cur: Row[] = [];
    for (const v of values) {
      if ((v.depth ?? 0) === 0) out.set(v.id, (cur = []));
      else cur.push(v);
    }
    return out;
  }, [cascade, values]);
  const hasUnder = useCallback((v: Row) => (under.get(v.id)?.length ?? 0) > 0, [under]);
  const selectable = useMemo(() => values.filter((v) => !v.heading && (!cascade || (v.depth ?? 0) === 0)), [values, cascade]);
  // Open: the one chosen; else the first with a pick in it, so what is picked is in view; else the first.
  const open = useMemo(() => {
    if (!cascade) return undefined;
    const groups = selectable.filter(hasUnder);
    return groups.find((v) => v.id === openId) ?? groups.find((v) => [v, ...under.get(v.id)!].some((x) => pickState(draft, x.clause))) ?? groups[0];
  }, [cascade, selectable, hasUnder, under, openId, draft]);
  const deepRows = useMemo(() => (open ? [open, ...under.get(open.id)!] : []), [open, under]);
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
    if (e.key === "Enter" && command(e)) {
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
    } else if (zone === "values") {
      const at = selectable[focusIdx];
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const i = Math.max(0, Math.min(selectable.length - 1, focusIdx + (e.key === "ArrowDown" ? 1 : -1)));
        setFocusIdx(i);
        // The column beside follows the line the keyboard is on.
        if (cascade && selectable[i] && hasUnder(selectable[i])) setOpenId(selectable[i].id);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setZone("rail");
      } else if ((e.key === "ArrowRight" || e.key === "Enter") && cascade && at && hasUnder(at)) {
        e.preventDefault();
        setOpenId(at.id);
        setZone("deep");
        setDeepIdx(0);
      } else if (e.key === "Enter" && at) {
        e.preventDefault();
        pick(at, e.altKey);
      }
    } else {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setDeepIdx((i) => Math.max(0, Math.min(deepRows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1))));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setZone("values");
        setFocusIdx(open ? selectable.indexOf(open) : 0);
        setDeepIdx(-1);
      } else if (e.key === "Enter" && deepRows[deepIdx]) {
        e.preventDefault();
        pick(deepRows[deepIdx], e.altKey);
      }
    }
    // Typing filters the values.
    if (e.key.length === 1 && !modified(e) && !e.altKey && document.activeElement !== filterRef.current) {
      setZone("values");
      setFocusIdx(0);
      filterRef.current?.focus();
    }
  };
  useEffect(() => railRef.current?.focus(), []);
  useEffect(() => {
    if (zone === "values" && focusIdx >= 0) valuesRef.current?.querySelector<HTMLElement>(`[data-vi="${focusIdx}"]`)?.scrollIntoView({ block: "nearest" });
    if (zone === "deep" && deepIdx >= 0) deepRef.current?.querySelector<HTMLElement>(`[data-di="${deepIdx}"]`)?.scrollIntoView({ block: "nearest" });
  }, [zone, focusIdx, deepIdx]);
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
  const valueButton = (v: Row, di = -1) => {
    const vi = di < 0 ? (viOf.get(v) ?? -1) : -1;
    const focused = di < 0 ? zone === "values" && vi === focusIdx : zone === "deep" && di === deepIdx;
    const state = pickState(draft, v.clause);
    return (
      <li key={`${v.id}-${v.facetName ?? ""}`}>
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={state === "on"}
          title={state ? strings.grid.pickedHint : strings.grid.pickHint}
          data-vi={di < 0 ? vi : undefined}
          data-di={di < 0 ? undefined : di}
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
            "text-md text-ink",
            focused && "text-brand",
            v.count === 0 && "text-ink-3",
            state === "off" && "text-danger line-through",
          )}
          style={{ lineHeight: "var(--al-leading-index)", paddingLeft: di > 0 && (v.depth ?? 0) > 1 ? ((v.depth ?? 0) - 1) * 16 : undefined }}
        >
          <PickBox state={state} />
          {SWATCH_FACETS.has(v.facetKey ?? active) && <Swatch word={swatchWord(v.label)} className="mr-2.5 self-center" />}
          <span className="min-w-0">
            {label(v)}
            {v.count > 0 && <Count value={v.count} />}
          </span>
          {v.facetName && <span className="ml-auto shrink-0 self-center pl-3 text-xs text-ink-4">{v.facetName}</span>}
        </button>
      </li>
    );
  };
  // A top value with others under it: the line opens them in the column beside; it is picked there.
  const groupButton = (v: Row) => {
    const vi = viOf.get(v) ?? -1;
    const picked = [v, ...under.get(v.id)!].filter((x) => pickState(draft, x.clause)).length;
    return (
      <li key={v.id}>
        <button
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          aria-expanded={open?.id === v.id}
          data-vi={vi}
          onClick={() => {
            setOpenId(v.id);
            setFocusIdx(vi);
          }}
          className={cn(
            "-mx-2 flex w-[calc(100%+1rem)] items-baseline gap-2 rounded-sm px-2 text-left text-md transition-colors duration-[var(--al-dur-fast)] hover:text-brand",
            open?.id === v.id && "bg-hover",
            zone === "values" && vi === focusIdx ? "text-brand" : "text-ink",
          )}
          style={{ lineHeight: "var(--al-leading-index)" }}
        >
          <span className="min-w-0 flex-1">
            {label(v)}
            {v.count > 0 && <Count value={v.count} />}
          </span>
          {picked > 0 && (
            <span className="tabular flex h-4 min-w-4 shrink-0 items-center justify-center self-center rounded-full bg-brand px-1 text-2xs leading-none font-semibold text-on-brand" aria-label={s.pickedIn(picked)}>
              {picked}
            </span>
          )}
          <span aria-hidden className="shrink-0 self-center text-ink-4">
            <IconChevron />
          </span>
        </button>
      </li>
    );
  };

  const menuName = facet?.name ?? (active === "combinations" ? s.combinations : s.general);
  const column = "flex min-h-0 shrink flex-col border-l border-line";
  const columnHead = "flex h-12 shrink-0 items-center gap-3 border-b border-line px-5";
  let lastGroup = "";
  return (
    <div className="relative flex h-[min(84vh,840px)] flex-col rounded-xl border border-line bg-canvas shadow-popover" onKeyDown={onKeyDown} onPointerMove={(e) => {
      pointer.current = [...pointer.current.slice(-3), { x: e.clientX, y: e.clientY }];
    }}>
      {/* Columns of a fixed width, side by side; each scrolls on its own (D-155). */}
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-t-xl">
        <div ref={railRef} tabIndex={0} role="menu" aria-label={s.rail} className="al-scroll w-56 shrink-0 bg-surface px-2 pt-2 pb-3 outline-none" onFocus={() => setZone("rail")}>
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
        <div className={cn(column, "border-l-0", active === "decade" ? "w-[34rem]" : "w-72")}>
          <div className={columnHead}>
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
            {active !== "decade" && values.length > 0 && <span className="tabular shrink-0 text-2xs text-ink-3">{(cascade ? values : selectable).length.toLocaleString()}</span>}
          </div>
          <div className="flex min-h-0 flex-1">
            <div ref={valuesRef} className="al-scroll min-w-0 flex-1 px-5 py-4" onFocus={() => setZone("values")}>
              {recentHere.length > 0 && (
                <div className="mb-4 flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-line pb-3">
                  <span className="w-full text-2xs text-ink-3">{s.recent}</span>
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
                <ul role="menu" aria-label={menuName}>
                  {cascade
                    ? selectable.map((v) => (hasUnder(v) ? groupButton(v) : valueButton(v)))
                    : values.map((v) =>
                        v.heading ? (
                          <li key={`h-${v.id}`} role="none" className="pt-3 pb-1 text-2xs font-medium text-ink-3 first:pt-0">
                            {v.label}
                          </li>
                        ) : (
                          valueButton(v)
                        ),
                      )}
                </ul>
              )}
            </div>
            {/* Long lists: the letters stand down the column's edge and jump to their first name. */}
            {firstOfLetter.size > 8 && (
              <nav aria-label={s.letters} className="flex w-6 shrink-0 flex-col border-l border-line py-1">
                {ALPHABET.map((l) => (
                  <button key={l} type="button" disabled={!firstOfLetter.has(l)} onClick={() => jumpTo(l)} className="max-h-6 min-h-0 flex-1 text-2xs leading-none text-ink-2 hover:bg-hover hover:text-ink disabled:text-ink-4 disabled:hover:bg-transparent">
                    {l}
                  </button>
                ))}
              </nav>
            )}
          </div>
          <p className="shrink-0 border-t border-line px-5 py-2 text-2xs text-ink-3">{s.pickHint}</p>
        </div>
        {open && (
          <div className={cn(column, "w-64")}>
            <div className={columnHead}>
              <span className="display min-w-0 truncate text-sm font-bold text-ink">{titleCase(label(open))}</span>
            </div>
            <div ref={deepRef} className="al-scroll min-h-0 flex-1 px-5 py-4" onFocus={() => setZone("deep")}>
              <ul role="menu" aria-label={label(open)}>
                {deepRows.map((v, i) => valueButton(v, i))}
              </ul>
            </div>
          </div>
        )}
        {draft.trim() && (
          <div className={cn(column, "w-60 bg-surface")}>
            <div className={columnHead}>
              <span className="display text-sm font-bold text-ink">{s.picked}</span>
            </div>
            <div className="al-scroll min-h-0 flex-1 px-5 py-4">
              <FilterTokens query={draft} onQuery={setDraft} className="flex-col items-start" />
              <p className="mt-4 text-2xs text-ink-3">{s.pickRule}</p>
            </div>
          </div>
        )}
      </div>
      <div className="flex min-h-13 shrink-0 flex-wrap items-center gap-x-5 gap-y-2 rounded-b-xl border-t border-line py-2 pr-3 pl-5">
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
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Tooltip label={s.clear}>
            <button type="button" aria-label={s.clear} onClick={clear} className="flex size-8 items-center justify-center rounded-full border border-line-strong text-ink-2 transition-colors duration-[var(--al-dur-fast)] hover:border-ink hover:text-ink [&_svg]:size-3.5">
              <IconClose />
            </button>
          </Tooltip>
          <Tooltip label={s.show} shortcut="Ctrl+Enter">
            <button type="button" aria-label={s.show} aria-keyshortcuts={ariaKeys("Ctrl+Enter")} onClick={show} className="flex size-8 items-center justify-center rounded-full bg-brand text-on-brand shadow-raised transition-colors duration-[var(--al-dur-fast)] hover:bg-brand-hover [&_svg]:size-4">
              <IconCheck />
            </button>
          </Tooltip>
        </div>
      </div>
      {hovered && hovered.count > 0 && <HoverPreview value={hovered} />}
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
      // Beside the panel, over the library, so it never covers a list; a panel as wide as the
      // window has no room there, and the preview is then cut off by the page rather than moved.
      className="pointer-events-none absolute top-0 left-full ml-2 grid w-max grid-cols-2 gap-1.5 rounded-lg border border-line bg-raised p-1.5 shadow-popover"
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: m.popoverScaleFrom }}
      animate={{ opacity: 1, scale: 1, transition: { duration: m.durFast, ease: m.easeOut } }}
      style={{ transformOrigin: "top left" }}
      aria-hidden
    >
      {cards.map((c) => (
        <Thumb key={c.id} src={cardImage(c, 0)} alt="" className="h-20 w-20 rounded-sm" />
      ))}
    </motion.div>
  );
}
