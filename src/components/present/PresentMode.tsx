// Present mode: one item at a time on black, full window. Arrows or Space step, Esc closes.
// A modal: focus stays inside, the screen behind is hidden from keys and screen readers.
// Images crossfade (a short opacity change; none with reduced motion).
import { cardName } from "@/lib/names";
import { Tooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { Dialog as D } from "radix-ui";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import type { SearchResult } from "@/ipc/types";
import { useCards } from "@/components/grid/useCards";
import { cardImage } from "@/components/grid/Card";
import { Thumb } from "@/components/grid/Thumb";
import { imageUrls } from "@/ipc/images";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { typing } from "@/lib/shortcuts";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { IconChevron, IconClose } from "@/components/icons";

/** Cards are fetched in fixed windows so stepping doesn't wait for (or flash on) a new request. */
const WINDOW = 32;

export function PresentMode({ result, notes, start = 0, title, onClose }: { result: SearchResult; notes?: (string | null)[]; start?: number; title: string; onClose: () => void }) {
  const total = result.ids.length;
  const [i, setI] = useState(() => Math.min(Math.max(0, start), Math.max(0, total - 1)));
  const [failed, setFailed] = useState<string | null>(null);
  const padding = useUiStore((s) => s.cropPadding);
  const set = useUiStore((s) => s.set);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const base = i - (i % WINDOW);
  const cards = useCards(result.kinds.slice(base, base + WINDOW + 1), result.ids.slice(base, base + WINDOW + 1));
  const card = cards.find((c) => c.id === result.ids[i]);
  const next = cards.find((c) => c.id === result.ids[i + 1]);
  const step = useCallback((d: number) => setI((x) => Math.min(total - 1, Math.max(0, x + d))), [total]);

  useEffect(() => {
    set({ presenting: true });
    return () => set({ presenting: false });
  }, [set]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e)) return;
      if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") step(1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") step(-1);
      else if (e.key === "Home") setI(0);
      else if (e.key === "End") setI(total - 1);
      else if (e.key === "Tab") return; // focus moves between the close and arrow buttons
      else if (e.key !== "Escape") {
        // Nothing else reaches the screen behind.
        e.stopPropagation();
        return;
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [step, total]);

  // Decode the next item ahead of time (left to finish even after stepping on).
  useEffect(() => {
    if (!next) return;
    const im = new Image();
    im.src = (next.kind === "r" ? cardImage(next, padding, 1600) : imageUrls.preview(next.assetId, next.contentHash)).split("#")[0]!;
  }, [next, padding]);

  const src = card ? (card.kind === "r" ? cardImage(card, padding, 1600) : imageUrls.preview(card.assetId, card.contentHash)) : null;
  const caption = notes?.[i] ?? (card ? [card.kind === "r" ? card.element : null, card.building?.name, card.architect?.name].filter(Boolean).join(" / ") : "");
  const aspect = result.aspects[i] ?? 1.5;
  const unreadable = card && (card.width === 0 || failed === card.id);

  return (
    <D.Root open onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        {/* Focus goes to the screen itself, not its first button: on the close button its tooltip would
            open, and the first Esc would only close the tooltip. */}
        <D.Content
          className="fixed inset-0 z-50 flex flex-col bg-viewer text-viewer-ink outline-none"
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.target as HTMLElement | null)?.focus();
          }}
        >
          <D.Title className="sr-only">{`${strings.collections.present}: ${title}`}</D.Title>
          <div className="flex h-11 shrink-0 items-center gap-3 px-4">
            <Tooltip label={strings.viewer.close} shortcut="Esc">
              <D.Close asChild>
                <Button variant="viewer" size="icon" aria-label={strings.viewer.close}>
                  <IconClose />
                </Button>
              </D.Close>
            </Tooltip>
            <span className="min-w-0 truncate text-xs text-viewer-ink-2">{title}</span>
            <span className="tabular ml-auto text-xs text-viewer-ink-2" aria-live="polite">
              {total ? i + 1 : 0} / {total.toLocaleString()}
            </span>
          </div>
          <div className="relative flex min-h-0 flex-1 items-center justify-center px-16 pb-4">
            {/* The previous slide stays until the next card is known: no dip to black. */}
            <AnimatePresence initial={false} mode="popLayout">
              {src && card && (
                <motion.div
                  key={card.id}
                  className="flex h-full w-full items-center justify-center"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { duration: reduce ? 0 : m.durBase, ease: m.easeOut } }}
                  exit={{ opacity: 0, transition: { duration: reduce ? 0 : m.durExit, ease: m.easeExit } }}
                >
                  {unreadable ? (
                    <span className="text-sm text-viewer-ink-2">{strings.grid.unreadable}</span>
                  ) : (
                    <div className="max-h-full max-w-full" style={{ aspectRatio: String(aspect), height: aspect >= 1 ? undefined : "100%", width: aspect >= 1 ? "100%" : undefined }}>
                      <Thumb src={src} alt={cardName(card)} fit="contain" skeleton={false} fade={false} className="h-full w-full" onError={() => setFailed(card.id)} />
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
            {i > 0 && (
              <button type="button" aria-label={strings.viewer.previous} onClick={() => step(-1)} className="absolute top-1/2 left-4 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-viewer-ink-2 hover:bg-viewer-hover hover:text-viewer-ink">
                <IconChevron dir="left" />
              </button>
            )}
            {i < total - 1 && (
              <button type="button" aria-label={strings.viewer.next} onClick={() => step(1)} className="absolute top-1/2 right-4 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-viewer-ink-2 hover:bg-viewer-hover hover:text-viewer-ink">
                <IconChevron dir="right" />
              </button>
            )}
          </div>
          <div className="min-h-12 shrink-0 px-16 pb-6 text-center text-md text-viewer-ink-2">{caption}</div>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
