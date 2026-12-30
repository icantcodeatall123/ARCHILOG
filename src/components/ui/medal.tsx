import { cn } from "@/lib/utils";
import { strings } from "@/strings";

/** The seal's scalloped edge (the restaurant guide's City Pick mark, D-151). */
const EDGE =
  "M8 0.2L8.83 1.08Q9.14 1.53 9.59 1.21L10.67 0.67L11.14 1.78Q11.29 2.31 11.82 2.17L13.01 2.02L13.08 3.23Q13.03 3.78 13.58 3.82L14.75 4.1L14.41 5.25Q14.17 5.75 14.67 5.99L15.68 6.65L14.96 7.61Q14.57 8 14.96 8.39L15.68 9.35L14.67 10.01Q14.17 10.25 14.41 10.75L14.75 11.9L13.58 12.18Q13.03 12.22 13.08 12.77L13.01 13.98L11.82 13.83Q11.29 13.69 11.14 14.22L10.67 15.33L9.59 14.79Q9.14 14.47 8.83 14.92L8 15.8L7.17 14.92Q6.86 14.47 6.41 14.79L5.33 15.33L4.86 14.22Q4.72 13.69 4.18 13.83L2.99 13.98L2.92 12.77Q2.97 12.22 2.42 12.18L1.25 11.9L1.59 10.75Q1.83 10.25 1.33 10.01L0.32 9.35L1.04 8.39Q1.43 8 1.04 7.61L0.32 6.65L1.33 5.99Q1.83 5.75 1.59 5.25L1.25 4.1L2.42 3.82Q2.97 3.78 2.92 3.23L2.99 2.02L4.18 2.17Q4.71 2.31 4.86 1.78L5.33 0.67L6.41 1.21Q6.86 1.53 7.17 1.08L8 0.2Z";

/**
 * A prominent work (D-151): a gold seal with an engraved ring and a glint, the same mark as
 * the restaurant guide's City Pick. `muted`: the seal unset (Edit work's switch, off).
 */
export function GoldSeal({ className, muted = false }: { className?: string; muted?: boolean }) {
  const line = { fill: "none", stroke: "var(--al-medal-engraving)", strokeWidth: 1, vectorEffect: "non-scaling-stroke" as const };
  return (
    <svg viewBox="0 0 16 16" aria-hidden focusable="false" className={cn("shrink-0 overflow-visible", className)}>
      <path d={EDGE} fill={muted ? "var(--al-line-strong)" : "var(--al-medal-gold)"} />
      <circle cx="8" cy="8" r="4.6" {...line} strokeOpacity={0.6} />
      <path d="M5 6.9a3.3 3.3 0 0 1 1.9-1.9" {...line} strokeOpacity={0.75} strokeLinecap="round" />
    </svg>
  );
}

/**
 * The seal on a work's title image, in the image's top left corner: on its cover, on its card
 * (grouped by work) and on the timeline. The image must be positioned.
 */
export function Medal({ art = false, className }: { art?: boolean; className?: string }) {
  return (
    <span title={art ? strings.grid.prominentArt : strings.grid.prominent} aria-hidden className={cn("absolute top-2 left-2 block size-6 [filter:var(--al-medal-shadow)]", className)}>
      <GoldSeal className="size-6" />
    </span>
  );
}
