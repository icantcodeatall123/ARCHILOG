import { cardName } from "@/lib/names";
import { IconClose } from "@/components/icons";
import { Tooltip } from "@/components/ui/tooltip";
import { MoveButtons } from "@/components/ui/rail";
import { Count } from "@/components/ui/count";
import { useNavigate } from "@tanstack/react-router";
import { MotionConfig, Reorder } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, errorMessage } from "@/ipc";
import { useCollection, useCollections, useExecute, useSearch } from "@/ipc/queries";
import { imageUrls } from "@/ipc/images";
import type { CollectionInfo, CollectionView } from "@/ipc/types";
import { typing } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useReduceMotion } from "@/lib/motion";
import { modified } from "@/lib/platform";
import { useUiStore } from "@/state/ui";
import { useLocked, useOpenPremium } from "@/lib/premium";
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
  return imageUrls.piece(c.cover.assetId, c.cover.contentHash, c.cover.cropVersion, 512);
}

/** The chosen cover, the first item, or for a smart collection its first result. */
function Cover({ c, padding }: { c: CollectionInfo; padding: number }) {
  const smart = c.kind === "smart" && !c.cover && !!c.query;
  const first = useSearch({ query: smart ? (c.query ?? "") : "", mode: "fullImages", domain: null }, smart);
  const cards = useCards(first.data?.kinds.slice(0, 1) ?? "", smart ? (first.data?.ids.slice(0, 1) ?? []) : []);
  const url = coverUrl(c, padding) ?? (cards[0] ? cardImage(cards[0], padding) : null);
  return url ? <Thumb src={url} alt="" className="h-full w-full" /> : null;
}

export function CollectionsScreen() {
  const list = useCollections();
  const navigate = useNavigate();
  const padding = useUiStore((st) => st.cropPadding);
  const [creating, setCreating] = useState(false);
  const data = list.data ?? [];
  return (
    <div className="al-scroll h-full">
      <header className="flex items-end justify-between gap-6 px-6 pt-7 pb-6">
        <div className="flex items-baseline text-3xl">
          <h1 className="display font-bold">
            {s.title}
          </h1>
          {list.data && <Count value={data.length} />}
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
              <button type="button" className="group al-tile block w-full text-left" onClick={() => void navigate({ to: "/collection/$id", params: { id: c.id } })}>
                <div className="al-tile-frame aspect-[4/3] w-full overflow-hidden rounded-lg bg-skeleton">
                  <Cover c={c} padding={padding} />
                </div>
                <div className="mt-2 flex items-baseline text-md">
                  <span className="min-w-0 truncate font-display font-bold text-ink group-hover:text-brand" title={c.name}>
                    {c.name}
                  </span>
                  {c.kind === "manual" && <Count value={c.itemCount} />}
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
  const padding = useUiStore((st) => st.snipContext);
  const view = useCollection(id, padding);
  if (view.isError) return <EmptyState title={strings.errors.notFound("collection")} />;
  if (!view.data) return null;
  return view.data.info.kind === "smart" ? <SmartCollection view={view.data} /> : <ManualCollection view={view.data} />;
}

function useExport(id: string) {
  const locked = useLocked("present");
  const openPremium = useOpenPremium();
  return async () => {
    if (locked) return openPremium();
    try {
      const r = await api.exportCollection(id, useUiStore.getState().cropPadding);
      if (r) toast(s.exported(r.written, r.folder), { duration: 6000, description: r.failed ? s.exportFailed(r.failed) : undefined });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
}

/** `start`, or the way to premium when presenting is a part of it. */
function usePresent(start: () => void) {
  const locked = useLocked("present");
  const openPremium = useOpenPremium();
  return locked ? openPremium : start;
}

/** P presents the collection while this screen is visible. */
function usePresentKey(onPresent: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useUiStore.getState();
      const overlay = st.viewer || st.indexOpen || st.paletteOpen || st.shortcutsOpen || st.presenting;
      const inPopup = e.target instanceof Element && e.target.closest('[role="dialog"],[role="menu"]');
      if ((e.key === "p" || e.key === "P") && !modified(e) && !e.defaultPrevented && !typing(e) && !overlay && !inPopup) {
        e.preventDefault();
        onPresent();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onPresent]);
}

function CollectionActions({ info, onPresent, extra, empty }: { info: CollectionInfo; onPresent: () => void; extra?: React.ReactNode; empty?: boolean }) {
  const execute = useExecute();
  const navigate = useNavigate();
  const exportIt = useExport(info.id);
  const [renaming, setRenaming] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      <Button variant="primary" onClick={onPresent} disabled={empty} title={`${s.present} (P)`}>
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
        variant="dangerQuiet"
        onClick={() => execute.mutate({ type: "deleteCollection", collectionId: info.id }, { onSuccess: () => void navigate({ to: "/collections" }) })}
      >
        {s.delete}
      </Button>
      <TextDialog open={renaming} onOpenChange={setRenaming} title={s.rename} label={s.name} initial={info.name} onSave={(name) => execute.mutate({ type: "updateCollection", collectionId: info.id, name })} />
    </div>
  );
}

type TextDialogProps = { open: boolean; onOpenChange: (o: boolean) => void; title: string; label: string; initial: string; onSave: (v: string) => void; hint?: string; validate?: (v: string) => Promise<string | null> };

function TextDialog(p: TextDialogProps) {
  // The form is a child of the dialog, so it starts from `initial` every time it opens.
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange} title={p.title}>
      <TextForm {...p} />
    </Dialog>
  );
}

