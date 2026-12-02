// A name on screen is a way to everything under it: a work opens its page, a person theirs, a
// place the works that stand there. These are the plain inline links used wherever one is shown,
// in the library, on a page and in the viewer's panel alike, so the same name always looks and
// leads the same way (D-106). From the viewer they close it first.
import { useNavigate, type NavigateOptions } from "@tanstack/react-router";
import { usePlaceText } from "@/lib/useCityLabel";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";

const link = "rounded-xs text-left hover:text-brand focus-visible:outline-2 focus-visible:outline-[var(--al-focus)]";
// (Its colour eases through the shared hover rule in app.css, D-109.)

/** Go somewhere from wherever the link is: the viewer or bulk edit, if open, is closed first. */
function useGo() {
  const navigate = useNavigate();
  return (to: NavigateOptions) => {
    const st = useUiStore.getState();
    if (st.viewer || st.bulkEdit) st.set({ viewer: null, bulkEdit: null });
    void navigate(to);
  };
}

export function WorkLink({ id, name, className, title }: { id: string; name: string; className?: string; title?: string }) {
  const go = useGo();
  return (
    <button type="button" className={cn(link, className)} title={title} onClick={() => go({ to: "/building/$id", params: { id } })}>
      {name}
    </button>
  );
}

export function PersonLink({ id, name, className }: { id: string; name: string; className?: string }) {
  const go = useGo();
  return (
    <button type="button" className={cn(link, className)} onClick={() => go({ to: "/person/$id", params: { id } })}>
      {name}
    </button>
  );
}

/** A city with its state (or its country where there is no state). For text only; prefer PlaceLink. */
export function cityLine(city?: string | null, region?: string | null, country?: string | null): string {
  return [city, region || country].filter(Boolean).join(", ");
}

/** A place on one line, "City, State" (see usePlaceText); it opens the city, or the country. */
export function PlaceLink({ city, region, country, className }: { city?: string | null; region?: string | null; country?: string | null; className?: string }) {
  const go = useGo();
  const place = usePlaceText();
  const text = place(city, region, country);
  if (!text) return null;
  const to = city ? { kind: "city" as const, name: city } : { kind: "country" as const, name: (region || country)! };
  return (
    <button type="button" className={cn(link, className)} onClick={() => go({ to: "/place/$kind/$name", params: to })}>
      {text}
    </button>
  );
}

/**
 * A work's whole location, for its Location row (the work's page and the viewer's panel): the
 * city with its state, then the country, each a link.
 */
export function LocationLinks({ city, region, country }: { city?: string | null; region?: string | null; country?: string | null }) {
  const place = usePlaceText();
  const line = place(city, region, country);
  // The country follows unless the line already ends with it.
  const more = !!country && !!line && !line.endsWith(country);
  return (
    <>
      <PlaceLink city={city} region={region} country={country} />
      {more && (
        <>
          {", "}
          <PlaceLink country={country} />
        </>
      )}
    </>
  );
}

/** A search behind a word: a tag, a year, a kind. */
export function QueryLink({ query, title, children, className }: { query: string; title?: string; children: React.ReactNode; className?: string }) {
  const go = useGo();
  return (
    <button type="button" className={cn(link, className)} onClick={() => go({ to: "/browse", search: { q: query, title } })}>
      {children}
    </button>
  );
}
