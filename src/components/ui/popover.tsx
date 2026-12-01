import { Popover as P } from "radix-ui";
import { AnimatePresence, motion } from "motion/react";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";

export const PopoverRoot = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverAnchor = P.Anchor;

/**
 * Origin-aware popover content: scales and fades from the trigger side (Radix sets the
 * transform-origin variable). Controlled by `open` so the exit can animate.
 */
export function PopoverContent({
  open,
  children,
  className,
  side = "bottom",
  align = "start",
  sideOffset = 6,
  onOpenAutoFocus,
  ...rest
}: {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  onOpenAutoFocus?: (e: Event) => void;
} & Omit<React.ComponentProps<typeof P.Content>, "asChild" | "forceMount" | "side" | "align">) {
  const reduce = useReduceMotion();
  const m = motionTokens();
  return (
    <AnimatePresence>
      {open && (
        <P.Portal forceMount>
          <P.Content forceMount asChild side={side} align={align} sideOffset={sideOffset} collisionPadding={12} onOpenAutoFocus={onOpenAutoFocus} {...rest}>
            <motion.div
              className={cn("z-50 overflow-hidden rounded-lg border border-line bg-raised text-ink shadow-popover outline-none", className)}
              style={{ transformOrigin: "var(--radix-popover-content-transform-origin)" }}
              initial={reduce ? { opacity: 0 } : { opacity: 0, scale: m.popoverScaleFrom }}
              animate={{ opacity: 1, scale: 1, transition: { duration: m.durBase, ease: m.easeOut } }}
              exit={{ opacity: 0, scale: reduce ? 1 : m.popoverScaleFrom, transition: { duration: m.durExit, ease: m.easeExit } }}
            >
              {children}
            </motion.div>
          </P.Content>
        </P.Portal>
      )}
    </AnimatePresence>
  );
}
