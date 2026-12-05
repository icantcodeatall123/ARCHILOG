// TanStack Query hooks over the typed IPC client. All library data goes through these.
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "./index";
import { invalidateFor, keys } from "./keys";
import type { AppSettings, Command, SearchRequest } from "./types";
import { strings } from "@/strings";

export const useAppInfo = () => useQuery({ queryKey: keys.appInfo, queryFn: api.appInfo });
/** Whether an update is staged. The backend reads one small local file, so asking often is cheap. */
export const useUpdateStatus = () => useQuery({ queryKey: keys.update, queryFn: api.updateStatus, staleTime: 0, refetchInterval: 15_000, refetchOnWindowFocus: true });
export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: api.getSettings });
export const useRoots = () => useQuery({ queryKey: keys.roots, queryFn: api.roots });
export const useJobs = () => useQuery({ queryKey: keys.jobs, queryFn: api.jobs, staleTime: 0 });
export const useFacets = () => useQuery({ queryKey: keys.facets, queryFn: api.facets });
export const useTags = () => useQuery({ queryKey: keys.tags, queryFn: () => api.tags(null) });
export const usePeople = () => useQuery({ queryKey: keys.people, queryFn: api.people });
export const useProjects = () => useQuery({ queryKey: keys.projects, queryFn: api.projects });
export const useIndexCounts = () => useQuery({ queryKey: keys.indexCounts, queryFn: api.indexCounts });
export const useLibraryStats = () => useQuery({ queryKey: keys.libraryStats, queryFn: api.libraryStats });
export const useIndexCombinations = (enabled = true) => useQuery({ queryKey: keys.indexCombinations, queryFn: api.indexCombinations, enabled });
export const useCollections = () => useQuery({ queryKey: keys.collections, queryFn: api.collections });
export const useCollection = (id: string, padding: number) => useQuery({ queryKey: keys.collection(id, padding), queryFn: () => api.collection(id, padding), placeholderData: keepPreviousData });

export function useSearch(req: SearchRequest, enabled = true) {
  return useQuery({ queryKey: keys.search(req), queryFn: () => api.search(req), placeholderData: keepPreviousData, enabled });
}

export function useFacetCounts(query: string, enabled = true) {
  return useQuery({ queryKey: keys.facetCounts(query), queryFn: () => api.facetCounts(query, 40), enabled, placeholderData: keepPreviousData });
}

/** Every value present in a search's results, with no limit per facet (the Index, narrowed). */
export function useFacetCountsAll(query: string, enabled = true) {
  return useQuery({ queryKey: keys.facetCountsAll(query), queryFn: () => api.facetCounts(query, 0), enabled: enabled && !!query.trim(), placeholderData: keepPreviousData });
}

export function useViewerItem(assetId: string | null) {
  return useQuery({ queryKey: keys.viewer(assetId ?? ""), queryFn: () => api.viewerItem(assetId!), enabled: !!assetId });
}

/** What one image or a selection carries: works, tags, credits, collections (the edit panel). */
export function useEditState(assetIds: string[]) {
  return useQuery({ queryKey: keys.editState(assetIds), queryFn: () => api.editState(assetIds), enabled: assetIds.length > 0, placeholderData: keepPreviousData });
}

export function usePrefetchViewer() {
  const client = useQueryClient();
  return (assetId: string) => client.prefetchQuery({ queryKey: keys.viewer(assetId), queryFn: () => api.viewerItem(assetId) });
}

// Saves run one after another, each merging into the result of the previous one.
let settingsQueue: Promise<unknown> = Promise.resolve();

/** Save some settings: merged into the current ones (the backend replaces the whole object). */
export function saveSettings(client: QueryClient, patch: Partial<AppSettings>): Promise<AppSettings> {
  const run = settingsQueue.then(async () => {
    const current = client.getQueryData<AppSettings>(keys.settings) ?? (await client.fetchQuery({ queryKey: keys.settings, queryFn: api.getSettings }));
    const saved = await api.setSettings({ ...current, ...patch });
    client.setQueryData(keys.settings, saved);
    return saved;
  });
  settingsQueue = run.catch(() => undefined);
  return run;
}

/** Run a command; destructive ones show undo in a toast. */
export function useExecute() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (cmd: Command) => api.execute(cmd),
    onSuccess: (r) => {
      invalidateFor(client, r.changes);
      if (r.destructive) {
        toast(r.label, {
          action: { label: strings.toast.undo, onClick: () => void undo(client) },
          duration: 8000,
        });
      }
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

async function step(client: QueryClient, which: "undo" | "redo") {
  try {
    const r = await api[which]();
    invalidateFor(client, r.changes);
    toast((which === "undo" ? strings.toast.undone : strings.toast.redone)(r.label), { duration: 2500 });
  } catch (e) {
    toast.error(errorMessage(e));
  }
}

export const undo = (client: QueryClient) => step(client, "undo");
export const redo = (client: QueryClient) => step(client, "redo");
