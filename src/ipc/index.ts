// Typed IPC client. Every call returns data or throws an IpcError carrying the AppError union.
import { commands } from "./bindings";
import type { AppError } from "./types";
import { strings } from "@/strings";

export class IpcError extends Error {
  readonly appError: AppError;
  constructor(appError: AppError) {
    super(describeError(appError));
    this.name = "IpcError";
    this.appError = appError;
  }
}

type Res<T> = Promise<{ status: "ok"; data: T } | { status: "error"; error: AppError }>;

async function unwrap<T>(p: Res<T>): Promise<T> {
  const r = await p;
  if (r.status === "error") throw new IpcError(r.error);
  return r.data;
}

/** A useful message for every error kind. */
export function describeError(e: AppError): string {
  const s = strings.errors;
  switch (e.kind) {
    case "notFound":
      return s.notFound(e.entity);
    case "invalid":
      return e.message === "insideRoot" ? s.insideRoot : e.message;
    case "query":
      return e.message;
    case "fileMissing":
      return s.fileMissing(e.path);
    case "rootOffline":
      return s.rootOffline(e.root);
    case "nothingToUndo":
      return s.nothingToUndo;
    case "undoConflict":
      return s.undoConflict;
    case "database":
      return s.database(e.message);
    case "io":
      return s.io(e.message);
    case "internal":
      return s.internal(e.message);
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof IpcError) return err.message;
  if (err instanceof Error) return err.message;
  return String(err);
}

export const api = {
  appInfo: () => unwrap(commands.appInfo()),
  updateStatus: () => commands.updateStatus(),
  restartToUpdate: () => unwrap(commands.restartToUpdate()),
  appReady: (report: string | null = null) => commands.appReady(report),
  execute: (command: Parameters<typeof commands.execute>[0]) => unwrap(commands.execute(command)),
  undo: () => unwrap(commands.undo()),
  redo: () => unwrap(commands.redo()),
  undoState: () => commands.undoState(),
  search: (request: Parameters<typeof commands.search>[0]) => unwrap(commands.search(request)),
  facetCounts: (query: string, limit: number) => unwrap(commands.facetCounts(query, limit)),
  indexCounts: () => unwrap(commands.indexCounts()),
  libraryStats: () => unwrap(commands.libraryStats()),
  indexCombinations: () => unwrap(commands.indexCombinations()),
  collections: () => unwrap(commands.collections()),
  collection: (id: string, padding: number) => unwrap(commands.collection(id, padding)),
  duplicates: (threshold: number | null = null) => unwrap(commands.duplicates(threshold)),
  exportCollection: (collectionId: string, padding: number) => unwrap(commands.exportCollection(collectionId, padding)),
  checkQuery: (query: string) => unwrap(commands.checkQuery(query)),
  cards: (kinds: string, ids: string[]) => unwrap(commands.cards(kinds, ids)),
  viewerItem: (assetId: string) => unwrap(commands.viewerItem(assetId)),
  facets: () => unwrap(commands.facets()),
  tags: (facetId: string | null = null) => unwrap(commands.tags(facetId)),
  people: () => unwrap(commands.people()),
  person: (id: string) => unwrap(commands.person(id)),
  projects: () => unwrap(commands.projects()),
  project: (id: string) => unwrap(commands.project(id)),
  starterCatalog: (load: boolean) => unwrap(commands.starterCatalog(load)),
  backups: () => unwrap(commands.backups()),
  createBackup: () => unwrap(commands.createBackup()),
  integrityCheck: () => unwrap(commands.integrityCheck()),
  restoreBackup: (fileName: string) => unwrap(commands.restoreBackup(fileName)),
  cacheInfo: () => unwrap(commands.cacheInfo()),
  clearCache: () => unwrap(commands.clearCache()),
  trimCache: () => unwrap(commands.trimCache()),
  openAppFolder: (which: "data" | "backups" | "logs" | "cache") => unwrap(commands.openAppFolder(which)),
  keywordMappings: () => unwrap(commands.keywordMappings()),
  exportLibraryJson: () => unwrap(commands.exportLibraryJson()),
  importLibraryJson: () => unwrap(commands.importLibraryJson()),
  exportCsv: (query: string) => unwrap(commands.exportCsv(query)),
  getSettings: () => unwrap(commands.getSettings()),
  setSettings: (s: Parameters<typeof commands.setSettings>[0]) => unwrap(commands.setSettings(s)),
  roots: () => unwrap(commands.roots()),
  addRoot: (path: string) => unwrap(commands.addRoot(path)),
  removeRoot: (id: string) => unwrap(commands.removeRoot(id)),
  rescanRoot: (id: string) => unwrap(commands.rescanRoot(id)),
  updateRoot: (id: string, patch: Parameters<typeof commands.updateRoot>[1]) => unwrap(commands.updateRoot(id, patch)),
  remapRoot: (id: string, path: string) => unwrap(commands.remapRoot(id, path)),
  jobs: () => commands.jobs(),
  controlJob: (id: string, action: "pause" | "resume" | "cancel") => commands.controlJob(id, action),
  revealInExplorer: (assetId: string, fileId: string | null = null) => unwrap(commands.revealInExplorer(assetId, fileId)),
  openWithDefaultApp: (assetId: string) => unwrap(commands.openWithDefaultApp(assetId)),
  copyFilePath: (assetId: string) => unwrap(commands.copyFilePath(assetId)),
  copyImage: (assetId: string, regionId: string | null = null, padding: number | null = null) => unwrap(commands.copyImage(assetId, regionId, padding)),
  exportSnip: (regionId: string, padding: number, name: string | null) => unwrap(commands.exportSnip(regionId, padding, name)),
  missingFiles: () => unwrap(commands.missingFiles()),
  relink: (mode: "file" | "search" | "prefix", fileIds: string[], path: string | null, from: string | null, to: string | null) =>
    unwrap(commands.relink(mode, fileIds, path, from, to)),
  intakePreview: (paths: string[]) => unwrap(commands.intakePreview(paths)),
  intakeAdd: (folders: string[], files: string[], filing: { projectId: string | null; tagIds: string[] }) => unwrap(commands.intakeAdd(folders, files, filing)),
  tagStates: (assetIds: string[]) => unwrap(commands.tagStates(assetIds)),
  editState: (assetIds: string[]) => unwrap(commands.editState(assetIds)),
  /** The one call that goes online: Wikidata, by name (D-082). */
  lookupWork: (query: string) => unwrap(commands.lookupWork(query)),
  folderRules: () => unwrap(commands.folderRules()),
  previewRule: (rootId: string, glob: string) => unwrap(commands.previewRule(rootId, glob)),
  suggestRules: () => unwrap(commands.suggestRules()),
};

export type Api = typeof api;
