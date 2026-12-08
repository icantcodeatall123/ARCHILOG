import { motion } from "motion/react";
import { IconCheck, IconEdit } from "@/components/icons";
import { motionTokens, useReduceMotion } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { Tooltip } from "./tooltip";

/**
 * The round red pencil in the bottom right corner of a panel that can be changed: the details
 * beside an open image, the library sidebar (D-145). Pressed, it turns into a check that ends
 * editing. The panel places it (`absolute right-4 bottom-4`) and leaves room under its last line.
 */
export function EditToggle({
  editing,
  onToggle,
  editLabel,
  doneLabel,
  shortcut,
  side = "left",
  className,
}: {
  editing: boolean;
  onToggle: () => void;
  editLabel: string;
  doneLabel: string;
  /** The key that starts editing, if there is one; Esc always ends it. */
  shortcut?: string;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
}) {
  const reduce = useReduceMotion();
  const m = motionTokens();
  const label = editing ? doneLabel : editLabel;
  return (
    <Tooltip label={label} shortcut={editing ? "Esc" : shortcut} side={side}>
      <motion.button
        key={editing ? "done" : "edit"}
        type="button"
        aria-label={label}
        aria-pressed={editing}
        aria-keyshortcuts={editing ? "Escape" : shortcut}
        onClick={onToggle}
        initial={reduce ? false : { scale: 0.85, opacity: 0 }}
        animate={{ scale: 1, opacity: 1, transition: { duration: m.durFast, ease: m.easeOut } }}
        className={cn(
          "flex size-10 items-center justify-center rounded-full bg-brand text-on-brand shadow-popover transition-colors duration-[var(--al-dur-fast)] hover:bg-brand-hover focus-visible:outline-(length:--al-accent-line) focus-visible:outline-offset-2 focus-visible:outline-[var(--al-focus)] [&_svg]:size-4",
          className,
        )}
      >
        {editing ? <IconCheck /> : <IconEdit />}
      </motion.button>
    </Tooltip>
  );
}
