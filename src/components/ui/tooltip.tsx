import { Tooltip as T } from "radix-ui";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { useUiStore } from "@/state/ui";
import { Kbd } from "./kbd";

export const TooltipProvider = ({ children }: { children: React.ReactNode }) => (
  <T.Provider delayDuration={500} skipDelayDuration={300}>
    {children}
  </T.Provider>
);

/** Tooltip with an optional shortcut hint. Scales from its trigger side. */
export function Tooltip({ label, shortcut, side = "bottom", hint = true, children }: { label: string; shortcut?: string; side?: "top" | "bottom" | "left" | "right"; hint?: boolean; children: React.ReactNode }) {
  const [hovered, setOpen] = useState(false);
  // Holding Ctrl shows every visible shortcut at once (hint mode).
  const hints = useUiStore((s) => s.hints);
  const open = hovered || (hint && hints && !!shortcut);
  const reduce = useReduceMotion();
  const m = motionTokens();
  return (
    <T.Root open={open} onOpenChange={setOpen}>
      <T.Trigger asChild>{children}</T.Trigger>
      <AnimatePresence>
        {open && (
          <T.Portal forceMount>
            <T.Content side={side} sideOffset={6} forceMount asChild collisionPadding={8}>
              <motion.div
                role="tooltip"
                className="z-50 flex items-center gap-2 rounded-md bg-ink px-2.5 py-1.5 text-sm text-ink-inverse shadow-popover"
                style={{ transformOrigin: "var(--radix-tooltip-content-transform-origin)" }}
                initial={reduce ? { opacity: 0 } : { opacity: 0, scale: m.popoverScaleFrom }}
                animate={{ opacity: 1, scale: 1, transition: { duration: m.durFast, ease: m.easeOut } }}
                exit={{ opacity: 0, scale: reduce ? 1 : m.popoverScaleFrom, transition: { duration: m.durExit, ease: m.easeExit } }}
              >
                <span>{label}</span>
                {shortcut && <Kbd keys={shortcut} tone="inverse" />}
              </motion.div>
            </T.Content>
          </T.Portal>
        )}
      </AnimatePresence>
    </T.Root>
  );
}
