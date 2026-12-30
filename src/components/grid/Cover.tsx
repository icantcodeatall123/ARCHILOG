import { memo } from "react";
import type { CardView } from "@/ipc/types";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { PersonLink, PlaceLink } from "@/components/Links";
import { IconClose, IconEdit, IconFilter } from "@/components/icons";
import { Medal } from "@/components/ui/medal";
import { Count } from "@/components/ui/count";
import { Tooltip } from "@/components/ui/tooltip";
import { cardImage } from "./Card";
import { Thumb } from "./Thumb";

const onImage = "flex size-7 items-center justify-center rounded-sm bg-on-image text-viewer-ink transition-opacity duration-[var(--al-dur-fast)] hover:bg-on-image-strong focus-visible:opacity-100";

/**
 * One work in the library: its first image, its name with its count, who it is by and where.
 * A click on the image or the name opens its images in a tray under the row and rings the cover.
 * Its buttons sit on the image, as a card's do: edit the work, show only this work (the library
 * filtered to it), and, while it is open, close (D-158). A prominent work's image wears a gold seal in its top left corner
 * (D-151).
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
  onShowOnly,
  onEdit,
}: {
  card: CardView | undefined;
  /** The group's name; empty for images with no work. */
  name: string;
  count: number;
  /** The count in words ("4 images"), for the cover's spoken name. */
  countLabel: string;
  width: number;
  imageHeight: number;
  captionHeight: number;
  open: boolean;
  /** For a snip as the first item: how much of its photo shows around it. */
  padding: number;
  onToggle: () => void;
  /** Filter the library to this work; absent for images with no work. */
  onShowOnly?: () => void;
  /** Open Edit work; absent for images with no work. */
  onEdit?: () => void;
}) {
  const title = name || strings.grid.noBuilding;
  const prominent = !!name && !!card?.prominent;
  const line = "truncate text-sm leading-[var(--al-leading-snug)] text-ink-3";
  return (
    <div className="group/cover" style={{ width, height: imageHeight + captionHeight }}>
      <div className="al-tile relative">
        <button type="button" aria-expanded={open} aria-label={strings.grid.coverLabel(title, prominent ? `${countLabel}, ${card.domain === "art" ? strings.grid.prominentArtSpoken : strings.grid.prominentSpoken}` : countLabel)} onClick={onToggle} className="group/toggle block w-full text-left outline-none">
          <div
            className={cn("al-tile-frame relative overflow-hidden rounded-md bg-skeleton", open ? "al-redring outline-offset-2" : "group-focus-visible/toggle:al-redring")}
            style={{ height: imageHeight }}
          >
            {card && card.width > 0 && <Thumb src={cardImage(card, padding)} alt="" fit="cover" className="h-full w-full" />}
            {prominent && <Medal art={card.domain === "art"} />}
          </div>
          {captionHeight > 0 && (
            <div className="flex items-baseline pt-2 text-md">
              <span className={cn("min-w-0 truncate font-display leading-[var(--al-leading-snug)] group-hover/cover:text-brand", name ? "font-bold text-ink" : "text-ink-3", open && "text-brand")} title={title}>
                {title}
              </span>
              <Count value={count} />
            </div>
          )}
        </button>
        <div className="absolute top-1.5 right-1.5 flex gap-1">
          {onEdit && (
            <Tooltip label={strings.grid.editWork(title)} hint={false}>
              <button type="button" aria-label={strings.grid.editWork(title)} onClick={onEdit} className={cn(onImage, "opacity-0 group-hover/cover:opacity-100")}>
                <IconEdit />
              </button>
            </Tooltip>
          )}
          {onShowOnly && (
            <Tooltip label={strings.grid.showOnly(title)} hint={false}>
              <button type="button" aria-label={strings.grid.showOnly(title)} onClick={onShowOnly} className={cn(onImage, "opacity-0 group-hover/cover:opacity-100")}>
                <IconFilter />
              </button>
            </Tooltip>
          )}
          {open && (
            <Tooltip label={strings.grid.closeTray} shortcut="Esc" hint={false}>
              <button type="button" aria-label={strings.grid.closeTray} onClick={onToggle} className={onImage}>
                <IconClose />
              </button>
            </Tooltip>
          )}
        </div>
      </div>
      {captionHeight > 0 && card && (
        <>
          {card.architect && (
            <div className={cn(line, "mt-0.5")}>
              <PersonLink name={card.architect.name} />
            </div>
          )}
          {(card.city || card.region || card.country) && (
            <div className={cn(line, !card.architect && "mt-0.5")}>
              <PlaceLink city={card.city} region={card.region} country={card.country} />
            </div>
          )}
        </>
      )}
    </div>
  );
});
