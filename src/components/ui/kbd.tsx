import { cn } from "@/lib/utils";

/** A keyboard shortcut, e.g. "Ctrl+Shift+C" → Ctrl ⇧ C. */
export function Kbd({ keys, className, tone = "default" }: { keys: string; className?: string; tone?: "default" | "inverse" }) {
  const parts = keys.split("+").map((k) => k.trim());
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      <span className="sr-only">{keys}</span>
      {parts.map((k) => (
        <kbd
          key={k}
          aria-hidden
          className={cn(
            "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-xs px-1.5 font-sans text-2xs font-medium tabular",
            tone === "inverse" ? "bg-viewer-press text-viewer-ink" : "border border-line bg-surface text-ink-2",
          )}
        >
          {k === "Shift" ? "⇧" : k}
        </kbd>
      ))}
    </span>
  );
}
