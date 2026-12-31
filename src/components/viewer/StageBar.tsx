import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/ui/tooltip";

const item = "inline-flex h-8 items-center gap-1.5 rounded-md px-2";

/** The bar of a mode (drawing snips, cropping), under the image and over the viewer's own bar. */
export function StageBar({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="toolbar" aria-label={label} className="@container relative z-10 shrink-0 border-t border-viewer-line bg-viewer-chrome">
      <div className="flex h-12 flex-nowrap items-center justify-center gap-x-1.5 overflow-hidden px-4 text-sm whitespace-nowrap text-viewer-ink-2">
        <span aria-hidden className="mr-2 text-sm font-medium text-viewer-ink">{label}</span>
        {children}
      </div>
    </div>
  );
}

/** Steps aside first: the buttons, and the way out among them, must stay in reach. */
export const StageBarHint = ({ children }: { children: ReactNode }) => <span className={cn(item, "hidden @[760px]:inline-flex")}>{children}</span>;

export const StageBarLine = () => <span aria-hidden className="mx-2 h-4 w-px bg-viewer-line" />;

/**
 * A command of the bar. `waits` says why it can't run yet; `secondary` ones step aside when the
 * bar is narrow (they keep their keys, and the shortcut sheet lists everything).
 */
export function StageBarButton({ label, keys, onClick, waits, secondary, pressed }: { label: string; keys?: string; onClick: () => void; waits?: string | false; secondary?: boolean; pressed?: boolean }) {
  return (
    <Tooltip label={waits || label} shortcut={keys} side="top">
      <button
        type="button"
        // Disabled by aria, not the attribute, so hovering it can still show its key and why it waits.
        aria-disabled={!!waits || undefined}
        aria-pressed={pressed}
        aria-keyshortcuts={keys?.replace("Ctrl+", "Control+").replace("Del", "Delete").replace("Esc", "Escape")}
        // Focus stays on the image, so the keys keep working after a click on the bar.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => !waits && onClick()}
        className={cn(
          item,
          // The same shape as the buttons of the bar under it.
          "border border-viewer-line bg-viewer-hover px-3 text-viewer-ink transition-colors duration-[var(--al-dur-fast)] hover:bg-viewer-press aria-disabled:opacity-40 aria-disabled:hover:bg-viewer-hover",
          secondary && "hidden @[920px]:inline-flex",
          pressed && "border-viewer-ink bg-viewer-ink text-viewer hover:bg-viewer-ink",
        )}
      >
        {label}
      </button>
    </Tooltip>
  );
}
