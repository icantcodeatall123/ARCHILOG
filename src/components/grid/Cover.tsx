import { memo } from "react";
import type { CardView } from "@/ipc/types";
import { COVER_STACK } from "@/lib/layout";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { captionLines, cardImage } from "./Card";
import { Thumb } from "./Thumb";

/**
 * One work in the library: its first image, with the edges of the ones behind it showing over
 * the top, then its name, who it is by and where. A click opens its images in a tray under the
 * row; the cover of the open work is ringed. It answers the press at once (a slight scale down)
 * and the ring arrives with the tray, so the two read as one move.
 */
export const Cover = memo(function Cover({
  card,
  name,
  count,
  countLabel,
  width,
  imageHeight,
  captionHeight,
  open,
  padding,
  onToggle,
}: {
  card: CardView | undefined;
  /** The group's name; empty for images with no work. */
  name: string;
  count: number;
  /** The count in words ("4 images"), for the cover’s spoken name. */
  countLabel: string;
  width: number;
  imageHeight: number;
  captionHeight: number;
  open: boolean;
  /** For a snip as the first item: how much of its photo shows around it. */
  padding: number;
  onToggle: () => void;
}) {
  const title = name || strings.grid.noBuilding;
  const lines = card ? captionLines({ ...card, kind: "a" }) : ["", "", ""];
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={strings.grid.coverLabel(title, countLabel)}
      onClick={onToggle}
      className="group/cover block text-left outline-none transition-transform duration-[var(--al-dur-press)] ease-out active:scale-[var(--al-press-scale)]"
      style={{ width }}
    >
      <div className="relative" style={{ paddingTop: COVER_STACK }}>
        {/* The edges of the images behind the first: one for a few, two for more. */}
        {count > 3 && <span aria-hidden className="absolute inset-x-4 top-0 h-2 rounded-t-sm bg-line-strong" />}
        {count > 1 && <span aria-hidden className="absolute inset-x-2 top-1 h-2 rounded-t-sm bg-press" />}
        <div
          className={cn(
            "relative overflow-hidden rounded-md bg-skeleton transition-shadow duration-[var(--al-dur-fast)]",
            open ? "ring-2 ring-brand ring-offset-2 ring-offset-[var(--al-canvas)]" : "group-hover/cover:ring-1 group-hover/cover:ring-line-strong group-focus-visible/cover:ring-2 group-focus-visible/cover:ring-[var(--al-focus)]",
          )}
          style={{ height: imageHeight }}
        >
          {card && card.width > 0 && <Thumb src={cardImage(card, padding)} alt="" fit="cover" className="h-full w-full" />}
        </div>
      </div>
      {captionHeight > 0 && (
        <div className="pt-2" style={{ height: captionHeight }}>
          <div className="flex items-baseline justify-between gap-3">
            <span className={cn("min-w-0 truncate font-display text-md leading-[var(--al-leading-snug)] transition-colors duration-[var(--al-dur-fast)] group-hover/cover:text-brand", name ? "font-bold text-ink" : "text-ink-3", open && "text-brand")} title={title}>
              {title}
            </span>
            <span className="tabular shrink-0 text-sm text-ink-3">{count.toLocaleString()}</span>
          </div>
          {lines[1] && <div className="mt-0.5 truncate text-sm leading-[var(--al-leading-snug)] text-ink-3">{lines[1]}</div>}
          {lines[2] && <div className={cn("truncate text-sm leading-[var(--al-leading-snug)] text-ink-3", !lines[1] && "mt-0.5")}>{lines[2]}</div>}
        </div>
      )}
    </button>
  );
});
