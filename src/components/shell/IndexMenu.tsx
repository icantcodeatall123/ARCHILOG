import { useNavigate } from "@tanstack/react-router";
import { useCityLabel } from "@/lib/useCityLabel";
import { titleCase } from "@/lib/titleCase";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useIndexCombinations, useIndexCounts, useSearch, useSettings } from "@/ipc/queries";
import type { FacetCounts, FacetValueCount } from "@/ipc/types";
import { imageUrls } from "@/ipc/images";
import { useCards } from "@/components/grid/useCards";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Segmented } from "@/components/ui/controls";
import { IconChevron } from "@/components/icons";

type RailEntry = { key: string; label: string; kind: "facet" } | { key: string; label: string; kind: "link"; to: string; query?: string };

const FACET_ORDER = ["elements", "architects", "buildings", "kinds", "cities", "materiality", "types", "spaces", "media", "styles", "ideas", "collections"];
const HIERARCHICAL = new Set(["elements", "materiality", "types", "spaces", "media"]);

const collator = new Intl.Collator(undefined, { sensitivity: "base" });
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

/** The index letter of a label: Ø under O, Ł under L; digits and other scripts under #. */
export function letterOf(label: string): string {
  const ch = label.trim().charAt(0);
  return LETTERS.find((l) => collator.compare(ch, l) === 0) ?? "#";
}

/** Letter headings for an A–Z list: # first, then A to Z, each heading exactly once. */
export function withLetters<T extends { id: string; label: string; heading?: boolean }>(vs: T[]): (T | (T & { heading: true }))[] {
  const keyed = vs.map((v) => ({ v, letter: letterOf(v.label) }));
  keyed.sort((a, b) => (a.letter === b.letter ? collator.compare(a.v.label, b.v.label) : a.letter === "#" ? -1 : b.letter === "#" ? 1 : a.letter.localeCompare(b.letter)));
  const out: (T | (T & { heading: true }))[] = [];
  let last = "";
  for (const { v, letter } of keyed) {
    if (letter !== last) {
      out.push({ ...v, id: `letter-${letter}`, label: letter, heading: true });
      last = letter;
    }
    out.push(v);
  }
  return out;
}

/** Value label → the result-page title. */
export function titleFor(v: FacetValueCount): string {
  return v.label;
}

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
  const open = useUiStore((s) => s.indexOpen);
  const set = useUiStore((s) => s.set);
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

