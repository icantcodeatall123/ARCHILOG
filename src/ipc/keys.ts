// TanStack Query keys, and which keys each changed entity kind invalidates.
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { ChangeSet, EntityKind, SearchRequest } from "./types";

export const keys = {
  appInfo: ["appInfo"] as const,
  update: ["update"] as const,
  settings: ["settings"] as const,
  search: (req: SearchRequest) => ["search", req] as const,
  facetCounts: (query: string) => ["facetCounts", query] as const,
  facetCountsAll: (query: string) => ["facetCounts", query, "all"] as const,
  indexCounts: ["indexCounts"] as const,
  libraryStats: ["libraryStats"] as const,
  indexCombinations: ["indexCombinations"] as const,
  collections: ["collections"] as const,
  collection: (id: string, padding: number) => ["collection", id, padding] as const,
  duplicates: (threshold: number | null) => ["duplicates", threshold] as const,
  keywordMappings: ["keywordMappings"] as const,
  cacheInfo: ["cacheInfo"] as const,
  backups: ["backups"] as const,
  cards: (kinds: string, ids: readonly string[]) => ["cards", kinds, ids] as const,
  viewer: (assetId: string) => ["viewer", assetId] as const,
  editState: (assetIds: readonly string[]) => ["editState", assetIds] as const,
  facets: ["facets"] as const,
  tags: ["tags"] as const,
  people: ["people"] as const,
  projects: ["projects"] as const,
  roots: ["roots"] as const,
  jobs: ["jobs"] as const,
  folderRules: ["folderRules"] as const,
  ruleSuggestions: ["ruleSuggestions"] as const,
  rulePreview: (rootId: string, glob: string) => ["rulePreview", rootId, glob] as const,
  intakePreview: (paths: readonly string[]) => ["intakePreview", paths] as const,
};

/** Query key prefixes affected by a change of each entity kind. */
const AFFECTS: Record<EntityKind, readonly QueryKey[]> = {
  asset: [["editState"], ["search"], ["facetCounts"], ["indexCounts"], ["libraryStats"], ["indexCombinations"], ["cards"], ["viewer"], ["collection"], ["duplicates"]],
  file: [["search"], ["cards"], ["viewer"], ["roots"], ["duplicates"], ["libraryStats"]],
  root: [["roots"], ["search"], ["cards"]],
  region: [["search"], ["facetCounts"], ["indexCounts"], ["libraryStats"], ["cards"], ["viewer"], ["collection"]],
  tag: [["editState"], ["tags"], ["search"], ["facetCounts"], ["indexCounts"], ["libraryStats"], ["indexCombinations"], ["cards"], ["viewer"], ["projects"]],
  facet: [["facets"], ["tags"], ["facetCounts"], ["indexCounts"]],
  person: [["editState"], ["people"], ["projects"], ["cards"], ["viewer"], ["indexCounts"], ["facetCounts"]],
  project: [["editState"], ["projects"], ["libraryStats"], ["cards"], ["viewer"], ["search"], ["indexCounts"], ["indexCombinations"], ["facetCounts"]],
  collection: [["editState"], ["indexCounts"], ["facetCounts"], ["viewer"], ["collections"], ["collection"], ["search"]],
  folderRule: [["folderRules"]],
  // Keyword mappings report as settings; the cache limit lives in settings.
  setting: [["settings"], ["keywordMappings"], ["cacheInfo"]],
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
