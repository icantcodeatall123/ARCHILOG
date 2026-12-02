import { cn } from "@/lib/utils";

/**
 * How many there are of what a name stands for, always in red (D-106). Two placements:
 * - raised (the default): a small number just after the name. The size follows the name's: "lg"
 *   beside a page title, "md" beside a heading, "sm" beside a line of a list.
 * - level: under an image tile, at the far right of the name's line, on its baseline and at its
 *   size (D-111). Put the name and the count in a baseline-aligned row.
 * The name may truncate; the count does not.
 */
export function Count({ value, size = "md", level = false, label, className }: { value: number | string; size?: "lg" | "md" | "sm"; level?: boolean; label?: string; className?: string }) {
  return (
    <span
      title={label}
      aria-label={label}
      className={cn(
        "tabular shrink-0 text-brand",
        level ? "ml-auto pl-3 font-sans text-md leading-[var(--al-leading-snug)]" : cn("ml-1 self-start align-super leading-none", size === "lg" ? "pt-1 text-md" : size === "md" ? "pt-0.5 text-xs" : "pt-px text-2xs"),
        className,
      )}
    >
      {typeof value === "number" ? value.toLocaleString() : value}
    </span>
  );
}
