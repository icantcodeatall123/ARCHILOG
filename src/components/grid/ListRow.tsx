import { cardName } from "@/lib/names";
import { PersonLink, PlaceLink, WorkLink } from "@/components/Links";
import { usePlaceText } from "@/lib/useCityLabel";
import type { CardView } from "@/ipc/types";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { cardImage } from "./Card";
import { Thumb } from "./Thumb";

/** A row in the list view: name, file (small, for finding it on disk), building, architect, city. */
export function ListRow({ card, selected, focused, onPointerDown, onOpen, padding }: { card: CardView | undefined; selected: boolean; focused: boolean; onPointerDown: (e: React.PointerEvent) => void; onOpen: () => void; padding: number }) {
  const place = usePlaceText();
  return (
    <div
      role="gridcell"
      aria-selected={selected}
      onPointerDown={onPointerDown}
      onDoubleClick={onOpen}
      className={cn(
        "grid h-full cursor-default grid-cols-[56px_minmax(140px,2fr)_minmax(0,2fr)_minmax(100px,1.5fr)_minmax(0,1.5fr)_minmax(0,1fr)] items-center gap-4 border-b border-line pr-4 text-base",
        selected ? "bg-brand-tint" : "hover:bg-hover",
        focused && "outline-1 -outline-offset-1 outline-ink",
      )}
    >
      <div className="h-10 w-14">{card && card.width > 0 && <Thumb src={cardImage(card, padding)} alt="" className="h-10 w-14 rounded-sm" />}</div>
      <span className="truncate" title={card ? cardName(card) : undefined}>
        {card ? cardName(card) : ""}
      </span>
      <span className="truncate text-sm text-ink-3" title={card ? `${card.folder}\\${card.fileName}` : undefined}>
        {card ? `${card.folder}\\${card.fileName}` : ""}
      </span>
      {/* The work, who it is by and where are links, as in a card's caption. */}
      <span className="truncate">{card?.building ? <WorkLink id={card.building.id} name={card.building.name} /> : <span className="text-ink-4">{strings.grid.noBuilding}</span>}</span>
      <span className="truncate text-ink-2">{card?.architect && <PersonLink id={card.architect.id} name={card.architect.name} />}</span>
      <span className="truncate text-ink-3" title={card ? place(card.city, card.region, card.country) : undefined}>
        {card && <PlaceLink city={card.city} region={card.region} country={card.country} />}
      </span>
    </div>
  );
}
