import { SnipThumb } from "./SnipThumb";
import { PersonLink, PlaceLink, QueryLink, WorkLink, tagQuery } from "@/components/Links";
import { cardName } from "@/lib/names";
import { memo } from "react";
import { imageUrls } from "@/ipc/images";
import type { CardView } from "@/ipc/types";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { Tooltip } from "@/components/ui/tooltip";
import { Checkbox } from "@/components/ui/controls";
import { IconBox, IconCloud, IconFolder, IconStar, IconWarning } from "@/components/icons";
import { Thumb } from "./Thumb";
import { Medal } from "@/components/ui/medal";

export type CardProps = {
  card: CardView | undefined;
  width: number;
  height: number;
  selected: boolean;
  focused: boolean;
  captions: boolean;
  captionHeight: number;
  fit: "cover" | "contain";
  /** For a snip: how much of its photo shows around it (see SnipThumb). */
  padding: number;
  id: string;
  index: number;
  assetId: string;
  actions: CardActions;
  /** The title image of a prominent work (D-151): it wears the medal. */
  medal?: boolean;
};

/** What a card can do, given once for the whole grid: each takes the card it is for. */
export type CardActions = {
  pointerDown: (e: React.PointerEvent, id: string) => void;
  open: (index: number) => void;
  toggle: (id: string) => void;
  favorite: (card: CardView) => void;
  reveal: (assetId: string) => void;
};

/** What a card shows: the snip, the piece the photo is framed to, or the whole photo. */
export function cardImage(card: CardView, padding: number, size: 512 | 1600 = 512): string {
  if (card.kind === "r" && card.regionId) return imageUrls.crop(card.regionId, card.regionVersion ?? 1, size, padding);
  return imageUrls.piece(card.assetId, card.contentHash, card.cropVersion, size);
}

const isElement = (card: CardView) => card.anonymous && !card.building;

/** The element's name, leading to the library filtered by it; without one, just that it is one. */
export function ElementName({ card }: { card: CardView }) {
  if (!card.element) return <>{strings.grid.elementImage}</>;
  return (
    <QueryLink query={tagQuery(card.element)} title={card.element}>
      {card.element}
    </QueryLink>
  );
}

/**
 * The caption: the work, who it is by, then where it is (the city with its state, or with its
 * country where there is no state). A snip puts what it marks before the place. An image set as
 * an element, and a snip on one, has the element's name where a work's would be (D-163).
 */
export function captionLines(card: CardView): [title: string, by: string, place: string] {
  const place = [card.city, card.region || card.country].filter(Boolean).join(", ");
  const third = card.kind === "r" && !isElement(card) ? [card.element, place].filter(Boolean).join(" / ") : place;
  return [card.building?.name ?? (card.anonymous ? (card.element ?? strings.grid.elementImage) : ""), card.architect?.name ?? "", third];
}