export function IndexMenuBody({ onClose, embedded = false }: { onClose: () => void; embedded?: boolean }) {
  const navigate = useNavigate();
  const cityLabel = useCityLabel();
  const counts = useIndexCounts();
  const settings = useSettings();
  const [active, setActive] = useState("elements");
  const combos = useIndexCombinations(active === "combinations");
  const hideEmpty = settings.data?.hideEmptyIndexValues ?? false;
  const hoverPreview = settings.data?.indexHoverPreview ?? true;
  const [grouped, setGrouped] = useState(false);
  const [filter, setFilter] = useState("");
  const [focusIdx, setFocusIdx] = useState(-1);
  const [zone, setZone] = useState<"rail" | "values">("rail");
  const railRef = useRef<HTMLDivElement>(null);
  const valuesRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);

  const byKey = useMemo(() => new Map((counts.data ?? []).map((f) => [f.key, f])), [counts.data]);
  const rail: RailEntry[] = useMemo(() => {
    const facets: RailEntry[] = FACET_ORDER.filter((k) => byKey.has(k)).map((k) => ({ key: k, label: byKey.get(k)!.name, kind: "facet" }));
    // Custom facets shown in the index follow the built-ins.
    for (const f of counts.data ?? []) {
      if (!FACET_ORDER.includes(f.key) && !["photographers", "countries", "decade", "orientation", "has-boxes", "status", "locations"].includes(f.key) && f.values.length) {
        facets.push({ key: f.key, label: f.name, kind: "facet" });
      }
    }
    return [
      ...facets,
      { key: "combinations", label: strings.index.combinations, kind: "facet" },
      { key: "favorites", label: strings.index.favorites, kind: "link", to: "/browse", query: "is:favorite" },
      { key: "inbox", label: strings.index.inbox, kind: "link", to: "/inbox" },
      { key: "missing", label: strings.index.missing, kind: "link", to: "/missing" },
      { key: "general", label: strings.index.general, kind: "facet" },
    ];
  }, [byKey, counts.data]);

  const facet: FacetCounts | undefined = active === "general" || active === "combinations" ? undefined : byKey.get(active);
  const values: (FacetValueCount & { facetName?: string; heading?: boolean })[] = useMemo(() => {
    let vs: (FacetValueCount & { facetName?: string; heading?: boolean })[];
    if (active === "general") {
      vs = (counts.data ?? [])
        .filter((f) => !["decade", "orientation", "has-boxes", "status", "locations"].includes(f.key))
        .flatMap((f) => f.values.map((v) => ({ ...v, facetName: f.name })));
      vs.sort((a, b) => a.label.localeCompare(b.label));
    } else if (active === "combinations") {
      vs = [...(combos.data ?? [])].sort((a, b) => a.label.localeCompare(b.label));
    } else if (!facet) {
      vs = [];
    } else if (grouped && HIERARCHICAL.has(active)) {
      const groups = facet.values.filter((v) => !v.parentId);
      vs = groups.flatMap((g) => [{ ...g, heading: true }, ...facet.values.filter((v) => v.parentId === g.id).sort((a, b) => a.label.localeCompare(b.label))]);
    } else {
      vs = [...facet.values].sort((a, b) => a.label.localeCompare(b.label));
    }
    if (hideEmpty) vs = vs.filter((v) => v.count > 0 || v.heading);
    const f = filter.trim().toLowerCase();
    if (f) vs = vs.filter((v) => !v.heading && v.label.toLowerCase().includes(f));
    // The general index is a dictionary: a letter heading before each run.
    else if (active === "general") vs = withLetters(vs);
    return vs;
  }, [active, facet, grouped, hideEmpty, filter, counts.data, combos.data]);
  const selectable = useMemo(() => values.filter((v) => !v.heading), [values]);
  const viOf = useMemo(() => new Map(selectable.map((v, i) => [v, i])), [selectable]);

  const openValue = useCallback(
    (v: FacetValueCount & { facetName?: string }) => {
      onClose();
      const key = active === "general" ? (counts.data ?? []).find((f) => f.name === v.facetName)?.key : active === "combinations" ? undefined : active;
      if (key === "buildings") void navigate({ to: "/building/$id", params: { id: v.id } });
      else if (key === "architects" || key === "photographers") void navigate({ to: "/person/$id", params: { id: v.id } });
      else if (key === "collections") void navigate({ to: "/collection/$id", params: { id: v.id } });
      else if (key === "cities" || key === "countries") void navigate({ to: "/place/$kind/$name", params: { kind: key === "cities" ? "city" : "country", name: v.label } });
      else if (key && byKey.get(key) && !["collections", "decade", "orientation", "has-boxes", "status"].includes(key)) void navigate({ to: "/tag/$id", params: { id: v.id } });
      else void navigate({ to: "/browse", search: { q: v.clause, title: titleFor(v) } });
    },
    [navigate, onClose, active, counts.data, byKey],
  );
  const openRail = (e: RailEntry) => {
    if (e.kind === "link") {
      onClose();
      if (e.query) void navigate({ to: "/browse", search: { q: e.query, title: e.label } });
      else void navigate({ to: e.to });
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

  // Keyboard
  const railIdx = rail.findIndex((r) => r.key === active);
  const onKeyDown = (e: React.KeyboardEvent) => {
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
        if (next.kind === "facet") setActive(next.key);
        else setActive(next.key);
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
        openValue(selectable[focusIdx]!);
      }
    }
    // Typing filters the values.
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && document.activeElement !== filterRef.current) {
      setZone("values");
      setFocusIdx(0);
      filterRef.current?.focus();
    }
  };
  useEffect(() => {
    if (!embedded) railRef.current?.focus();
  }, [embedded]);
  useEffect(() => {
    if (zone === "values" && focusIdx >= 0) valuesRef.current?.querySelector<HTMLElement>(`[data-vi="${focusIdx}"]`)?.scrollIntoView({ block: "nearest" });
  }, [zone, focusIdx]);

  const [hovered, setHovered] = useState<FacetValueCount | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  return (
    <div className="flex" style={{ height: embedded ? "100%" : "min(72vh, 720px)" }} onKeyDown={onKeyDown} onPointerMove={(e) => {
      pointer.current = [...pointer.current.slice(-3), { x: e.clientX, y: e.clientY }];
    }}>
      <div ref={railRef} tabIndex={0} role="menu" aria-label={strings.shell.index} className="al-scroll w-[var(--al-rail-w)] shrink-0 bg-surface p-3 outline-none" onFocus={() => setZone("rail")}>
        {rail.map((r, i) => (
          <div key={r.key}>
            {r.key === "combinations" && <div className="mx-4 my-3 h-px bg-line" />}
            {r.key === "general" && <div className="mx-4 my-3 h-px bg-line" />}
            <button
              type="button"
              role="menuitem"
              aria-haspopup={r.kind === "facet" ? "true" : undefined}
              aria-current={r.key === active || undefined}
              onPointerEnter={() => hoverRail(r)}
              onClick={() => openRail(r)}
              className={cn(
                "flex w-full items-center justify-between rounded-md px-4 text-left text-sm transition-colors duration-[var(--al-dur-fast)]",
                r.key === active ? "bg-canvas text-ink shadow-raised" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
                zone === "rail" && i === railIdx && "underline decoration-brand decoration-2 underline-offset-4",
              )}
              style={{ height: "var(--al-index-row-h)" }}
            >
              {titleCase(r.label)}
              {r.kind === "facet" && r.key !== "general" && r.key !== "combinations" && (
                <span className={cn("text-ink-4", r.key === active && "text-ink")}>
                  <IconChevron />
                </span>
              )}
            </button>
          </div>
        ))}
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
            placeholder={strings.index.filter}
            aria-label={strings.index.filter}
            className="h-8 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-4 focus:outline-none"
          />
          {HIERARCHICAL.has(active) && (
            <Segmented<"az" | "grouped">
              label="Order"
              size="xs"
              value={grouped ? "grouped" : "az"}
              onChange={(v) => setGrouped(v === "grouped")}
              options={[
                { value: "az", label: strings.index.aToZ },
                { value: "grouped", label: strings.index.grouped },
              ]}
            />
          )}
        </div>
        <div ref={valuesRef} className="al-scroll flex-1 px-8 py-6" onFocus={() => setZone("values")}>
          {values.length === 0 ? (
            <p className="text-sm text-ink-3">{counts.isPending || (active === "combinations" && combos.isPending) ? " " : active === "combinations" ? strings.index.noCombinations : strings.index.empty}</p>
          ) : (
            <ul className="columns-2 gap-10 [column-fill:balance] lg:columns-3 min-[1800px]:columns-4" role="menu" aria-label={facet?.name ?? (active === "combinations" ? strings.index.combinations : strings.index.general)}>
              {values.map((v) => {
                if (v.heading) {
                  return (
                    <li key={`h-${v.id}`} className="break-after-avoid pt-3 pb-1 text-2xs font-medium text-ink-3 first:pt-0">
                      {v.label}
                    </li>
                  );
                }
                const vi = viOf.get(v) ?? -1;
                const focused = zone === "values" && vi === focusIdx;
                return (
                  <li key={`${v.id}-${v.facetName ?? ""}`} className="break-inside-avoid">
                    <button
                      type="button"
                      role="menuitem"
                      data-vi={vi}
                      onClick={() => openValue(v)}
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
                        "group w-full text-left text-md text-ink transition-colors duration-[var(--al-dur-fast)] hover:text-brand",
                        focused && "text-brand",
                        v.count === 0 && "text-ink-3",
                      )}
                      style={{ lineHeight: "var(--al-leading-index)" }}
                    >
                      {active === "cities" ? cityLabel(v.label) : v.label}
                      <span className="tabular ml-2 text-xs text-ink-4 group-hover:text-ink-3">{v.count > 0 ? v.count.toLocaleString() : ""}</span>
                      {v.facetName && <span className="ml-2 text-xs text-ink-4">{v.facetName}</span>}
                    </button>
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

/** Four thumbnails from the hovered value. */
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
