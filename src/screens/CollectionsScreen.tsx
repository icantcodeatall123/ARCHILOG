import { useNavigate } from "@tanstack/react-router";
import { Reorder } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { useCollection, useCollections, useExecute, useSearch } from "@/ipc/queries";
import { imageUrls } from "@/ipc/images";
import type { CollectionInfo, CollectionView } from "@/ipc/types";
import { typing } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/controls";
import { Dialog } from "@/components/ui/dialog";
import { Grid } from "@/components/grid/Grid";
import { Thumb } from "@/components/grid/Thumb";
import { cardImage } from "@/components/grid/Card";
import { useCards } from "@/components/grid/useCards";
import { PresentMode } from "@/components/present/PresentMode";
import { BrowseScreen, EmptyState } from "./BrowseScreen";
import { NewCollectionDialog } from "@/components/collections/NewCollectionDialog";

const s = strings.collections;

function coverUrl(c: CollectionInfo, padding: number): string | null {
  if (!c.cover) return null;
  if (c.cover.regionId) return imageUrls.crop(c.cover.regionId, c.cover.regionVersion ?? 1, 512, padding);
  return imageUrls.thumb(c.cover.assetId, c.cover.contentHash, 512);
}

/** The chosen cover, the first item, or for a smart collection its first result. */
function Cover({ c, padding }: { c: CollectionInfo; padding: number }) {
  const smart = c.kind === "smart" && !c.cover && !!c.query;
  const first = useSearch({ query: smart ? (c.query ?? "") : "", mode: "fullImages" }, smart);
  const cards = useCards(first.data?.kinds.slice(0, 1) ?? "", smart ? (first.data?.ids.slice(0, 1) ?? []) : []);
  const url = coverUrl(c, padding) ?? (cards[0] ? cardImage(cards[0], padding) : null);
  return url ? <Thumb src={url} alt="" className="h-full w-full transition-opacity duration-[var(--al-dur-fast)] group-hover:opacity-90" /> : null;
}

/** All collections as a grid of covers. */
export function CollectionsScreen() {
  const list = useCollections();
  const navigate = useNavigate();
  const padding = useUiStore((st) => st.cropPadding);
  const [creating, setCreating] = useState(false);
  const data = list.data ?? [];
  return (
    <div className="al-scroll h-full">
      <header className="flex items-end justify-between gap-6 px-6 pt-7 pb-6">
        <div className="flex items-start gap-2">
          <h1 className="display text-3xl font-medium uppercase" style={{ letterSpacing: "var(--al-tracking-display)" }}>
            {s.title}
          </h1>
          {list.data && <span className="tabular pt-1 text-md text-brand">{data.length}</span>}
        </div>
        <Button variant="primary" onClick={() => setCreating(true)}>
          {s.new}
        </Button>
      </header>
      {list.data && data.length === 0 ? (
        <div className="h-[60vh]">
          <EmptyState title={s.empty} hint={s.emptyHint} action={<Button onClick={() => setCreating(true)}>{s.new}</Button>} />
        </div>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-6 gap-y-8 px-6 pb-12">
          {data.map((c) => (
            <li key={c.id}>
              <button type="button" className="group block w-full text-left" onClick={() => void navigate({ to: "/collection/$id", params: { id: c.id } })}>
                <div className="aspect-[4/3] w-full overflow-hidden bg-skeleton">
                  <Cover c={c} padding={padding} />
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-3">
                  <span className="caps min-w-0 truncate text-md text-ink group-hover:text-brand" title={c.name}>
                    {c.name}
                  </span>
                  {c.kind === "manual" && <span className="tabular shrink-0 text-sm text-ink-3">{c.itemCount.toLocaleString()}</span>}
                </div>
                <div className="mt-0.5 truncate text-sm text-ink-3">{c.kind === "smart" ? <span className="text-brand">{s.smart}</span> : null}{c.kind === "smart" && c.query ? <span className="ml-2">{c.query}</span> : null}{c.kind === "manual" && c.note ? c.note : null}</div>
              </button>
            </li>
          ))}
        </ul>
      )}
      <NewCollectionDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

/** One collection: manual (ordered items with notes) or smart (a saved search). */
export function CollectionScreen({ id }: { id: string }) {
  const padding = useUiStore((st) => st.cropPadding);
  const view = useCollection(id, padding);
  if (view.isError) return <EmptyState title={strings.errors.notFound("collection")} />;
  if (!view.data) return null;
  return view.data.info.kind === "smart" ? <SmartCollection view={view.data} /> : <ManualCollection view={view.data} />;
}

function useExport(id: string) {
  return async () => {
    try {
      const r = await api.exportCollection(id, useUiStore.getState().cropPadding);
      if (r) toast(s.exported(r.written, r.folder), { duration: 6000, description: r.failed ? s.exportFailed(r.failed) : undefined });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
}

/** P presents the collection while this screen is visible. */
function usePresentKey(onPresent: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === "p" || e.key === "P") && !e.ctrlKey && !e.metaKey && !typing(e) && !useUiStore.getState().viewer) {
        e.preventDefault();
        onPresent();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onPresent]);
}

function CollectionActions({ info, onPresent, extra }: { info: CollectionInfo; onPresent: () => void; extra?: React.ReactNode }) {
  const execute = useExecute();
  const navigate = useNavigate();
  const exportIt = useExport(info.id);
  const [renaming, setRenaming] = useState(false);
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button variant="primary" onClick={onPresent} title={`${s.present} (P)`}>
        {s.present}
      </Button>
      {extra}
      <Button variant="ghost" onClick={() => void exportIt()}>
        {s.export}
      </Button>
      <Button variant="ghost" onClick={() => setRenaming(true)}>
        {s.rename}
      </Button>
      <Button
        variant="ghost"
        className="text-danger hover:text-danger"
        onClick={() => execute.mutate({ type: "deleteCollection", collectionId: info.id }, { onSuccess: () => void navigate({ to: "/collections" }) })}
      >
        {s.delete}
      </Button>
      <TextDialog open={renaming} onOpenChange={setRenaming} title={s.rename} label={s.name} initial={info.name} onSave={(name) => execute.mutate({ type: "updateCollection", collectionId: info.id, name })} />
    </div>
  );
}

