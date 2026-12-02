import { useNavigate } from "@tanstack/react-router";
import { Count } from "@/components/ui/count";
import { titleCase } from "@/lib/titleCase";
import { useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/ipc";
import { useExecute, useSettings } from "@/ipc/queries";
import { imageUrls } from "@/ipc/images";
import type { DuplicateGroup, DuplicateMember } from "@/ipc/types";
import { revealInExplorer } from "@/lib/actions";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Segmented, Slider } from "@/components/ui/controls";
import { Thumb } from "@/components/grid/Thumb";
import { IconFolder } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/ipc";
import { EmptyState } from "./BrowseScreen";

const s = strings.duplicates;
type Show = "all" | "exact" | "near";

/**
 * Exact duplicates (one image stored in several files) and similar images (perceptual hash).
 * Archilog never deletes files: an extra image can be removed from the library only.
 */
export function DuplicatesScreen({ assetId }: { assetId?: string }) {
  const navigate = useNavigate();
  const [show, setShow] = useState<Show>("all");
  // The slider moves freely; the (expensive) search runs once it is let go.
  const saved = useSettings().data?.duplicateThreshold;
  const [chosen, setThreshold] = useState<number | null>(null);
  const threshold = chosen ?? saved ?? 8;
  const [dragging, setDragging] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const q = useQuery({ queryKey: ["duplicates", threshold], queryFn: () => api.duplicates(threshold), placeholderData: (prev) => prev });
  const groups = useMemo(() => {
    let gs = q.data ?? [];
    if (assetId) gs = gs.filter((g) => g.members.some((m) => m.assetId === assetId));
    if (show !== "all") gs = gs.filter((g) => g.kind === show);
    return gs;
  }, [q.data, assetId, show]);
  const scoped = assetId ? (q.data ?? []).filter((g) => g.members.some((m) => m.assetId === assetId)) : (q.data ?? []);
  const exact = scoped.filter((g) => g.kind === "exact").length;
  const near = scoped.length - exact;
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual manages its own state
  const virtual = useVirtualizer({ count: groups.length, getScrollElement: () => scrollRef.current, estimateSize: () => 300, overscan: 3 });

  return (
    <div ref={scrollRef} className="al-scroll h-full">
      <header className="px-6 pt-7 pb-4">
        <div className="flex items-start gap-1">
          <h1 className="display text-3xl font-bold" style={{ letterSpacing: "var(--al-tracking-display)" }}>
            {titleCase(s.title)}
          </h1>
          {q.data && <Count size="lg" value={groups.length} />}
        </div>
        <p className="mt-2 max-w-2xl text-md text-ink-2">{s.intro}</p>
        {assetId && (
          <p className="mt-3 text-sm text-ink-2">
            {s.filtered}{" "}
            <button type="button" className="text-xs text-brand hover:underline" onClick={() => void navigate({ to: "/duplicates" })}>
              {s.showAll}
            </button>
          </p>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line pb-2">
          <Segmented<Show>
            label={s.show}
            value={show}
            onChange={setShow}
            options={[
              { value: "all", label: s.all },
              { value: "exact", label: s.exactN(exact) },
              { value: "near", label: s.nearN(near) },
            ]}
          />
          <div className="flex-1" />
          <span className="text-xs text-ink-2">{s.strictness}</span>
          <Slider label={s.strictness} min={0} max={16} step={1} value={16 - (dragging ?? threshold)} onChange={(v) => setDragging(16 - v)} onCommit={(v) => { setThreshold(16 - v); setDragging(null); }} className="w-40" />
        </div>
      </header>
      {q.isError ? (
        <div className="h-[50vh]">
          <EmptyState title={errorMessage(q.error)} />
        </div>
      ) : q.isPending ? (
        <div className="space-y-6 px-6 py-5" aria-busy>
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-6">
              <Skeleton className="h-44 w-60" />
              <Skeleton className="h-44 w-60" />
            </div>
          ))}
        </div>
      ) : groups.length === 0 ? (
        <div className="h-[50vh]">
          <EmptyState title={s.none} hint={s.noneHint} />
        </div>
      ) : (
        // Only the groups on screen are rendered (there can be thousands).
        <ul className={q.isPlaceholderData ? "relative px-6 pb-12 opacity-60" : "relative px-6 pb-12"} aria-busy={q.isPlaceholderData} style={{ height: virtual.getTotalSize() + 48 }}>
          {virtual.getVirtualItems().map((row) => {
            const g = groups[row.index]!;
            return (
              <li key={`${g.kind}-${g.members[0]?.assetId}`} data-index={row.index} ref={virtual.measureElement} className="absolute right-6 left-6 border-b border-line py-5" style={{ transform: `translateY(${row.start}px)` }}>
                <Group group={g} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Group({ group }: { group: DuplicateGroup }) {
  const files = group.members.reduce((n, m) => n + m.files.length, 0);
  return (
    <div>
      <div className="mb-3 text-xs text-ink-2">{group.kind === "exact" ? s.exactTitle(files) : s.nearTitle(group.members.length)}</div>
      <div className="flex gap-6 overflow-x-auto pb-1">
        {group.members.map((m) => (
          <Member key={m.assetId} m={m} exact={group.kind === "exact"} />
        ))}
      </div>
    </div>
  );
}

function Member({ m, exact }: { m: DuplicateMember; exact: boolean }) {
  const set = useUiStore((st) => st.set);
  const execute = useExecute();
  const aspect = m.width > 0 && m.height > 0 ? m.width / m.height : 1.5;
  return (
    <div className="w-72 shrink-0">
      <button type="button" className="al-tile al-tile-frame block h-44 max-w-full overflow-hidden rounded-md bg-skeleton" style={{ aspectRatio: String(Math.min(2, Math.max(0.5, aspect))) }} onClick={() => set({ viewer: { assetId: m.assetId, regionId: null, from: "grid" } })} aria-label={`${strings.menu.open} ${m.files[0]?.path.split(/[\\/]/).pop() ?? ""}`}>
        <Thumb src={imageUrls.thumb(m.assetId, m.contentHash, 512)} alt="" className="h-full w-full" />
      </button>
      <div className="mt-2 flex items-center gap-3 text-sm text-ink-3">
        <span className="tabular">
          {m.width} × {m.height}
        </span>
        {!exact && <span>{m.distance === 0 ? s.identical : m.distance <= 4 ? s.verySimilar : s.similar}</span>}
      </div>
      <ul className="mt-1.5 space-y-1">
        {m.files.map((f) => (
          <li key={f.fileId} className="flex items-start gap-2">
            <span className={f.status === "missing" ? "min-w-0 flex-1 text-xs text-ink-3 line-through [overflow-wrap:anywhere]" : "min-w-0 flex-1 text-xs text-ink-2 [overflow-wrap:anywhere]"}>{f.path}</span>
            <Tooltip label={strings.grid.showInExplorer}>
              <button type="button" aria-label={strings.grid.showInExplorer} className="shrink-0 text-ink-3 hover:text-ink" onClick={() => void revealInExplorer(m.assetId, f.fileId)}>
                <IconFolder />
              </button>
            </Tooltip>
          </li>
        ))}
      </ul>
      {!exact && (
        <Button variant="dangerQuiet" size="sm" className="mt-2 -ml-2.5" onClick={() => execute.mutate({ type: "removeFromLibrary", assetIds: [m.assetId] })}>
          {strings.menu.remove}
        </Button>
      )}
    </div>
  );
}
