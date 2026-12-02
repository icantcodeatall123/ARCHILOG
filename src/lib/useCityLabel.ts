import { useCallback, useMemo } from "react";
import { useProjects } from "@/ipc/queries";

/** The state (or, where none is known, the country) of each city, from the works that stand there. */
function useCityRest(): Map<string, string> {
  const projects = useProjects();
  return useMemo(() => {
    const m = new Map<string, string>();
    // A state wins over a country: works with a state are read first.
    const all = [...(projects.data ?? [])].sort((a, b) => Number(!!b.region) - Number(!!a.region));
    for (const p of all) {
      const rest = p.region || p.country;
      if (p.city && rest && !m.has(p.city.toLowerCase())) m.set(p.city.toLowerCase(), rest);
    }
    return m;
  }, [projects.data]);
}

/**
 * A city as it is always shown: with its state, or its country where there is no state
 * ("Bentonville, Arkansas"). The state comes from the works that stand in the city.
 */
export function useCityLabel(): (city: string) => string {
  const where = useCityRest();
  return useCallback(
    (city: string) => {
      const rest = where.get(city.toLowerCase());
      return rest ? `${city}, ${rest}` : city;
    },
    [where],
  );
}

/**
 * A place on one line, the same everywhere (D-106): the city with its state, or with its country
 * where it has no state; a place with no city is its state or country. A work whose state was
 * never filled in borrows it from another work in the same city, so "Bentonville" alone is
 * never shown when the library knows it is in Arkansas.
 */
export function usePlaceText(): (city?: string | null, region?: string | null, country?: string | null) => string {
  const where = useCityRest();
  return useCallback(
    (city, region, country) => {
      const c = city?.trim();
      const rest = region?.trim() || (c ? where.get(c.toLowerCase()) : undefined) || country?.trim();
      return [c, rest].filter(Boolean).join(", ");
    },
    [where],
  );
}
