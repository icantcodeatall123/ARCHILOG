// A name on screen is a way to everything under it: a work opens its page, a person theirs, a
// place the works that stand there. These are the plain inline links used wherever one is shown.
import { useNavigate } from "@tanstack/react-router";
import { cn } from "@/lib/utils";

const link = "rounded-xs text-left hover:text-brand focus-visible:outline-2 focus-visible:outline-[var(--al-focus)]";

export function WorkLink({ id, name, className }: { id: string; name: string; className?: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" className={cn(link, className)} onClick={() => void navigate({ to: "/building/$id", params: { id } })}>
      {name}
    </button>
  );
}

export function PersonLink({ id, name, className }: { id: string; name: string; className?: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" className={cn(link, className)} onClick={() => void navigate({ to: "/person/$id", params: { id } })}>
      {name}
    </button>
  );
}

/** A city with its state (or its country where there is no state); it opens the city. */
export function cityLine(city?: string | null, region?: string | null, country?: string | null): string {
  return [city, region || country].filter(Boolean).join(", ");
}

export function PlaceLink({ city, region, country, className }: { city?: string | null; region?: string | null; country?: string | null; className?: string }) {
  const navigate = useNavigate();
  const text = cityLine(city, region, country);
  if (!text) return null;
  const to = city ? { kind: "city" as const, name: city } : { kind: "country" as const, name: (region || country)! };
  return (
    <button type="button" className={cn(link, className)} onClick={() => void navigate({ to: "/place/$kind/$name", params: to })}>
      {text}
    </button>
  );
}

/** A search behind a word: a tag, a year, a kind. */
export function QueryLink({ query, title, children, className }: { query: string; title?: string; children: React.ReactNode; className?: string }) {
  const navigate = useNavigate();
  return (
    <button type="button" className={cn(link, className)} onClick={() => void navigate({ to: "/browse", search: { q: query, title } })}>
      {children}
    </button>
  );
}
