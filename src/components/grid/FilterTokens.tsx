import { Fragment } from "react";
import { IconClose } from "@/components/icons";
import { partsOf, removeGroup, type Part } from "@/lib/queryText";
import { cn } from "@/lib/utils";
import { strings } from "@/strings";
import { Swatch, swatchWord } from "@/components/ui/swatch";
import { IconBuilding, IconClock, IconFlag, IconFolder, IconPerson, IconPin, IconSearch, IconStack, IconTag } from "@/components/icons";

/** What kind of thing a field filters on, for its icon. */
const KIND: Record<string, () => React.ReactNode> = {
  architect: IconPerson,
  photographer: IconPerson,
  building: IconBuilding,
  city: IconPin,
  state: IconPin,
  region: IconPin,
  country: IconPin,
  location: IconPin,
  area: IconPin,
  year: IconClock,
  decade: IconClock,
  collection: IconStack,
  folder: IconFolder,
  is: IconFlag,
  has: IconFlag,
  needs: IconFlag,
  status: IconFlag,
  orientation: IconFlag,
};
/** Fields whose value alone says too little: "is favorite", not "favorite". */
const SPOKEN = new Set(["is", "has", "needs"]);

const fieldName = (field: string) => field.charAt(0).toUpperCase() + field.slice(1);

/**
 * The filters of a query as removable tokens. Values that must all match are joined with a plus;
 * alternatives share a token. Large, the row is the page header of a search; small, it sits under
 * a named page's title.
 */
export function FilterTokens({ query, onQuery, size = "sm", className, children }: { query: string; onQuery: (q: string) => void; size?: "sm" | "lg"; className?: string; /** Shown after the last token, on its line (the result count). */ children?: React.ReactNode }) {
  const parts = partsOf(query);
  if (parts.length === 0) return null;
  const lg = size === "lg";
  return (
    <div className={cn("flex flex-wrap items-center", lg ? "gap-x-3 gap-y-2 text-md" : "gap-x-2.5 gap-y-1.5 text-sm", className)} aria-label={strings.grid.filters}>
      {parts.map((p, pi) => (
        <div key={`${p.field ?? p.raw}-${pi}`} className="flex flex-wrap items-center gap-1.5">
          {p.groups.map((g, gi) => (
            <Fragment key={`${g.join(",")}-${gi}`}>
              {gi > 0 && (
                <span aria-hidden className={cn("text-ink-4", lg ? "text-md" : "text-sm")}>
                  +
                </span>
              )}
              <Token part={p} values={g} lg={lg} onRemove={() => onQuery(removeGroup(query, pi, gi))} />
            </Fragment>
          ))}
        </div>
      ))}
      {children}
      {lg && parts.reduce((n, p) => n + p.groups.length, 0) > 1 && (
        <button type="button" className="ml-1 rounded-xs text-2xs text-ink-3 hover:text-ink" onClick={() => onQuery("")}>
          {strings.grid.clearAll}
        </button>
      )}
    </div>
  );
}

function Token({ part, values, lg, onRemove }: { part: Part; values: string[]; lg: boolean; onRemove: () => void }) {
  const Icon = part.field ? (KIND[part.field] ?? IconTag) : IconSearch;
  const said = values.join(` ${strings.grid.or} `);
  // A box from the map reads as what it is, not as four numbers.
  const label = part.field === "area" ? strings.map.areaToken : part.field && SPOKEN.has(part.field) ? `${part.field} ${said}` : part.field ? said : (part.raw ?? said);
  const name = part.field ? `${part.negated ? `${strings.grid.not} ` : ""}${fieldName(part.field)}` : strings.shell.search;
  // A color shows its own dot instead of an icon (D-141, D-146).
  const swatch = part.field && ["color", "colour", "colors", "colours"].includes(part.field) && values.length === 1 ? swatchWord(values[0]!) : null;
  return (
    <button
      type="button"
      onClick={onRemove}
      title={`${name}: ${said}`}
      aria-label={strings.grid.removeFilter(part.field ? `${part.negated ? "-" : ""}${part.field}:${values.join(",")}` : (part.raw ?? said))}
      className={cn(
        "group inline-flex items-center rounded-full border transition-colors duration-[var(--al-dur-fast)]",
        lg ? "h-9 gap-2 pr-3 pl-3 text-md" : "h-7 gap-1.5 pr-2.5 pl-2.5 text-sm",
        part.negated ? "border-danger/40 text-danger" : "border-line-strong text-ink hover:border-ink",
      )}
    >
      {swatch ? (
        <Swatch word={swatch} className={lg ? "size-3" : undefined} />
      ) : (
        <span aria-hidden className={cn("flex shrink-0", part.negated ? "text-danger" : "text-ink-3", lg ? "[&_svg]:size-4" : "[&_svg]:size-3.5")}>
          <Icon />
        </span>
      )}
      <span className="min-w-0">
        {part.negated && <span className="mr-1">{strings.grid.not}</span>}
        {label}
      </span>
      <span aria-hidden className={cn("flex shrink-0 text-ink-4 group-hover:text-ink [&_svg]:size-3", part.negated && "text-danger")}>
        <IconClose />
      </span>
    </button>
  );
}