export const Card = memo(function Card(p: CardProps) {
  const { card } = p;
  const status = card?.status ?? "ok";
  const problem = status === "missing" ? strings.grid.missing : status === "offline" ? strings.grid.offline : status === "cloud_only" ? strings.grid.cloud : status === "unsupported" ? strings.grid.codecMissing : status === "error" ? strings.grid.unreadable : null;
  const unreadable = card && card.width === 0;
  return (
    <div
      className="group/card absolute top-0 left-0"
      style={{ width: p.width, height: p.height + (p.captions ? p.captionHeight : 0) }}
      data-selected={p.selected || undefined}
    >
      <div
        role="gridcell"
        data-card={card?.id}
        aria-selected={p.selected}
        aria-label={card ? cardName(card) : undefined}
        className={cn(
          "al-tile al-tile-frame relative cursor-default overflow-hidden rounded-md bg-skeleton",
          p.selected ? "al-redring outline-offset-2" : "outline-none",
          p.focused && !p.selected && "ring-1 ring-ink ring-offset-1 ring-offset-[var(--al-canvas)]",
        )}
        style={{ width: p.width, height: p.height }}
        onPointerDown={(e) => p.actions.pointerDown(e, p.id)}
        onDoubleClick={() => p.actions.open(p.index)}
      >
        {card && !unreadable && card.kind === "r" && <SnipThumb card={card} context={p.padding} alt={cardName(card)} boxAspect={p.width / Math.max(1, p.height)} className="h-full w-full" />}
        {card && !unreadable && card.kind !== "r" && <Thumb src={cardImage(card, 0)} alt={cardName(card)} fit={p.fit} className="h-full w-full" />}
        {card && unreadable && (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-3 text-center">
            {status === "cloud_only" ? <IconCloud /> : <IconWarning />}
            <span className="text-2xs text-ink-2">{problem ?? strings.grid.unreadable}</span>
            <span className="max-w-full truncate text-xs text-ink-3">{card.fileName}</span>
          </div>
        )}
        {card && problem && !unreadable && (
          <span className="absolute bottom-2 left-2 rounded-xs bg-ink px-1.5 py-0.5 text-2xs text-ink-inverse">{problem}</span>
        )}
        {card && card.kind === "a" && card.boxCount > 0 && (
          <span className="tabular absolute right-2 bottom-2 flex items-center gap-1 rounded-sm bg-on-image-strong px-1.5 py-0.5 text-2xs text-viewer-ink opacity-0 transition-opacity duration-[var(--al-dur-fast)] group-hover/card:opacity-100">
            <IconBox />
            {card.boxCount}
          </span>
        )}
        {card && p.width >= 80 && (
          <>
            {/* The seal holds the top left corner; the checkbox stands beside it (D-151). */}
            {p.medal && <Medal art={card.domain === "art"} />}
            <div className={cn("absolute top-2 transition-opacity duration-[var(--al-dur-fast)]", p.medal ? "left-10" : "left-2", p.selected ? "opacity-100" : "opacity-0 group-hover/card:opacity-100")} onPointerDown={(e) => e.stopPropagation()}>
              <Checkbox checked={p.selected} onChange={() => p.actions.toggle(p.id)} label={strings.grid.select} />
            </div>
            <div className="absolute top-1.5 right-1.5 flex gap-1" onPointerDown={(e) => e.stopPropagation()}>
              <Tooltip label={card.favorite ? strings.grid.unfavorite : strings.grid.favorite} shortcut="F" hint={false}>
                <button
                  type="button"
                  aria-label={card.favorite ? strings.grid.unfavorite : strings.grid.favorite}
                  aria-pressed={card.favorite}
                  onClick={() => p.actions.favorite(card)}
                  className={cn(
                    "flex size-7 items-center justify-center rounded-sm bg-on-image text-viewer-ink transition-opacity duration-[var(--al-dur-fast)] hover:bg-on-image-strong",
                    card.favorite ? "text-[var(--al-accent)] opacity-100" : "opacity-0 group-hover/card:opacity-100",
                  )}
                >
                  <IconStar filled={card.favorite} />
                </button>
              </Tooltip>
              <Tooltip label={strings.grid.showInExplorer} shortcut="E" hint={false}>
                <button
                  type="button"
                  aria-label={strings.grid.showInExplorer}
                  onClick={() => p.actions.reveal(p.assetId)}
                  className="flex size-7 items-center justify-center rounded-sm bg-on-image text-viewer-ink opacity-0 transition-opacity duration-[var(--al-dur-fast)] group-hover/card:opacity-100 hover:bg-on-image-strong"
                >
                  <IconFolder />
                </button>
              </Tooltip>
            </div>
          </>
        )}
      </div>
      {p.captions && card && <Caption card={card} height={p.captionHeight} />}
    </div>
  );
});

function Caption({ card, height }: { card: CardView; height: number }) {
  const [title, by, place] = captionLines(card);
  const placed = !!(card.city || card.region || card.country);
  const marks = card.kind === "r" && !isElement(card) && card.element;
  return (
    <div className="pt-2" style={{ height }} title={[title, by, place].filter(Boolean).join("\n")}>
      <div className={cn("truncate font-display text-md leading-[var(--al-leading-snug)]", title ? "font-bold text-ink" : "text-ink-3")}>
        {card.building ? <WorkLink name={card.building.name} /> : card.anonymous ? <ElementName card={card} /> : card.kind === "a" ? strings.grid.noBuilding : ""}
      </div>
      {card.architect && (
        <div className="mt-0.5 truncate text-sm leading-[var(--al-leading-snug)] text-ink-3">
          <PersonLink name={card.architect.name} />
        </div>
      )}
      {(placed || marks) && (
        <div className={cn("truncate text-sm leading-[var(--al-leading-snug)] text-ink-3", !by && "mt-0.5")}>
          {marks}
          {marks && placed && " / "}
          <PlaceLink city={card.city} region={card.region} country={card.country} />
        </div>
      )}
    </div>
  );
}
