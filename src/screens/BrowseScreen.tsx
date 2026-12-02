import { openEditor } from "@/components/edit/BulkEdit";
import { HeroBand } from "@/components/PageHero";
import { Count } from "@/components/ui/count";
import { useCityLabel } from "@/lib/useCityLabel";
import { titleCase } from "@/lib/titleCase";
import { foldKind, kindPlural } from "@/lib/works";
import { CONTEXTS } from "@/lib/snipFrame";
import { useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useMemo, useState } from "react";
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
import { clauseState, toggleClause } from "@/lib/queryText";
import { FilterTokens } from "@/components/grid/FilterTokens";
import { cn } from "@/lib/utils";
import { DEFAULT_GRID_SIZE, useUiStore, type GridView } from "@/state/ui";
import { strings } from "@/strings";


export function BrowseScreen({ query, title, titleFromQuery = false, facts, layoutId, children, lead, below, sidebar = true, groupDefault, onQueryChange, hero }: { query: string; title: string; /** The title only restates the query: show the filters themselves as the header instead. */ titleFromQuery?: boolean; facts?: React.ReactNode; layoutId?: string; children?: React.ReactNode; lead?: React.ReactNode; below?: React.ReactNode; sidebar?: boolean; groupDefault?: GroupBy; onQueryChange?: (q: string) => void; /** The page opens on a hero: its image full width behind the name, the header filling the first screen and scrolling away with the images (D-112, D-113). */ hero?: { assetId: string | null; kind?: React.ReactNode; onChangeImage?: () => void; changeLabel?: string } }) {
  const navigate = useNavigate();
  const ui = useUiStore();
  const group = groupDefault && ui.group === "none" ? groupDefault : ui.group;
  const req = useMemo(
    () => ({ query, mode: ui.mode, sort: ui.sort, reverse: ui.reverse, group, seed: ui.randomSeed, padding: ui.snipContext }),
    [query, ui.mode, ui.sort, ui.reverse, group, ui.randomSeed, ui.snipContext],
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
  const compact = titleFromQuery && !onQueryChange && query.trim().length > 0;
  const setQuery = (q: string) => (onQueryChange ? onQueryChange(q.trim()) : void navigate({ to: "/browse", search: { q: q.trim(), title: undefined } }));
  const queryError = search.error instanceof IpcError && search.error.appError.kind === "query" ? search.error.appError : null;
  // With a hero, the header goes into the grid's scroll once there are images to scroll to.
  const scrolling = !!hero && !queryError && !!search.data && search.data.ids.length > 0;

  return (
    <div className="flex h-full min-h-0">
      {showSidebar && <FacetSidebar data={facets.data ?? []} query={query} onQuery={setQuery} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {(() => {
          const plain = (
        <header className="shrink-0 px-6 pt-7 pb-4">
          {lead}
          <div className="flex items-end justify-between gap-6">
            <div className="min-w-0">
              {compact ? (
                // A search has no name of its own: its filters are the header, each with an icon
                // for what it is and a way out. The sentence form stays as the page's heading
                // for screen readers.
                <div>
                  <h1 className="sr-only">{title}</h1>
                  <FilterTokens query={query} onQuery={setQuery} size="lg">
                    {search.data && <Count size="lg" value={search.data.imageCount + search.data.snipCount} />}
                  </FilterTokens>
                </div>
              ) : (
              <div className="flex items-start gap-1">
              <motion.h1
                layoutId={reduce ? undefined : layoutId}
                transition={m.glideMove}
                className="display line-clamp-2 min-w-0 pb-[0.12em] text-3xl font-bold"
                style={{ letterSpacing: "var(--al-tracking-display)" }}
                title={title}
              >
                {title}
              </motion.h1>
              {search.data && <Count size="lg" value={search.data.imageCount + search.data.snipCount} />}
              </div>
              )}
              {facts && <div className="mt-2 text-xs text-ink-2">{facts}</div>}
            </div>
            {children}
          </div>
          {below}
          {!compact && !onQueryChange && <FilterTokens query={query} onQuery={setQuery} className="mt-4" />}
          <Toolbar result={search.data ?? null} query={onQueryChange ? "" : query} title={title} />
        </header>
          );
          // A page about one thing: the hero, then its facts, and the toolbar's rule closing the first
          // screen at the foot of the window (D-113).
          const heroHeader = hero && (
        <header className={cn("flex shrink-0 flex-col", scrolling && "flex-1")}>
          <HeroBand
            assetId={hero.assetId}
            kind={hero.kind}
            title={title}
            count={search.data && <Count size="lg" value={search.data.imageCount + search.data.snipCount} />}
            actions={children}
            onChangeImage={hero.onChangeImage}
            changeLabel={hero.changeLabel}
            titleSlot={
              layoutId && !reduce ? (
                <motion.h1 layoutId={layoutId} transition={m.glideMove} className="display line-clamp-2 min-w-0 pb-[0.16em] text-display leading-[1.02] font-bold [overflow-wrap:break-word]" style={{ letterSpacing: "var(--al-tracking-display)" }} title={title}>
                  {title}
                </motion.h1>
              ) : undefined
            }
          />
          <div className="px-6">
            {facts && <div className="mt-3 text-sm text-ink-2">{facts}</div>}
            {below}
            {!onQueryChange && <FilterTokens query={query} onQuery={setQuery} className="mt-4" />}
            <Toolbar result={search.data ?? null} query={onQueryChange ? "" : query} title={title} />
          </div>
        </header>
          );
          const header = heroHeader || plain;
          return (
            <>
        {!scrolling && header}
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
              top={scrolling ? header : undefined}
              padding={shownPadding}
              covers={group === "building"}
              label={title}
              onOpen={(i) => {
                const d = search.data!;
                ui.set({ viewer: { assetId: d.assetIds[i]!, regionId: d.kinds[i] === "r" ? d.ids[i]! : null, from: d.kinds[i] === "r" ? "snip" : "grid" } });
              }}
            />
          ) : null}
        </div>
            </>
          );
        })()}
      </div>
    </div>
  );
}


