import { isMac } from "@/lib/platform";
import { cn } from "@/lib/utils";

const MAC_KEYS: Record<string, string> = { Alt: "⌥", Ctrl: "⌘" };
/** macOS writes ⌘ last, next to the key. */
const MAC_ORDER = ["Alt", "Shift", "Ctrl"];

function pressed(keys: string): string[] {
  const parts = keys.split("+").map((k) => k.trim());
  if (!isMac) return parts;
  return [...MAC_ORDER.filter((m) => parts.includes(m)), ...parts.filter((k) => !MAC_ORDER.includes(k))].map((k) => MAC_KEYS[k] ?? k);
}

/** A keyboard shortcut, e.g. "Ctrl+Shift+C" → Ctrl ⇧ C, and ⇧ ⌘ C on a Mac. */
export function Kbd({ keys, className, tone = "default" }: { keys: string; className?: string; tone?: "default" | "inverse" }) {
  const parts = pressed(keys);
  return (
    <span className={cn("inline-flex items-center gap-0.5", className)}>
      <span className="sr-only">{isMac ? parts.join("") : keys}</span>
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
