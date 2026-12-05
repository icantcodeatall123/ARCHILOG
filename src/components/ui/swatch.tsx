// A color or tone as a dot (D-141): a color word (`red`, `warm`) drawn from its token, or a
// color the image itself has (`#9c4a2f`).
import { cn } from "@/lib/utils";

export function Swatch({ word, hex, className }: { word?: string; hex?: string; className?: string }) {
  return <span aria-hidden className={cn("al-swatch inline-block size-2.5 shrink-0 rounded-full", className)} style={{ background: hex ?? `var(--al-swatch-${word})` }} />;
}

/** The color word a filter value stands for (`Grey` → `gray`), if it is one. */
export function swatchWord(value: string): string {
  const v = value.trim().toLowerCase();
  return v === "grey" ? "gray" : v === "violet" ? "purple" : v;
}
