import { itemName } from "@/lib/names";
import { titleCase } from "@/lib/titleCase";
import { useCallback, useEffect, useMemo, useState } from "react";
import { imageUrls } from "@/ipc/images";
import { useAnswerSuggestion, useExecute, useSearch, useViewerItem } from "@/ipc/queries";
import { typing } from "@/lib/shortcuts";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { EditPanel } from "@/components/edit/EditPanel";
import { EmptyState } from "./BrowseScreen";

/**
 * Inbox triage: one image at a time, beside the same panel an open image has. The list is a
 * snapshot taken on entry, so tagging an image doesn't make the next one jump.
 */
export function TriageScreen() {
  const inbox = useSearch({ query: "is:untagged", mode: "fullImages", sort: "folder" });
  const [ids, setIds] = useState<string[] | null>(null);
  const [i, setI] = useState(0);
  if (!ids && inbox.data) setIds(inbox.data.ids);
  const id = ids?.[i] ?? null;
  const item = useViewerItem(id);
  const execute = useExecute();
  const answer = useAnswerSuggestion();
  const s = strings.triage;

  // Every action is a button and a key; both run the same function.
  const favorite = item.data?.favorite;
  const suggested = item.data?.identification?.status === "review";
  const next = useCallback(() => setI((x) => Math.min((ids?.length ?? 1) - 1, x + 1)), [ids]);
  const actions = useMemo(() => {
    if (!ids || !id) return null;
    const set = useUiStore.getState().set;
    return {
      work: () => set({ editSection: "work" }),
      tag: () => set({ editSection: "tags" }),
      annotate: () => set({ viewer: { assetId: id, regionId: null, from: "grid" }, annotate: true }),
      favorite: () => execute.mutate({ type: "setFavorite", assetIds: [id], favorite: !favorite }),
      previous: () => setI((x) => Math.max(0, x - 1)),
      next,
      use: () => suggested && answer.mutate({ assetId: id, use: true }, { onSuccess: next }),
      remove: () => {
        execute.mutate({ type: "removeFromLibrary", assetIds: [id] });
        setIds((list) => list?.filter((x) => x !== id) ?? null);
      },
    };
  }, [ids, id, execute, favorite, next, suggested, answer]);
  useEffect(() => {
    if (!actions) return;
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || useUiStore.getState().viewer) return;
      const k = e.key.toLowerCase();
      if (k === "enter" || k === "arrowright") actions.next();
      else if (k === "backspace" || k === "arrowleft") actions.previous();
      else if (k === "b") actions.work();
      else if (k === "t") actions.tag();
      else if (k === "a") actions.annotate();
      else if (k === "f") actions.favorite();
      else if (k === "u") actions.use();
      else if (k === "x") actions.remove();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [actions]);

  const panelIds = useMemo(() => (id ? [id] : []), [id]);
  if (inbox.isPending) return null;
  if (!ids || ids.length === 0) return <EmptyState title={s.empty} hint={s.emptyHint} />;
  const it = item.data;
  return (
    <div className="flex h-full">
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-baseline gap-4 px-6 pt-5 pb-3">
        <h1 className="display text-3xl font-bold">{titleCase(s.title)}</h1>
        <span className="tabular text-sm text-ink-3">{s.position(i + 1, ids.length)}</span>
        {/* In triage the folder is often the only clue to what an image shows. */}
        <span className="min-w-0 flex-1 truncate text-xs text-ink-3" title={it?.locations[0]?.path}>
          {it?.locations[0]?.path}
        </span>
      </div>
      <div className="relative min-h-0 flex-1 bg-viewer">
        {it && <img key={it.id} src={imageUrls.piece(it.id, it.contentHash, it.cropVersion, 1600).split("#")[0]} alt={itemName(it)} className="absolute inset-0 h-full w-full object-contain p-4" />}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-2 border-t border-line px-4 py-2.5">
        {actions &&
          (
            [
              ["B", s.building, actions.work],
              ["T", s.tag, actions.tag],
              ["A", s.annotate, actions.annotate],
              ["F", it?.favorite ? s.unfavorite : s.favorite, actions.favorite],
            ] as const
          ).map(([k, l, run]) => (
            <Tooltip key={k} label={l} shortcut={k} side="top">
              <Button variant="ghost" size="sm" aria-keyshortcuts={k} onClick={run}>
                {l}
              </Button>
            </Tooltip>
          ))}
        <div className="flex-1" />
        {actions && (
          <>
            <Tooltip label={s.remove} shortcut="X" side="top">
              <Button variant="dangerQuiet" size="sm" aria-keyshortcuts="X" onClick={actions.remove}>
                {s.remove}
              </Button>
            </Tooltip>
            <Tooltip label={s.previous} shortcut="Backspace" side="top">
              <Button variant="ghost" size="sm" aria-keyshortcuts="Backspace" disabled={i === 0} onClick={actions.previous}>
                {s.previous}
              </Button>
            </Tooltip>
            <Tooltip label={s.next} shortcut="Enter" side="top">
              <Button variant="secondary" size="sm" aria-keyshortcuts="Enter" disabled={!ids || i >= ids.length - 1} onClick={actions.next}>
                {s.next}
              </Button>
            </Tooltip>
          </>
        )}
      </div>
    </div>
      <aside className="w-[var(--al-panel-w)] shrink-0 border-l border-line bg-canvas" aria-label={strings.edit.panel}>
        {it && (
          <EditPanel
            assetIds={panelIds}
            item={it}
            suggestionKey="U"
            onSuggestionUsed={next}
            onRemoved={() => setIds((list) => list?.filter((x) => x !== it.id) ?? null)}
          />
        )}
      </aside>
    </div>
  );
}
