// TanStack Query keys, and which keys each changed entity kind invalidates.
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import type { ChangeSet, Domain, EntityKind, SearchRequest } from "./types";

export const keys = {
  appInfo: ["appInfo"] as const,
  update: ["update"] as const,
  settings: ["settings"] as const,
  claude: ["claude"] as const,
  premium: ["premium"] as const,
  premiumCheck: ["premiumCheck"] as const,
  search: (req: SearchRequest) => ["search", req] as const,
  facetCounts: (query: string, domain: Domain | null) => ["facetCounts", query, domain] as const,
  facetCountsAll: (query: string, domain: Domain | null) => ["facetCounts", query, domain, "all"] as const,
  indexCounts: (domain: Domain | null) => ["indexCounts", domain] as const,
  libraryStats: (domain: Domain | null) => ["libraryStats", domain] as const,
  indexCombinations: (domain: Domain | null) => ["indexCombinations", domain] as const,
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
  memoryCards: ["memoryCards"] as const,
  cardPhotos: (path: string) => ["cardPhotos", path] as const,
  /** Asked again when a chosen folder changes. */
  importFolders: (art: string | null, architecture: string | null) => ["importFolders", art, architecture] as const,
  nameExample: (domain: Domain, folder: string, file: string) => ["nameExample", domain, folder, file] as const,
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
  // Keyword mappings report as settings; the cache limit lives in settings. Premium that came or
  // went reports as one too, and the screens it opens ask again.
  setting: [["settings"], ["keywordMappings"], ["cacheInfo"], ["premium"]],
  job: [["jobs"]],
  // Suggestions wait in the Inbox, so its search and count follow them.
  identification: [["claude"], ["viewer"], ["search"], ["libraryStats"], ["indexCounts"]],
};

/** Invalidate only the query keys a change touches. */
// While a selection is being quick tagged (D-152), the results hold still: images that a tag
// takes out of the search (out of the Inbox) stay in view, still selected, for the next key.
// The results catch up when the hold ends (the selection is cleared, or the page left).
let held = false;
let missed = false;

/** Hold the results still, or let them catch up. */
export function holdResults(client: QueryClient, on: boolean) {
  held = on;
  if (!on && missed) {
    missed = false;
    void client.invalidateQueries({ queryKey: ["search"] });
  }
}

export function invalidateFor(client: QueryClient, changes: ChangeSet) {
  const seen = new Set<string>();
  for (const e of changes.entities) {
    for (const key of AFFECTS[e.kind] ?? []) {
      const k = JSON.stringify(key);
      if (seen.has(k)) continue;
      seen.add(k);
      if (held && key[0] === "search") {
        missed = true;
        continue;
      }
      void client.invalidateQueries({ queryKey: key });
    }
  }
}
