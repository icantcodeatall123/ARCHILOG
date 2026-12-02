import { useCallback, useMemo } from "react";
import { useProjects } from "@/ipc/queries";

/**
 * A city as it is always shown: with its state, or its country where there is no state
 * ("Bentonville, Arkansas"). The state comes from the works that stand in the city.
 */
export function useCityLabel(): (city: string) => string {
  const projects = useProjects();
  const where = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of projects.data ?? []) {
      const rest = p.region || p.country;
      if (p.city && rest && !m.has(p.city.toLowerCase())) m.set(p.city.toLowerCase(), rest);
    }
    return m;
  }, [projects.data]);
  return useCallback(
    (city: string) => {
      const rest = where.get(city.toLowerCase());
      return rest ? `${city}, ${rest}` : city;
    },
    [where],
  );
}
