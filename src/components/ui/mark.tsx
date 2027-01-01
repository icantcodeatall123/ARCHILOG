import { cn } from "@/lib/utils";

/**
 * The logo (D-180): an empty plinth seen from above, its top in the accent and its two sides in
 * the text color, so it turns over with the theme. `scripts/make-icon.mjs` draws the same
 * shape for the app icon; change both together.
 */
export function Mark({ className }: { className?: string }) {
  return (
    // Drawn at its real size in the top bar, 18 by 19 px, so the joints fall on whole pixels.
    <svg viewBox="0 0 18 19" aria-hidden focusable="false" className={cn("h-[19px] w-[18px] shrink-0", className)}>
      <path d="M9 0L18 4.5L9 9L0 4.5Z" fill="var(--al-accent)" />
      <path d="M0 6L8 10V19L0 15ZM18 6L10 10V19L18 15Z" fill="currentColor" />
    </svg>
  );
}
