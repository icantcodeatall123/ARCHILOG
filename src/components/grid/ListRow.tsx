import { cardName } from "@/lib/names";
import { PersonLink, PlaceLink, WorkLink } from "@/components/Links";
import { usePlaceText } from "@/lib/useCityLabel";
import type { CardView } from "@/ipc/types";
import { shownPath } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { cardImage, ElementName } from "./Card";
import { Thumb } from "./Thumb";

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
      <span className="truncate text-sm text-ink-3" title={card ? shownPath(`${card.folder}\\${card.fileName}`) : undefined}>
        {card ? shownPath(`${card.folder}\\${card.fileName}`) : ""}
      </span>
      <span className="truncate">{card?.building ? <WorkLink name={card.building.name} /> : card?.anonymous ? <ElementName card={card} /> : <span className="text-ink-4">{strings.grid.noBuilding}</span>}</span>
      <span className="truncate text-ink-2">{card?.architect && <PersonLink name={card.architect.name} />}</span>
      <span className="truncate text-ink-3" title={card ? place(card.city, card.region, card.country) : undefined}>
        {card && <PlaceLink city={card.city} region={card.region} country={card.country} />}
      </span>
    </div>
  );
}
