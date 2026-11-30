// TanStack Query keys, and which keys each changed entity kind invalidates.
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { ChangeSet, EntityKind, SearchRequest } from "./types";

export const keys = {
  appInfo: ["appInfo"] as const,
  settings: ["settings"] as const,
  undoState: ["undoState"] as const,
  search: (req: SearchRequest) => ["search", req] as const,
  facetCounts: (query: string) => ["facetCounts", query] as const,
  indexCounts: ["indexCounts"] as const,
  cards: (kinds: string, ids: readonly string[]) => ["cards", kinds, ids] as const,
  viewer: (assetId: string) => ["viewer", assetId] as const,
  facets: ["facets"] as const,
  tags: ["tags"] as const,
  people: ["people"] as const,
  person: (id: string) => ["person", id] as const,
  projects: ["projects"] as const,
  project: (id: string) => ["project", id] as const,
  roots: ["roots"] as const,
  jobs: ["jobs"] as const,
};

/** Query key prefixes affected by a change of each entity kind. */
const AFFECTS: Record<EntityKind, readonly QueryKey[]> = {
  asset: [["search"], ["facetCounts"], ["indexCounts"], ["cards"], ["viewer"]],
  file: [["search"], ["cards"], ["viewer"], ["roots"]],
  root: [["roots"], ["search"], ["cards"]],
  region: [["search"], ["facetCounts"], ["indexCounts"], ["cards"], ["viewer"]],
  tag: [["tags"], ["search"], ["facetCounts"], ["indexCounts"], ["cards"], ["viewer"], ["project"], ["projects"]],
  facet: [["facets"], ["tags"], ["facetCounts"], ["indexCounts"]],
  person: [["people"], ["person"], ["project"], ["projects"], ["cards"], ["viewer"], ["indexCounts"], ["facetCounts"]],
  project: [["projects"], ["project"], ["cards"], ["viewer"], ["search"], ["indexCounts"], ["facetCounts"]],
  collection: [["indexCounts"], ["facetCounts"], ["viewer"], ["collections"], ["search"]],
  folderRule: [["folderRules"]],
  setting: [["settings"]],
  job: [["jobs"]],
};

/** Invalidate only the query keys a change touches. */
export function invalidateFor(client: QueryClient, changes: ChangeSet) {
  const seen = new Set<string>();
  for (const e of changes.entities) {
    for (const key of AFFECTS[e.kind] ?? []) {
      const k = JSON.stringify(key);
      if (seen.has(k)) continue;
      seen.add(k);
      void client.invalidateQueries({ queryKey: key });
    }
  }
}