/** The images of the selection (a selected snip counts as its image), each once. */
function selectedAssetIds(): string[] {
  const st = useUiStore.getState();
  if (!st.result) return [];
  const out = new Set<string>();
  st.result.ids.forEach((id, n) => {
    if (st.selection.has(id)) out.add(st.result!.assetIds[n]!);
  });
  return [...out];
}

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
      {/* Changing what is selected happens in one place: the panel of an open image, or bulk edit. */}
      {ui.selection.size > 0 && (
        <Button variant="primary" size="sm" className="-my-0.5 shrink-0" title={strings.edit.bulkHint} onClick={() => openEditor(selectedAssetIds())}>
          {strings.edit.bulkAction(selectedAssetIds().length)}
        </Button>
      )}
      {/* The controls wrap as one right-aligned group, so a narrow window never strands one of them on the left. */}
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-6 gap-y-2">
      {query.trim() && (
        <>
          <button type="button" className="text-xs text-ink-2 hover:text-ink" onClick={() => setSaving(true)}>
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
        <DropdownMenu items={CONTEXTS.map((c) => ({ label: strings.grid.contextValue(c), onSelect: () => ui.set({ snipContext: c }) }))}>
          <button type="button" className="text-xs text-ink-2 hover:text-ink" title={strings.grid.contextHint}>
            {strings.grid.context}: <span className="text-ink">{strings.grid.contextValue(ui.snipContext)}</span>
          </button>
        </DropdownMenu>
      )}
      <DropdownMenu
        items={(Object.keys(sorts) as SortKey[]).map((k) => ({ label: sorts[k], onSelect: () => ui.set({ sort: k, randomSeed: k === "random" ? Math.floor(Math.random() * 1e6) : ui.randomSeed }) }))}
      >
        <button type="button" className="text-xs text-ink-2 hover:text-ink">
          {strings.grid.sort}: <span className="text-ink">{sorts[ui.sort]}</span>
        </button>
      </DropdownMenu>
      <DropdownMenu items={(Object.keys(groups) as GroupBy[]).map((k) => ({ label: groups[k], onSelect: () => ui.set({ group: k }) }))}>
        <button type="button" className="text-xs text-ink-2 hover:text-ink">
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
        <Slider label={strings.grid.size} title={strings.grid.sizeReset} resetTo={DEFAULT_GRID_SIZE} min={120} max={420} step={10} value={ui.gridSize} onChange={(gridSize) => ui.set({ gridSize })} />
      </div>
      </div>
    </div>
  );
}

function FacetSidebar({ data, query, onQuery }: { data: FacetCounts[]; query: string; onQuery: (q: string) => void }) {
  // Works are not listed here: a kind of work opens the gallery of its works (WorksScreen).
  const navigate = useNavigate();
  const cityLabel = useCityLabel();
  const openWorks = (clause: string) => void navigate({ to: "/works/$kind", params: { kind: foldKind(kindOfClause(clause)) }, search: { q: query.trim() || undefined } });
  const order = ["elements", "architects", "kinds", "materiality", "types", "spaces", "media", "styles", "ideas", "cities", "countries", "photographers", "decade", "orientation", "has-boxes", "status", "collections"];
  const facets = order.map((k) => data.find((f) => f.key === k)).filter((f): f is FacetCounts => !!f && f.values.length > 0);
  // A pick adds the value to its field (element:arch+ceiling); picking it again takes it out.
  const pick = (clause: string, exclude: boolean) => {
    const next = toggleClause(query, clause, exclude);
    if (next !== query.trim()) onQuery(next);
  };
  // The first heading starts level with the top of the page title beside it.
  return (
    <aside className="al-scroll w-[264px] shrink-0 border-r border-line bg-surface px-4 pt-[24px] pb-6" aria-label="Facets">
      {facets.map((f) => (
        <section key={f.key} className="mb-6">
          <h2 className="mb-2 px-2 font-display text-md font-bold text-ink">{titleCase(f.name)}</h2>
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
                      title={f.key === "kinds" ? strings.works.seeAll(kindPlural(kindOfClause(v.clause))) : `${v.clause} (${state ? strings.grid.pickedHint : strings.grid.pickHint})`}
                      onClick={(e) => (f.key === "kinds" && !e.altKey ? openWorks(v.clause) : pick(v.clause, e.altKey))}
                      className={cn(
                        "relative flex w-full items-start rounded-sm px-2 py-1.5 text-left text-base text-ink-2 transition-colors duration-[var(--al-dur-fast)] hover:bg-surface-2 hover:text-brand",
                        state === "on" && "bg-canvas font-medium text-ink before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-brand hover:bg-canvas",
                        state === "off" && "text-danger line-through",
                      )}
                    >
                      <span className="truncate">{f.key === "cities" ? cityLabel(v.label) : v.label}</span>
                      <Count size="sm" value={v.count} />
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

/** The kind in a `kind:` clause (`kind:"art installation"` gives `art installation`). */
const kindOfClause = (clause: string) => clause.replace(/^-?kind:/, "").replace(/^"|"$/g, "");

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
      <h2 className="display max-w-xl text-2xl font-bold">{title}</h2>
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
