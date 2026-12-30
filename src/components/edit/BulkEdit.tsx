import { AnimatePresence, motion } from "motion/react";
import { titleCase } from "@/lib/titleCase";
import { useEffect, useMemo, useRef, useState } from "react";
import { cardImage } from "@/components/grid/Card";
import { pieceRect } from "@/lib/snipFrame";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cardName } from "@/lib/names";
import { isTauri } from "@/lib/platform";
import { typing } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { Thumb } from "@/components/grid/Thumb";
import { useCards } from "@/components/grid/useCards";
import { WindowControls } from "@/components/shell/WindowControls";
import { EditPanel } from "./EditPanel";

const e = strings.edit;
/** Tiles drawn at once. A larger selection is still edited whole; the rest is counted. */
const SHOWN = 240;
const TILE_H = 148;

/**
 * Bulk edit: the selected images on a black wall, with the same panel an open image has. What
 * is changed in the panel goes to every image that is included; a click takes one out.
 */
export function BulkEdit() {
  const ids = useUiStore((s) => s.bulkEdit);
  return <AnimatePresence>{ids && <BulkOverlay key="bulk" ids={ids} />}</AnimatePresence>;
}

function BulkOverlay({ ids }: { ids: string[] }) {
  const set = useUiStore((s) => s.set);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const included = useMemo(() => ids.filter((id) => !excluded.has(id)), [ids, excluded]);
  const shown = useMemo(() => ids.slice(0, SHOWN), [ids]);
  const cards = useCards("a".repeat(shown.length), shown);
  const close = () => set({ bulkEdit: null });

  // Escape closes (a field in the panel uses it first to close its own picker).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape" || typing(ev)) return;
      ev.preventDefault();
      ev.stopPropagation();
      useUiStore.getState().set({ bulkEdit: null });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  // Take focus so keys don't reach the grid underneath; give it back on close.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    return () => prev?.focus?.({ preventScroll: true });
  }, []);

  const toggle = (id: string) =>
    setExcluded((x) => {
      const next = new Set(x);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <motion.div
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={e.bulkTitle(ids.length)}
      className="fixed inset-0 z-40 flex flex-col bg-viewer outline-none"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reduce ? 0 : m.durSlow, ease: m.easeOut } }}
      exit={{ opacity: 0, transition: { duration: reduce ? 0 : m.durExit, ease: m.easeExit } }}
    >
      {/* It covers the top bar, so it carries its own caption strip (native window only). */}
      {isTauri() && (
        <div className="drag-region flex shrink-0 justify-end bg-viewer-chrome" style={{ height: "var(--al-titlebar-h)" }} data-tauri-drag-region="deep">
          <WindowControls tone="viewer" />
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-4 border-b border-viewer-line px-6">
            <h1 className="display text-lg font-bold text-viewer-ink">{titleCase(e.bulkTitle(included.length))}</h1>
            {excluded.size > 0 && (
              <>
                <span className="tabular text-sm text-viewer-ink-2">{e.bulkCount(included.length, ids.length)}</span>
                <Button variant="viewer" size="sm" onClick={() => setExcluded(new Set())}>
                  {e.bulkAll}
                </Button>
              </>
            )}
            <Tooltip label={e.bulkDone} shortcut="Esc">
              <Button variant="viewer" className="ml-auto text-viewer-ink" aria-keyshortcuts="Escape" onClick={close}>
                {e.bulkDone}
              </Button>
            </Tooltip>
          </header>
          <div className="al-scroll min-h-0 flex-1 p-6">
            <ul className="flex flex-wrap gap-2">
              {cards.map((card) => {
                const on = !excluded.has(card.assetId);
                const shown = pieceRect(card.crop) ?? { w: 1, h: 1 };
                const aspect = Math.min(2.4, Math.max(0.5, (shown.w * card.width) / Math.max(1, shown.h * card.height)));
                return (
                  <li key={card.assetId}>
                    <button
                      type="button"
                      aria-pressed={on}
                      aria-label={e.bulkInclude(cardName(card))}
                      title={cardName(card)}
                      onClick={() => toggle(card.assetId)}
                      className="group relative block overflow-hidden rounded-sm focus-visible:outline-(length:--al-accent-line) focus-visible:outline-offset-2 focus-visible:outline-[var(--al-focus)]"
                      style={{ height: TILE_H, width: Math.round(TILE_H * aspect) }}
                    >
                      <Thumb src={cardImage(card, 0)} alt="" skeleton={false} className={cn("h-full w-full transition-opacity duration-[var(--al-dur-fast)]", !on && "opacity-30 group-hover:opacity-60")} />
                      <span
                        aria-hidden
                        className={cn(
                          "absolute top-1.5 left-1.5 flex size-5 items-center justify-center rounded-full border transition-colors duration-[var(--al-dur-fast)]",
                          on ? "border-transparent bg-brand text-on-brand" : "border-viewer-line bg-on-image text-transparent",
                        )}
                      >
                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <path d="M2 5.2l2 2 4-4.4" />
                        </svg>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {ids.length > shown.length && <p className="mt-4 text-sm text-viewer-ink-2">{e.bulkMore(ids.length - shown.length)}</p>}
          </div>
        </div>
        <aside className="w-[var(--al-panel-w)] shrink-0 border-l border-viewer-line bg-viewer" aria-label={e.panel}>
          <div data-theme="dark" className="h-full">
            {included.length > 0 ? <EditPanel assetIds={included} onRemoved={close} /> : <p className="p-5 text-sm text-ink-3">{e.bulkNone}</p>}
          </div>
        </aside>
      </div>
    </motion.div>
  );
}

/** Open the right editor for some images: the image itself for one, bulk edit for several. */
export function openEditor(assetIds: string[], section: "work" | "tags" | null = null) {
  const set = useUiStore.getState().set;
  if (assetIds.length === 0) return;
  if (assetIds.length === 1) set({ viewer: { assetId: assetIds[0]!, regionId: null, from: "grid" }, infoOpen: true, infoEditing: true, editSection: section });
  else set({ bulkEdit: assetIds, editSection: section });
}
