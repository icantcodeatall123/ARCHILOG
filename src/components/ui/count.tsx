import { cn } from "@/lib/utils";

/**
 * How many there are of what a name stands for: a small red number raised just after the name,
 * the same everywhere (D-106, D-124). The size follows the name's: "lg" beside a page title, "md"
 * beside a heading or the name under an image, "sm" beside a line of a list. Put the name and the
 * count in a row aligned to its start. The name may truncate; the count does not.
 */
export function Count({ value, size = "md", label, className }: { value: number | string; size?: "lg" | "md" | "sm"; label?: string; className?: string }) {
  return (
    <span
      title={label}
      aria-label={label}
      className={cn("tabular ml-1 shrink-0 self-start align-super leading-none text-brand", size === "lg" ? "pt-1 text-md" : size === "md" ? "pt-0.5 text-xs" : "pt-px text-2xs", className)}
    >
      {typeof value === "number" ? value.toLocaleString() : value}
    </span>
  );
}
