import { useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useMemo, useState, Fragment } from "react";
import { NewCollectionDialog } from "@/components/collections/NewCollectionDialog";
import { useFacetCounts, useSearch } from "@/ipc/queries";
import type { FacetCounts, GroupBy, ResultMode, SortKey } from "@/ipc/types";
import { errorMessage, IpcError } from "@/ipc";
import { Grid } from "@/components/grid/Grid";
import { Skeleton, useSkeleton } from "@/components/ui/skeleton";
import { Segmented, Slider } from "@/components/ui/controls";
import { DropdownMenu } from "@/components/ui/menu";
import { Button } from "@/components/ui/button";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { clauseState, partsOf, removeGroup, toggleClause } from "@/lib/queryText";
import { cn } from "@/lib/utils";
import { useUiStore, type GridView } from "@/state/ui";
import { strings } from "@/strings";


export function BrowseScreen({ query, title, facts, layoutId, children, lead, below, sidebar = true, groupDefault, onQueryChange }: { query: string; title: string; facts?: React.ReactNode; layoutId?: string; children?: React.ReactNode; lead?: React.ReactNode; below?: React.ReactNode; sidebar?: boolean; groupDefault?: GroupBy; onQueryChange?: (q: string) => void }) {
  const navigate = useNavigate();
  const ui = useUiStore();
  const group = groupDefault && ui.group === "none" ? groupDefault : ui.group;
  const req = useMemo(
    () => ({ query, mode: ui.mode, sort: ui.sort, reverse: ui.reverse, group, seed: ui.randomSeed, padding: ui.cropPadding }),
    [query, ui.mode, ui.sort, ui.reverse, group, ui.randomSeed, ui.cropPadding],
  );
  const search = useSearch(req);
  // The padding behind the results on screen (the previous one while new results load).
  const [shownPadding, setShownPadding] = useState(req.padding);
  if (search.data && !search.isPlaceholderData && shownPadding !== req.padding) setShownPadding(req.padding);
  const showSidebar = sidebar && ui.facetSidebar;
  const facets = useFacetCounts(query, showSidebar);
  const showSkeleton = useSkeleton(search.isPending);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const filters = partsOf(query);
  const setQuery = (q: string) => (onQueryChange ? onQueryChange(q.trim()) : void navigate({ to: "/browse", search: { q: q.trim(), title: undefined } }));
  const queryError = search.error instanceof IpcError && search.error.appError.kind === "query" ? search.error.appError : null;

  return (
    <div className="flex h-full min-h-0">
      {showSidebar && <FacetSidebar data={facets.data ?? []} query={query} onQuery={setQuery} />}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="shrink-0 px-6 pt-7 pb-4">
          {lead}
          <div className="flex items-end justify-between gap-6">
            <div className="min-w-0">
              <div className="flex items-start gap-2">
              <motion.h1
                layoutId={reduce ? undefined : layoutId}
                transition={m.springMove}
                className="display line-clamp-2 min-w-0 text-3xl font-medium"
                style={{ letterSpacing: "var(--al-tracking-display)" }}
                title={title}
              >
                {title}
              </motion.h1>
              {search.data && <span className="tabular shrink-0 pt-1 text-md text-brand">{(search.data.imageCount + search.data.snipCount).toLocaleString()}</span>}
              </div>
              {facts && <div className="caps mt-2 text-xs text-ink-2">{facts}</div>}
            </div>
            {children}
          </div>
          {below}
          {filters.length > 0 && !onQueryChange && (
            // One group per field: the field named once, then a chip per value that must match.
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2" aria-label="Filters">
              {filters.map((p, pi) => (
                <div key={`${p.field ?? p.raw}-${pi}`} className="flex flex-wrap items-center gap-1.5">
                  {p.field && <span className={cn("caps mr-0.5 text-2xs", p.negated ? "text-danger" : "text-ink-3")}>{p.negated ? `${strings.grid.not} ${p.field}` : p.field}</span>}
                  {p.groups.map((g, gi) => {
                    const label = g.join(` ${strings.grid.or} `);
                    return (
                      <Fragment key={`${label}-${gi}`}>
                        {gi > 0 && (
                          <span aria-hidden className="text-sm text-ink-4">
                            +
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => setQuery(removeGroup(query, pi, gi))}
                          className={cn("group inline-flex h-7 items-center gap-2 rounded-full border px-3 text-sm transition-colors duration-[var(--al-dur-fast)]", p.negated ? "border-danger/40 text-danger" : "border-line-strong text-ink hover:border-ink")}
                          aria-label={`Remove filter ${p.field ? `${p.negated ? "-" : ""}${p.field}:` : ""}${p.field ? g.join(",") : (p.raw ?? label)}`}
                        >
                          {label}
                          <span aria-hidden className="text-ink-4 group-hover:text-ink">×</span>
                        </button>
                      </Fragment>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
          <Toolbar result={search.data ?? null} query={onQueryChange ? "" : query} title={title} />
        </header>
        <div className="relative min-h-0 flex-1">
          {queryError ? (
            <EmptyState title={queryError.message} hint={query.slice(queryError.start, queryError.end) ? `“${query.slice(queryError.start, queryError.end)}”` : ""} action={<Button onClick={() => setQuery("")}>{strings.grid.clear}</Button>} />
          ) : search.isError ? (
            <EmptyState title={errorMessage(search.error)} />
          ) : showSkeleton ? (
            <GridSkeleton />
          ) : search.data && search.data.ids.length === 0 ? (
            <EmptyState title={strings.grid.empty} hint={strings.grid.emptyHint} action={query ? <Button onClick={() => setQuery("")}>{strings.grid.clear}</Button> : undefined} />
          ) : search.data ? (
            <Grid
              result={search.data}
              padding={shownPadding}
              label={title}
              onOpen={(i) => {
                const d = search.data!;
                ui.set({ viewer: { assetId: d.assetIds[i]!, regionId: d.kinds[i] === "r" ? d.ids[i]! : null, from: d.kinds[i] === "r" ? "snip" : "grid" } });
              }}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Space around a box in its snip card, as a fraction of the box size. */
const CROP_PADDINGS = [0, 0.05, 0.1, 0.2, 0.35];

function Toolbar({ result, query, title }: { result: { imageCount: number; snipCount: number; snipsActive: boolean } | null; query: string; title: string }) {
  const ui = useUiStore();
  const [saving, setSaving] = useState(false);
  const sorts = strings.grid.sorts;
  const groups = strings.grid.groups;
  return (
    <div className="mt-5 flex items-start gap-x-6 border-b border-line pb-2">
      <span className="tabular shrink-0 text-sm leading-6 text-ink-3" aria-live="polite">
        {result ? strings.grid.count(result.imageCount, result.snipCount) : " "}
        {ui.selection.size > 0 && <span className="ml-3 text-ink">{strings.grid.selected(ui.selection.size)}</span>}
      </span>
      {/* The controls wrap as one right-aligned group, so a narrow window never strands one of them on the left. */}
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-6 gap-y-2">
      {query.trim() && (
        <>
          <button type="button" className="caps text-xs text-ink-2 hover:text-ink" onClick={() => setSaving(true)}>
            {strings.collections.saveSearch}
          </button>
          {saving && <NewCollectionDialog open={saving} onOpenChange={setSaving} query={query} title={title === query ? "" : title} />}
        </>
      )}
      {result?.snipsActive || ui.mode !== "snipsAndImages" ? (
        <Segmented<ResultMode>
          label="Results"
          value={ui.mode}
          onChange={(mode) => ui.set({ mode })}
          options={(["snipsAndImages", "snipsOnly", "fullImages"] as const).map((v) => ({ value: v, label: strings.grid.modes[v] }))}
        />
      ) : null}
      {result && result.snipCount > 0 && ui.mode !== "fullImages" && (
        <DropdownMenu items={CROP_PADDINGS.map((p) => ({ label: strings.grid.paddingValue(p), onSelect: () => ui.set({ cropPadding: p }) }))}>
          <button type="button" className="caps text-xs text-ink-2 hover:text-ink" title={strings.grid.paddingHint}>
            {strings.grid.padding}: <span className="tabular text-ink">{strings.grid.paddingValue(ui.cropPadding)}</span>
          </button>
        </DropdownMenu>
      )}
      <DropdownMenu
        items={(Object.keys(sorts) as SortKey[]).map((k) => ({ label: sorts[k], onSelect: () => ui.set({ sort: k, randomSeed: k === "random" ? Math.floor(Math.random() * 1e6) : ui.randomSeed }) }))}
      >
        <button type="button" className="caps text-xs text-ink-2 hover:text-ink">
          {strings.grid.sort}: <span className="text-ink">{sorts[ui.sort]}</span>
        </button>
      </DropdownMenu>
      <DropdownMenu items={(Object.keys(groups) as GroupBy[]).map((k) => ({ label: groups[k], onSelect: () => ui.set({ group: k }) }))}>
        <button type="button" className="caps text-xs text-ink-2 hover:text-ink">
          {strings.grid.group}: <span className="text-ink">{groups[ui.group]}</span>
        </button>
      </DropdownMenu>
      <div className="flex shrink-0 items-center gap-6">
        <Segmented<GridView>
          label="View"
          value={ui.gridView}
          onChange={(gridView) => ui.set({ gridView })}
          options={(["justified", "uniform", "list"] as const).map((v) => ({ value: v, label: strings.grid.views[v] }))}
        />
        <Slider label={strings.grid.size} min={120} max={420} step={10} value={ui.gridSize} onChange={(gridSize) => ui.set({ gridSize })} />
      </div>
      </div>
    </div>
  );
}

function FacetSidebar({ data, query, onQuery }: { data: FacetCounts[]; query: string; onQuery: (q: string) => void }) {
  const order = ["elements", "architects", "buildings", "materiality", "types", "spaces", "media", "styles", "ideas", "cities", "countries", "photographers", "decade", "orientation", "has-boxes", "status", "collections"];
  const facets = order.map((k) => data.find((f) => f.key === k)).filter((f): f is FacetCounts => !!f && f.values.length > 0);
  // A pick adds the value to its field (element:arch+ceiling); picking it again takes it out.
  const pick = (clause: string, exclude: boolean) => {
    const next = toggleClause(query, clause, exclude);
    if (next !== query.trim()) onQuery(next);
  };
  return (
    <aside className="al-scroll w-[248px] shrink-0 border-r border-line bg-surface px-4 py-6" aria-label="Facets">
      {facets.map((f) => (
        <section key={f.key} className="mb-6">
          <h2 className="caps mb-1.5 px-2 text-2xs font-semibold text-ink-2">{f.name}</h2>
          <ul>
            {/* What the search is filtered on comes first and is marked; it is never cut off by the limit. */}
            {[...f.values.filter((v) => clauseState(query, v.clause)), ...f.values.filter((v) => !clauseState(query, v.clause))]
              .slice(0, Math.max(8, f.values.filter((v) => clauseState(query, v.clause)).length))
              .map((v) => {
                const state = clauseState(query, v.clause);
                return (
                  <li key={v.id}>
                    <button
                      type="button"
                      data-drop={dropTarget(f.key, v.id)}
                      aria-pressed={state === "on"}
                      title={`${v.clause} (${state ? strings.grid.pickedHint : strings.grid.pickHint})`}
                      onClick={(e) => pick(v.clause, e.altKey)}
                      className={cn(
                        "relative flex w-full items-baseline justify-between gap-2 rounded-sm px-2 py-1 text-left text-sm text-ink transition-colors duration-[var(--al-dur-fast)] hover:bg-surface-2 hover:text-brand",
                        state === "on" && "bg-canvas font-medium before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-brand hover:bg-canvas",
                        state === "off" && "text-danger line-through",
                      )}
                    >
                      <span className="truncate">{v.label}</span>
                      <span className="tabular text-xs text-ink-3">{v.count.toLocaleString()}</span>
                    </button>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </aside>
  );
}

/** Sidebar values that accept dropped cards. */
function dropTarget(facetKey: string, id: string): string | undefined {
  if (facetKey === "buildings") return `building:${id}`;
  if (facetKey === "collections") return `collection:${id}`;
  if (["architects", "photographers", "cities", "countries", "decade", "orientation", "has-boxes", "status"].includes(facetKey)) return undefined;
  return `tag:${id}`;
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-start justify-center px-6 pb-24">
      <h2 className="display max-w-xl text-2xl font-medium">{title}</h2>
      {hint && <p className="mt-2 max-w-xl text-md text-ink-2">{hint}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

/** Placeholders with plausible row shapes while the first results load. */
function GridSkeleton() {
  const widths = [1.5, 0.75, 1.33, 1, 1.5, 0.66, 1.78, 1, 1.25, 0.8, 1.5, 1];
  return (
    <div className="flex flex-wrap gap-1.5 px-6 pt-6" aria-hidden>
      {widths.map((a, i) => (
        <Skeleton key={i} style={{ width: 220 * a, height: 220 }} />
      ))}
    </div>
  );
}
