import { cn } from "@/lib/utils";

/**
 * How many there are of what a name stands for: a red number just after the name, on its
 * baseline and as tall as the name, the same everywhere (D-106, D-124, D-147). It takes the
 * name's size from the row: put the name and the count in a row aligned to the baseline
 * (`items-baseline`) that carries the name's text size. The name may truncate; the count does
 * not.
 */
export function Count({ value, label, className }: { value: number | string; label?: string; className?: string }) {
  return (
    <span title={label} aria-label={label} className={cn("tabular ml-[0.25em] shrink-0 leading-none text-brand", className)}>
      {typeof value === "number" ? value.toLocaleString() : value}
    </span>
  );
}