function TextForm({ onOpenChange, label, initial, onSave, hint, validate }: TextDialogProps) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const v = value.trim();
          if (!v || busy) return;
          setBusy(true);
          const problem = validate ? await validate(v).catch(() => null) : null;
          setBusy(false);
          if (problem) return setError(problem);
          onSave(v);
          onOpenChange(false);
        }}
      >
        <label className="block">
          <span className="text-2xs text-ink-3">{label}</span>
          <Input
            autoFocus
            value={value}
            aria-invalid={!!error}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            className="mt-1"
          />
          {error ? <span className="mt-1 block text-sm text-danger">{error}</span> : hint && <span className="mt-1 block text-sm text-ink-3">{hint}</span>}
        </label>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {s.cancel}
          </Button>
          <Button variant="primary" type="submit" disabled={!value.trim() || busy}>
            {s.save}
          </Button>
        </div>
      </form>
  );
}

/** The collection note: click to edit, saved on blur. */
function NoteEditor({ info }: { info: CollectionInfo }) {
  const execute = useExecute();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // The draft stays on screen until the saved note comes back (no flash of the old text).
  if (saving && draft !== null && (info.note ?? "") === draft.trim()) {
    setSaving(false);
    setDraft(null);
  }
  const value = draft ?? info.note ?? "";
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = field.current;
    // The WebKit of older macOS versions does not know `field-sizing`.
    if (!el || Reflect.has(el.style, "fieldSizing")) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={field}
      value={value}
      placeholder={s.notePlaceholder}
      aria-label={s.note}
      rows={1}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft === null) return;
        if (draft.trim() === (info.note ?? "")) return setDraft(null);
        setSaving(true);
        execute.mutateAsync({ type: "updateCollection", collectionId: info.id, note: draft.trim() || null }).catch(() => setSaving(false));
      }}
      className="mt-3 block max-h-[6lh] rounded-xs w-full max-w-2xl resize-none overflow-y-auto bg-transparent text-md text-ink-2 [field-sizing:content] placeholder:text-ink-4 focus:text-ink focus-visible:outline-(length:--al-accent-line) focus-visible:outline-offset-4 focus-visible:outline-[var(--al-focus)]"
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
  const result = useSearch({ query, mode: ui.mode, sort: ui.sort, reverse: ui.reverse, group: ui.group, seed: ui.randomSeed, padding: ui.snipContext, domain: null });
  const present = usePresent(() => setPresenting(true));
  usePresentKey(() => result.data?.ids.length && present());
  return (
    <>
      <BrowseScreen
        query={query}
        title={info.name}
        onQueryChange={() => setEditing(true)}
        facts={
          <span>
            <span className="text-brand">{s.smart}</span> <span className="normal-case">{query}</span>
          </span>
        }
        below={<NoteEditor info={info} />}
      >
        <CollectionActions
          info={info}
          empty={!result.data?.ids.length}
          onPresent={present}
          extra={
            <Button variant="ghost" onClick={() => setEditing(true)}>
              {s.editQuery}
            </Button>
          }
        />
      </BrowseScreen>
      <TextDialog open={editing} onOpenChange={setEditing} title={s.editQuery} label={s.query} initial={query} hint={s.smartHint} validate={async (q) => (await api.checkQuery(q))?.message ?? null} onSave={(q) => execute.mutate({ type: "updateCollection", collectionId: info.id, query: q })} />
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
  const present = usePresent(() => setPresenting(0));
  usePresentKey(() => r.ids.length && present());
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 px-6 pt-7 pb-4">
        <div className="flex items-end justify-between gap-6">
          <div className="flex min-w-0 items-baseline text-3xl">
            <h1 className="display line-clamp-2 min-w-0 pb-[0.12em] font-bold" title={info.name}>
              {info.name}
            </h1>
            <Count value={r.ids.length} />
          </div>
          <CollectionActions
            info={info}
            empty={r.ids.length === 0}
            onPresent={present}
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

/** Drag rows to reorder. One undoable command per move. */
function ArrangeList({ view }: { view: CollectionView }) {
  const execute = useExecute();
  const padding = useUiStore((st) => st.cropPadding);
  const r = view.result;
  const cards = useCards(r.kinds, r.ids);
  const byId = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const index = useMemo(() => new Map(view.itemIds.map((id, i) => [id, i])), [view.itemIds]);
  const reduce = useReduceMotion();
  // The local order shows while moves are being saved, until the stored order matches it.
  const [local, setLocal] = useState<{ base: string[]; order: string[]; waiting: boolean } | null>(null);
  if (local?.waiting && local.order.join() === view.itemIds.join()) setLocal(null);
  const order = local && (local.base === view.itemIds || local.waiting) ? local.order : view.itemIds;
  const orderRef = useRef(order);
  const dragging = useRef(false);
  useEffect(() => {
    orderRef.current = order;
  });
  const save = (itemId: string, now: string[]) => {
    setLocal({ base: view.itemIds, order: now, waiting: true });
    execute.mutateAsync({ type: "moveCollectionItem", itemId, beforeItemId: now[now.indexOf(itemId) + 1] ?? null }).catch(() => setLocal(null));
  };
  const commit = (itemId: string) => {
    const now = orderRef.current;
    if (now.indexOf(itemId) === view.itemIds.indexOf(itemId)) return;
    save(itemId, now);
  };
  const move = (itemId: string, d: number) => {
    const at = order.indexOf(itemId);
    const to = at + d;
    if (to < 0 || to >= order.length) return;
    const next = [...order];
    next.splice(at, 1);
    next.splice(to, 0, itemId);
    save(itemId, next);
  };
  const onReorder = (o: string[]) => {
    setLocal({ base: view.itemIds, order: o, waiting: local?.waiting ?? false });
    // Motion also reorders from the keyboard (Space, then arrows) without drag callbacks.
    if (!dragging.current) {
      const moved = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-item]")?.dataset.item;
      if (moved) save(moved, o);
    }
  };
  return (
    <div className="al-scroll h-full px-6 pb-12">
      <p className="py-3 text-2xs text-ink-3">{s.dragHint}</p>
      <MotionConfig reducedMotion={reduce ? "always" : "never"}>
      <Reorder.Group axis="y" values={order} onReorder={onReorder} className="max-w-4xl">
        {order.map((itemId, pos) => {
          const i = index.get(itemId) ?? 0;
          const card = byId.get(r.ids[i]!);
          const label = card ? cardName(card) : "";
          return (
            <Reorder.Item
              key={itemId}
              value={itemId}
              data-item={itemId}
              onDragStart={() => (dragging.current = true)}
              onDragEnd={() => {
                dragging.current = false;
                commit(itemId);
              }}
              className="flex cursor-grab items-center gap-4 rounded-md border-b border-line bg-canvas px-2 py-2.5 active:cursor-grabbing"
              whileDrag={{ scale: 1.01, boxShadow: "var(--al-shadow-drag)" }}
            >
              <span className="tabular w-8 shrink-0 text-right text-sm text-ink-3">{pos + 1}</span>
              <div className="h-12 w-16 shrink-0 overflow-hidden rounded-sm bg-skeleton">{card && card.width > 0 && <Thumb src={cardImage(card, padding)} alt="" className="h-12 w-16" />}</div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-base text-ink" title={label}>
                  {label}
                </div>
                <ItemNote itemId={itemId} note={view.notes[i] ?? null} />
              </div>
              <div className="flex shrink-0 items-center gap-1" onPointerDown={(e) => e.stopPropagation()}>
                <MoveButtons upLabel={s.moveUp} downLabel={s.moveDown} first={pos === 0} last={pos === order.length - 1} onMove={(by) => move(itemId, by)} />
                <Tooltip label={s.remove} hint={false}>
                  <Button variant="ghost" size="iconSm" aria-label={s.remove} onClick={() => execute.mutate({ type: "removeFromCollection", collectionId: view.info.id, itemIds: [itemId] })}>
                    <IconClose />
                  </Button>
                </Tooltip>
              </div>
            </Reorder.Item>
          );
        })}
      </Reorder.Group>
      </MotionConfig>
    </div>
  );
}

function ItemNote({ itemId, note }: { itemId: string; note: string | null }) {
  const execute = useExecute();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (saving && draft !== null && (note ?? "") === draft.trim()) {
    setSaving(false);
    setDraft(null);
  }
  return (
    <input
      value={draft ?? note ?? ""}
      placeholder={s.itemNote}
      aria-label={s.itemNote}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft === null) return;
        if (draft.trim() === (note ?? "")) return setDraft(null);
        setSaving(true);
        execute.mutateAsync({ type: "setCollectionItemNote", itemId, note: draft.trim() || null }).catch(() => setSaving(false));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      className="mt-0.5 block w-full bg-transparent text-sm text-ink-2 placeholder:text-ink-4 focus:text-ink focus-visible:outline-(length:--al-accent-line) focus-visible:outline-offset-2 focus-visible:outline-[var(--al-focus)]"
    />
  );
}
