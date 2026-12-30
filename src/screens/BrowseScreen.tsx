import { openEditor } from "@/components/edit/BulkEdit";
import { Count } from "@/components/ui/count";
import { CONTEXTS } from "@/lib/snipFrame";
import { useNavigate } from "@tanstack/react-router";
import { motion } from "motion/react";
import { useMemo, useState } from "react";
import { NewCollectionDialog } from "@/components/collections/NewCollectionDialog";
import { useSearch } from "@/ipc/queries";
import type { GroupBy, ResultMode, SortKey } from "@/ipc/types";
import { errorMessage, IpcError } from "@/ipc";
import { Grid } from "@/components/grid/Grid";
import { Skeleton, useSkeleton } from "@/components/ui/skeleton";
import { Segmented, Slider } from "@/components/ui/controls";
import { DropdownMenu } from "@/components/ui/menu";
import { Button } from "@/components/ui/button";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { partsOf } from "@/lib/queryText";
import { FilterTokens } from "@/components/grid/FilterTokens";
import { QuickTagBar } from "@/components/grid/QuickTagBar";
import { setScope, useScope } from "@/lib/scope";
import { DEFAULT_GRID_SIZE, selectedAssetIds, useUiStore, type GridView } from "@/state/ui";
import { strings } from "@/strings";


