import { Dialog as D } from "radix-ui";
import { AnimatePresence, motion } from "motion/react";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";

/** Modal dialog: dims the page and scales in from the center. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  hideTitle,
  instant = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
  hideTitle?: boolean;
  /** Opened from the keyboard many times a day: no animation (palette, shortcut sheet). */
  instant?: boolean;
}) {
  const reduce = useReduceMotion();
  const m = motionTokens();
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <D.Portal forceMount>
            <D.Overlay forceMount asChild>
              <motion.div
                className="fixed inset-0 z-40 bg-scrim"
                initial={instant ? false : { opacity: 0 }}
                animate={{ opacity: 1, transition: { duration: m.durBase, ease: m.easeOut } }}
                exit={instant ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, transition: { duration: m.durExit } }}
              />
            </D.Overlay>
            <D.Content forceMount asChild aria-describedby={description ? undefined : undefined}>
              <motion.div
                className={cn(
                  "fixed top-1/2 left-1/2 z-50 w-[min(560px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 rounded-sm border border-line bg-raised p-6 text-ink shadow-popover outline-none",
                  className,
                )}
                initial={instant ? false : reduce ? { opacity: 0 } : { opacity: 0, scale: m.popoverScaleFrom }}
                animate={{ opacity: 1, scale: 1, transition: { duration: m.durBase, ease: m.easeOut } }}
                exit={instant ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: reduce ? 1 : m.popoverScaleFrom, transition: { duration: m.durExit, ease: m.easeExit } }}
              >
                <D.Title className={cn("display text-xl font-medium", hideTitle && "sr-only")}>{title}</D.Title>
                {description ? <D.Description className="mt-2 text-md text-ink-2 [overflow-wrap:anywhere]">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
                <div className={cn(!hideTitle && "mt-5")}>{children}</div>
              </motion.div>
            </D.Content>
          </D.Portal>
        )}
      </AnimatePresence>
    </D.Root>
  );
}

export const DialogClose = D.Close;