function TextDialog({ open, onOpenChange, title, label, initial, onSave, hint }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; label: string; initial: string; onSave: (v: string) => void; hint?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!value.trim()) return;
          onSave(value.trim());
          onOpenChange(false);
        }}
      >
        <label className="block">
          <span className="caps text-2xs text-ink-3">{label}</span>
          <Input autoFocus value={value} onChange={(e) => setValue(e.target.value)} className="mt-1" />
          {hint && <span className="mt-1 block text-sm text-ink-3">{hint}</span>}
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {s.cancel}
          </Button>
          <Button variant="primary" type="submit" disabled={!value.trim()}>
            {s.save}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** The collection note: click to edit, saved on blur. */
function NoteEditor({ info }: { info: CollectionInfo }) {
  const execute = useExecute();
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? info.note ?? "";
  return (
    <textarea
      value={value}
      placeholder={s.notePlaceholder}
      aria-label={s.note}
      rows={Math.min(4, Math.max(1, value.split("\n").length))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== (info.note ?? "")) execute.mutate({ type: "updateCollection", collectionId: info.id, note: draft.trim() || null });
        setDraft(null);
      }}
      className="mt-3 block w-full max-w-2xl resize-none bg-transparent text-md text-ink-2 placeholder:text-ink-4 focus:text-ink focus:outline-none"
    />
  );
}

function SmartCollection({ view }: { view: CollectionView }) {
  const info = view.info;
  const ui = useUiStore();
  const execute = useExecute();
  const [presenting, setPresenting] = useState(false);
  const [editing, setEditing] = useState(false);
  const query = info.query ?? "";
  // Same request as the grid below, so the result is shared from the cache.
  const result = useSearch({ query, mode: ui.mode, sort: ui.sort, reverse: ui.reverse, group: ui.group, seed: ui.randomSeed, padding: ui.cropPadding });
  usePresentKey(() => setPresenting(true));
  return (
    <>
      <BrowseScreen
        query={query}
        title={info.name}
        sidebar={false}
        onQueryChange={() => {}}
        facts={
          <span>
            <span className="text-brand">{s.smart}</span> <span className="normal-case">{query}</span>
          </span>
        }
        below={<NoteEditor info={info} />}
      >
        <CollectionActions
          info={info}
          onPresent={() => setPresenting(true)}
          extra={
            <Button variant="ghost" onClick={() => setEditing(true)}>
              {s.editQuery}
            </Button>
          }
        />
      </BrowseScreen>
      <TextDialog open={editing} onOpenChange={setEditing} title={s.editQuery} label={s.query} initial={query} hint={s.smartHint} onSave={(q) => execute.mutate({ type: "updateCollection", collectionId: info.id, query: q })} />
      {presenting && result.data && <PresentMode result={result.data} title={info.name} onClose={() => setPresenting(false)} />}
    </>
  );
}