export function BrowseScreen({
  query,
  title,
  titleFromQuery = false,
  facts,
  layoutId,
  children,
  below,
  onQueryChange,
}: {
  query: string;
  title: string;
  /** The title only restates the query: the filters themselves are the header. */
  titleFromQuery?: boolean;
  facts?: React.ReactNode;
  layoutId?: string;
  /** Actions at the right of the title. */
  children?: React.ReactNode;
  below?: React.ReactNode;
  /** The query is kept elsewhere (a smart collection), which changes it. */
  onQueryChange?: (q: string) => void;
}) {
  const navigate = useNavigate();
  const ui = useUiStore();
  const ownQuery = !!onQueryChange;
  const req = useMemo(
    // A smart collection holds what its search finds, whichever half of the library shows (D-169).
    () => ({ query, mode: ui.mode, sort: ui.sort, reverse: ui.reverse, group: ui.group, seed: ui.randomSeed, padding: ui.snipContext, ...(ownQuery ? { domain: null } : {}) }),
    [ownQuery, query, ui.mode, ui.sort, ui.reverse, ui.group, ui.randomSeed, ui.snipContext],
  );
  const search = useSearch(req);
  // The padding behind the results on screen (the previous one while new results load).
  const [shownPadding, setShownPadding] = useState(req.padding);
  if (search.data && !search.isPlaceholderData && shownPadding !== req.padding) setShownPadding(req.padding);
  const showSkeleton = useSkeleton(search.isPending);
  const reduce = useReduceMotion();
  const compact = titleFromQuery && !onQueryChange && query.trim().length > 0;
  // A lone filter that the title already names is not said twice (D-143): "Kolumba" over a
  // "Kolumba" token. The search field still shows it, and clears it.
  const parts = partsOf(query);
  const lone = parts.length === 1 && !parts[0]!.negated && parts[0]!.groups.length === 1 && parts[0]!.groups[0]!.length === 1 ? parts[0]!.groups[0]![0]! : null;
  const repeats = lone !== null && lone.localeCompare(title, undefined, { sensitivity: "base" }) === 0;
  const setQuery = (q: string) => (onQueryChange ? onQueryChange(q.trim()) : void navigate({ to: "/browse", search: { q: q.trim(), title: undefined } }));
  const queryError = search.error instanceof IpcError && search.error.appError.kind === "query" ? search.error.appError : null;
  const count = search.data && <Count value={search.data.imageCount + search.data.snipCount} />;

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="shrink-0 px-6 pt-7 pb-4">
          <div className="flex items-end justify-between gap-6">
            <div className="min-w-0">
              {compact ? (
                <>
                  <h1 className="sr-only">{title}</h1>
                  <FilterTokens query={query} onQuery={setQuery} size="lg">
                    {count}
                  </FilterTokens>
                </>
              ) : (
                <div className="flex items-baseline text-3xl">
                  <motion.h1 layoutId={reduce ? undefined : layoutId} transition={motionTokens().glideMove} className="display line-clamp-2 min-w-0 pb-[0.12em] font-bold" title={title}>
                    {title}
                  </motion.h1>
                  {count}
                </div>
              )}
              {facts && <div className="mt-2 text-xs text-ink-2">{facts}</div>}
            </div>
            {children}
          </div>
          {below}
          {!compact && !onQueryChange && !repeats && <FilterTokens query={query} onQuery={setQuery} className="mt-4" />}
          <Toolbar result={search.data ?? null} query={onQueryChange ? "" : query} title={title} />
        </header>
        <div className="relative min-h-0 flex-1">
          <QuickTagBar />
          {queryError ? (
            <EmptyState title={queryError.message} hint={query.slice(queryError.start, queryError.end) ? `“${query.slice(queryError.start, queryError.end)}”` : ""} action={<Button onClick={() => setQuery("")}>{strings.grid.clear}</Button>} />
          ) : search.isError ? (
            <EmptyState title={errorMessage(search.error)} />
          ) : showSkeleton ? (
            <GridSkeleton />
          ) : search.data && search.data.ids.length === 0 ? (
            <NothingFound query={query} scoped={!ownQuery} onClear={() => setQuery("")} />
          ) : search.data ? (
            <Grid
              result={search.data}
              padding={shownPadding}
              covers={ui.group === "building"}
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


function Toolbar({ result, query, title }: { result: { imageCount: number; snipCount: number; snipsActive: boolean } | null; query: string; title: string }) {
  const ui = useUiStore();
  const [saving, setSaving] = useState(false);
  const sorts = strings.grid.sorts;
  // What is selected and still shown: a selection outlives a change of results (tagged images
  // leave the Inbox), and only what is in view is counted or edited.
  const shown = ui.result?.ids.filter((id) => ui.selection.has(id)).length ?? 0;
  const groups = strings.grid.groups;
  return (
    <div className="mt-5 flex items-start gap-x-6 border-b border-line pb-2">
      <span className="tabular shrink-0 text-sm leading-6 text-ink-3" aria-live="polite">
        {result ? strings.grid.count(result.imageCount, result.snipCount) : " "}
        {shown > 0 && <span className="ml-3 text-ink">{strings.grid.selected(shown)}</span>}
      </span>
      {/* Changing what is selected happens in one place: the panel of an open image, or bulk edit. */}
      {shown > 0 && (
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

/** No results. While only one half of the library shows, that is said first: the other may have them (D-169). */
function NothingFound({ query, scoped, onClear }: { query: string; scoped: boolean; onClear: () => void }) {
  const shown = useScope();
  const scope = scoped ? shown : null;
  const d = strings.domain;
  const clear = <Button onClick={onClear}>{strings.grid.clear}</Button>;
  if (!scope) return <EmptyState title={strings.grid.empty} hint={strings.grid.emptyHint} action={query ? clear : undefined} />;
  const both = <Button onClick={() => setScope("both")}>{d.showBoth}</Button>;
  if (query.trim()) {
    return (
      <EmptyState
        title={d.noneIn[scope]}
        hint={d.onlyShown[scope]}
        action={
          <div className="flex gap-2">
            {both}
            {clear}
          </div>
        }
      />
    );
  }
  return (
    <EmptyState
      title={scope === "art" ? d.noArt : d.noArchitecture}
      hint={scope === "art" ? d.noArtHint : d.noArchitectureHint}
      action={
        <div className="flex gap-2">
          <Button variant="primary" onClick={() => useUiStore.getState().set({ add: [] })}>
            {strings.add.openHint}
          </Button>
          {both}
        </div>
      }
    />
  );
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
