import { cn } from "@/lib/utils";
import { IconChevron } from "@/components/icons";
import { Button } from "./button";
import { Tooltip } from "./tooltip";

/**
 * A line of a side rail: the column of categories on the left of the Index menu, the tag
 * manager and Settings (D-114). The current one is a raised white tab, as in the Index menu; the
 * others take the hover tint. Horizontal places (the top bar, tabs) mark the current one with the
 * red underline instead; a rail never does.
 */
export function railItem(current: boolean, className?: string): string {
  return cn(
    "flex w-full items-center rounded-md px-4 text-left text-sm transition-colors duration-[var(--al-dur-fast)]",
    current ? "bg-canvas text-ink shadow-raised" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
    className,
  );
}

/**
 * Move a thing up or down its list, the same everywhere a list is put in order (the team, a
 * collection, the facets): two small chevron buttons, each with its tooltip, disabled at the ends.
 */
export function MoveButtons({ upLabel, downLabel, first, last, onMove, className }: { upLabel: string; downLabel: string; first: boolean; last: boolean; onMove: (by: -1 | 1) => void; className?: string }) {
  return (
    <span className={cn("flex shrink-0 items-center", className)}>
      <Tooltip label={upLabel} hint={false}>
        <Button variant="ghost" size="iconSm" aria-label={upLabel} disabled={first} onClick={() => onMove(-1)}>
          <IconChevron dir="up" />
        </Button>
      </Tooltip>
      <Tooltip label={downLabel} hint={false}>
        <Button variant="ghost" size="iconSm" aria-label={downLabel} disabled={last} onClick={() => onMove(1)}>
          <IconChevron dir="down" />
        </Button>
      </Tooltip>
    </span>
  );
}
