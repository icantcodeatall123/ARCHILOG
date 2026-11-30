import { AnimatePresence, motion } from "motion/react";
import { useCards } from "./useCards";
import { cardImage } from "./Card";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { useUiStore } from "@/state/ui";
import { imageUrls } from "@/ipc/images";

/** Space: a large preview of the focused item over the grid. Space or Esc closes it. */
export function QuickLook() {
  const id = useUiStore((s) => s.quickLook);
  const result = useUiStore((s) => s.result);
  const set = useUiStore((s) => s.set);
  const i = id && result ? result.ids.indexOf(id) : -1;
  const cards = useCards(i >= 0 ? result!.kinds[i]! : "", i >= 0 ? [id!] : []);
  const card = cards[0];
  const reduce = useReduceMotion();
  const m = motionTokens();
  const src = card ? (card.kind === "r" ? cardImage(card, useUiStore.getState().cropPadding, 1600) : imageUrls.preview(card.assetId, card.contentHash)) : null;
  return (
    <AnimatePresence>
      {card && src && (
        <motion.div
          className="fixed inset-0 z-40 flex items-center justify-center bg-scrim p-16"
          onClick={() => set({ quickLook: null })}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: m.durFast } }}
          exit={{ opacity: 0, transition: { duration: m.durExit } }}
        >
          <motion.img
            src={src.split("#")[0]}
            alt={card.title ?? card.fileName}
            className="max-h-full max-w-full object-contain shadow-drag"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: m.popoverScaleFrom }}
            animate={{ opacity: 1, scale: 1, transition: { duration: m.durBase, ease: m.easeOut } }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
