// TanStack Query hooks over the typed IPC client. All library data goes through these.
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, errorMessage } from "./index";
import { invalidateFor, keys } from "./keys";
import type { AppSettings, Command, Domain, JobProgress, SearchRequest } from "./types";
import { useScope } from "@/lib/scope";
import { strings } from "@/strings";

export const useAppInfo = () => useQuery({ queryKey: keys.appInfo, queryFn: api.appInfo });
/** Whether an update is staged. The backend reads one small local file, so asking often is cheap. */
export const useUpdateStatus = () => useQuery({ queryKey: keys.update, queryFn: api.updateStatus, staleTime: 0, refetchInterval: 15_000, refetchOnWindowFocus: true });
export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: api.getSettings });
/** Whether a Claude is linked, and what it is doing (D-171). */
export const useClaude = () => useQuery({ queryKey: keys.claude, queryFn: api.claudeState });
/** Whether this build has premium, and whether this computer does (D-181). Asks nothing online. */
export const usePremium = () => useQuery({ queryKey: keys.premium, queryFn: api.premiumState });
export const useRoots = () => useQuery({ queryKey: keys.roots, queryFn: api.roots });
export const useJobs = () =>
  useQuery({
    queryKey: keys.jobs,
    // Events carry the list too. One that came in while this was asked is newer than the answer,
    // and may be the last one of a short job.
    queryFn: async ({ client }) => {
      const heard = () => client.getQueryState<JobProgress[]>(keys.jobs);
      const before = heard()?.dataUpdateCount;
      const jobs = await api.jobs();
      const now = heard();
      return now?.data && now.dataUpdateCount !== before ? now.data : jobs;
    },
    staleTime: 0,
  });
export const useFacets = () => useQuery({ queryKey: keys.facets, queryFn: api.facets });
export const useTags = () => useQuery({ queryKey: keys.tags, queryFn: () => api.tags(null) });
export const usePeople = () => useQuery({ queryKey: keys.people, queryFn: api.people });
export const useProjects = () => useQuery({ queryKey: keys.projects, queryFn: api.projects });
export const useCollections = () => useQuery({ queryKey: keys.collections, queryFn: api.collections });
export const useCollection = (id: string, padding: number) => useQuery({ queryKey: keys.collection(id, padding), queryFn: () => api.collection(id, padding), placeholderData: keepPreviousData });

// Searches and counts follow the switch in the top bar (D-169): art, architecture, or both. A
// caller that is about the whole library, whatever the switch says, passes `domain` itself
// (null is both).
function useDomain(asked?: Domain | null): Domain | null {
  const scope = useScope();
  return asked === undefined ? scope : asked;
}

export function useIndexCounts(domain?: Domain | null) {
  const d = useDomain(domain);
  return useQuery({ queryKey: keys.indexCounts(d), queryFn: () => api.indexCounts(d), placeholderData: keepPreviousData });
}

export function useLibraryStats(domain?: Domain | null) {
  const d = useDomain(domain);
  return useQuery({ queryKey: keys.libraryStats(d), queryFn: () => api.libraryStats(d), placeholderData: keepPreviousData });
}

export function useIndexCombinations(enabled = true) {
  const d = useScope();
  return useQuery({ queryKey: keys.indexCombinations(d), queryFn: () => api.indexCombinations(d), enabled });
}

export function useSearch(req: SearchRequest, enabled = true) {
  const scoped = { ...req, domain: useDomain(req.domain) };
  return useQuery({ queryKey: keys.search(scoped), queryFn: () => api.search(scoped), placeholderData: keepPreviousData, enabled });
}

export function useFacetCounts(query: string, enabled = true, domain?: Domain | null) {
  const d = useDomain(domain);
  return useQuery({ queryKey: keys.facetCounts(query, d), queryFn: () => api.facetCounts(query, d, 40), enabled, placeholderData: keepPreviousData });
}

/** Every value present in a search's results, with no limit per facet (the Index, narrowed). */
export function useFacetCountsAll(query: string, enabled = true) {
  const d = useScope();
  return useQuery({ queryKey: keys.facetCountsAll(query, d), queryFn: () => api.facetCounts(query, d, 0), enabled: enabled && !!query.trim(), placeholderData: keepPreviousData });
}

/** Where imported photos go: the user's own folders, or Art and Architecture in Documents. */
export function useImportFolders() {
  const settings = useSettings().data;
  return useQuery({ queryKey: keys.importFolders(settings?.artFolder ?? null, settings?.architectureFolder ?? null), queryFn: api.importFolders, enabled: !!settings, placeholderData: keepPreviousData });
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

/** Use what Claude suggests for an image, or say that it is wrong (D-171). */
export function useAnswerSuggestion() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ assetId, use }: { assetId: string; use: boolean }) => (use ? api.useIdentification(assetId) : api.rejectIdentification(assetId)),
    onSuccess: (r, { assetId }) => invalidateFor(client, { entities: [...(r?.changes.entities ?? []), { kind: "identification", ids: [assetId] }] }),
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
