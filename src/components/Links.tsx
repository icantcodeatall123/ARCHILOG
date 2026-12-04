// A name on screen leads to the library filtered by it: a work, a person, a place, a tag (D-119).
import { useNavigate, type NavigateOptions } from "@tanstack/react-router";
import { useCallback } from "react";
import { quoteValue } from "@/lib/queryText";
import { usePlaceText } from "@/lib/useCityLabel";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/state/ui";

const link = "rounded-xs text-left hover:text-brand focus-visible:outline-(length:--al-accent-line) focus-visible:outline-[var(--al-focus)]";

export const workQuery = (name: string) => `building:${quoteValue(name)}`;
export const personQuery = (name: string, field: "architect" | "photographer" = "architect") => `${field}:${quoteValue(name)}`;

export const tagQuery = (name: string) => `tag:${quoteValue(name)}`;

/** Go somewhere from wherever the link is: the viewer or bulk edit, if open, closes first. */
function useLeave() {
  const navigate = useNavigate();
  return useCallback(
    (to: NavigateOptions) => {
      const st = useUiStore.getState();
      if (st.viewer || st.bulkEdit) st.set({ viewer: null, bulkEdit: null });
      void navigate(to);
    },
    [navigate],
  );
}

/** Open the library filtered by a query. */
export function useBrowse() {
  const leave = useLeave();
  return useCallback((query: string, title?: string) => leave({ to: "/browse", search: { q: query, title } }), [leave]);
}

export function useOpenCollection() {
  const leave = useLeave();
  return useCallback((id: string) => leave({ to: "/collection/$id", params: { id } }), [leave]);
}

export function QueryLink({ query, title, children, className, hint }: { query: string; title?: string; children: React.ReactNode; className?: string; hint?: string }) {
  const browse = useBrowse();
  return (
    <button type="button" className={cn(link, className)} title={hint} onClick={() => browse(query, title)}>
      {children}
    </button>
  );
}

export function WorkLink({ name, className, title }: { name: string; className?: string; title?: string }) {
  return (
    <QueryLink query={workQuery(name)} title={name} className={className} hint={title}>
      {name}
    </QueryLink>
  );
}

export function PersonLink({ name, field, className }: { name: string; field?: "architect" | "photographer"; className?: string }) {
  return (
    <QueryLink query={personQuery(name, field)} title={name} className={className}>
      {name}
    </QueryLink>
  );
}

/** A place on one line, "City, State" (see usePlaceText): the library filtered to the city, or the country. */
export function PlaceLink({ city, region, country, className }: { city?: string | null; region?: string | null; country?: string | null; className?: string }) {
  const text = usePlaceText()(city, region, country);
  const name = city || country || region;
  if (!text || !name) return null;
  return (
    <QueryLink query={`${city ? "city" : country ? "country" : "location"}:${quoteValue(name)}`} title={name} className={className}>
      {text}
    </QueryLink>
  );
}

/** A work's whole location: the city with its state, then the country, each a link. */
export function LocationLinks({ city, region, country }: { city?: string | null; region?: string | null; country?: string | null }) {
  const line = usePlaceText()(city, region, country);
  return (
    <>
      <PlaceLink city={city} region={region} country={country} />
      {!!country && !!line && !line.endsWith(country) && (
        <>
          {", "}
          <PlaceLink country={country} />
        </>
      )}
    </>
  );
}

/** A city with its state, or its country where there is no state, as plain text. */
export function cityLine(city?: string | null, region?: string | null, country?: string | null): string {
  return [city, region || country].filter(Boolean).join(", ");
}
