// Present mode: one item at a time on black, full screen. Arrows or Space step, Esc closes.
// Images crossfade (a short opacity change; none with reduced motion).
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useState } from "react";
import type { SearchResult } from "@/ipc/types";
import { useCards } from "@/components/grid/useCards";
import { cardImage } from "@/components/grid/Card";
import { Thumb } from "@/components/grid/Thumb";
import { imageUrls } from "@/ipc/images";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { useUiStore } from "@/state/ui";
import { strings } from "@/strings";
import { IconChevron, IconClose } from "@/components/icons";

export function PresentMode({ result, notes, start = 0, title, onClose }: { result: SearchResult; notes?: (string | null)[]; start?: number; title: string; onClose: () => void }) {
  const [i, setI] = useState(() => Math.min(Math.max(0, start), Math.max(0, result.ids.length - 1)));
  const total = result.ids.length;
  const padding = useUiStore((s) => s.cropPadding);
  const reduce = useReduceMotion();
  const m = motionTokens();
  const ids = result.ids.slice(i, i + 2);
  const cards = useCards(result.kinds.slice(i, i + 2), ids);
  const card = cards.find((c) => c.id === result.ids[i]);
  const next = cards.find((c) => c.id === result.ids[i + 1]);
  const step = useCallback((d: number) => setI((x) => Math.min(total - 1, Math.max(0, x + d))), [total]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") step(1);
      else if (e.key === "ArrowLeft" || e.key === "PageUp") step(-1);
      else if (e.key === "Home") setI(0);
      else if (e.key === "End") setI(total - 1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose, step, total]);

  // Decode the next item ahead of time.
  useEffect(() => {
    if (!next) return;
    const im = new Image();
    im.src = (next.kind === "r" ? cardImage(next, padding, 1600) : imageUrls.preview(next.assetId, next.contentHash)).split("#")[0]!;
    return () => {
      im.src = "";
    };
  }, [next, padding]);

  const src = card ? (card.kind === "r" ? cardImage(card, padding, 1600) : imageUrls.preview(card.assetId, card.contentHash)) : null;
  const caption = notes?.[i] ?? (card ? [card.kind === "r" ? card.element : null, card.building?.name, card.architect?.name].filter(Boolean).join(" / ") : "");
  const aspect = result.aspects[i] ?? 1.5;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-viewer text-viewer-ink" role="dialog" aria-modal="true" aria-label={strings.collections.present}>
      <div className="flex h-11 shrink-0 items-center gap-3 px-4">
        <button type="button" aria-label={strings.viewer.close} onClick={onClose} className="flex size-8 items-center justify-center text-viewer-ink-2 hover:text-viewer-ink">
          <IconClose />
        </button>
        <span className="caps min-w-0 truncate text-xs text-viewer-ink-2">{title}</span>
        <span className="tabular ml-auto text-xs text-viewer-ink-2">
          {total ? i + 1 : 0} / {total.toLocaleString()}
        </span>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center px-16 pb-4">
        <AnimatePresence initial={false} mode="popLayout">
          {src && (
            <motion.div
              key={result.ids[i]}
              className="flex h-full w-full items-center justify-center"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: reduce ? 0 : m.durBase, ease: m.easeOut } }}
              exit={{ opacity: 0, transition: { duration: reduce ? 0 : m.durExit, ease: m.easeExit } }}
            >
              <div className="max-h-full max-w-full" style={{ aspectRatio: String(aspect), height: aspect >= 1 ? undefined : "100%", width: aspect >= 1 ? "100%" : undefined }}>
                <Thumb src={src} alt={card?.title ?? card?.fileName ?? ""} fit="contain" className="h-full w-full bg-transparent" />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {i > 0 && (
          <button type="button" aria-label={strings.viewer.previous} onClick={() => step(-1)} className="absolute top-1/2 left-3 flex size-10 -translate-y-1/2 items-center justify-center text-viewer-ink-2 hover:text-viewer-ink">
            <IconChevron dir="left" />
          </button>
        )}
        {i < total - 1 && (
          <button type="button" aria-label={strings.viewer.next} onClick={() => step(1)} className="absolute top-1/2 right-3 flex size-10 -translate-y-1/2 items-center justify-center text-viewer-ink-2 hover:text-viewer-ink">
            <IconChevron dir="right" />
          </button>
        )}
      </div>
      <div className="min-h-12 shrink-0 px-16 pb-6 text-center text-md text-viewer-ink-2" aria-live="polite">
        {caption}
      </div>
    </div>
  );
}