function ManualCollection({ view }: { view: CollectionView }) {
  const info = view.info;
  const set = useUiStore((st) => st.set);
  const [presenting, setPresenting] = useState<number | null>(null);
  const [arranging, setArranging] = useState(false);
  const r = view.result;
  usePresentKey(() => setPresenting(0));
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 px-6 pt-7 pb-4">
        <div className="flex items-end justify-between gap-6">
          <div className="min-w-0">
            <div className="flex items-start gap-2">
              <h1 className="display line-clamp-2 min-w-0 text-3xl font-medium uppercase" style={{ letterSpacing: "var(--al-tracking-display)" }} title={info.name}>
                {info.name}
              </h1>
              <span className="tabular shrink-0 pt-1 text-md text-brand">{r.ids.length.toLocaleString()}</span>
            </div>
          </div>
          <CollectionActions
            info={info}
            onPresent={() => setPresenting(0)}
            extra={
              <Button variant="ghost" aria-pressed={arranging} className={cn(arranging && "text-ink underline decoration-brand decoration-2 underline-offset-4")} onClick={() => setArranging((a) => !a)}>
                {arranging ? s.done : s.arrange}
              </Button>
            }
          />
        </div>
        <NoteEditor info={info} />
        <div className="mt-4 border-b border-line" />
      </header>
      <div className="relative min-h-0 flex-1">
        {r.ids.length === 0 ? (
          <EmptyState title={s.emptyCollection} hint={s.emptyCollectionHint} />
        ) : arranging ? (
          <ArrangeList view={view} />
        ) : (
          <Grid
            result={r}
            label={info.name}
            onOpen={(i) => set({ viewer: { assetId: r.assetIds[i]!, regionId: r.kinds[i] === "r" ? r.ids[i]! : null, from: r.kinds[i] === "r" ? "snip" : "grid" } })}
          />
        )}
      </div>
      {presenting !== null && <PresentMode result={r} notes={view.notes} start={presenting} title={info.name} onClose={() => setPresenting(null)} />}
    </div>
  );
}

/** Drag rows to reorder; each item can have a note. One undoable command per move. */
function ArrangeList({ view }: { view: CollectionView }) {
  const execute = useExecute();
  const padding = useUiStore((st) => st.cropPadding);
  const r = view.result;
  const cards = useCards(r.kinds, r.ids);
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const index = useMemo(() => new Map(view.itemIds.map((id, i) => [id, i])), [view.itemIds]);
  const [local, setLocal] = useState<{ base: string[]; order: string[] } | null>(null);
  const order = local && local.base === view.itemIds ? local.order : view.itemIds;
  const orderRef = useRef(order);
  useEffect(() => {
    orderRef.current = order;
  });
  const commit = (itemId: string) => {
    const now = orderRef.current;
    const at = now.indexOf(itemId);
    const was = view.itemIds.indexOf(itemId);
    if (at === was) return;
    execute.mutate({ type: "moveCollectionItem", itemId, beforeItemId: now[at + 1] ?? null });
  };
  const move = (itemId: string, d: number) => {
    const at = order.indexOf(itemId);
    const to = at + d;
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    next.splice(at, 1);
    next.splice(to, 0, itemId);
    setLocal({ base: view.itemIds, order: next });
    execute.mutate({ type: "moveCollectionItem", itemId, beforeItemId: next[to + 1] ?? null });
  };
  return (
    <div className="al-scroll h-full px-6 pb-12">
      <p className="caps py-3 text-2xs text-ink-3">{s.dragHint}</p>
      <Reorder.Group axis="y" values={order} onReorder={(o) => setLocal({ base: view.itemIds, order: o })} className="max-w-4xl">
        {order.map((itemId, pos) => {
          const i = index.get(itemId) ?? 0;
          const card = byId.get(r.ids[i]!);
          const label = card ? [card.kind === "r" ? card.element : null, card.building?.name ?? card.fileName].filter(Boolean).join(" / ") : "";
          return (
            <Reorder.Item
              key={itemId}
              value={itemId}
              onDragEnd={() => commit(itemId)}
              className="flex cursor-grab items-center gap-4 border-b border-line bg-canvas py-2 active:cursor-grabbing"
              whileDrag={{ scale: 1.01, boxShadow: "var(--al-shadow-drag)" }}
            >
              <span className="tabular w-8 shrink-0 text-right text-sm text-ink-3">{pos + 1}</span>
              <div className="h-12 w-16 shrink-0 overflow-hidden bg-skeleton">{card && card.width > 0 && <Thumb src={cardImage(card, padding)} alt="" className="h-12 w-16" />}</div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-base text-ink" title={label}>
                  {label}
                </div>
                <ItemNote itemId={itemId} note={view.notes[i] ?? null} />
              </div>
              <div className="flex shrink-0 items-center gap-1" onPointerDown={(e) => e.stopPropagation()}>
                <Button variant="ghost" size="sm" aria-label={s.moveUp} disabled={pos === 0} onClick={() => move(itemId, -1)}>
                  ↑
                </Button>
                <Button variant="ghost" size="sm" aria-label={s.moveDown} disabled={pos === order.length - 1} onClick={() => move(itemId, 1)}>
                  ↓
                </Button>
                <Button variant="ghost" size="sm" onClick={() => execute.mutate({ type: "removeFromCollection", collectionId: view.info.id, itemIds: [itemId] })}>
                  {s.remove}
                </Button>
              </div>
            </Reorder.Item>
          );
        })}
      </Reorder.Group>
    </div>
  );
}

function ItemNote({ itemId, note }: { itemId: string; note: string | null }) {
  const execute = useExecute();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      value={draft ?? note ?? ""}
      placeholder={s.itemNote}
      aria-label={s.itemNote}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== (note ?? "")) execute.mutate({ type: "setCollectionItemNote", itemId, note: draft.trim() || null });
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className="mt-0.5 block w-full bg-transparent text-sm text-ink-2 placeholder:text-ink-4 focus:text-ink focus:outline-none"
    />
  );
}
