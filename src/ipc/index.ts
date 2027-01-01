// Typed IPC client. Every call returns data or throws an IpcError carrying the AppError union.
import { commands } from "./bindings";
import type { AppError, Domain } from "./types";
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
    case "premium":
      return strings.premium.problems[e.problem];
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
  execute: (command: Parameters<typeof commands.execute>[0]) => unwrap(commands.execute(command)),
  undo: () => unwrap(commands.undo()),
  redo: () => unwrap(commands.redo()),
  search: (request: Parameters<typeof commands.search>[0]) => unwrap(commands.search(request)),
  facetCounts: (query: string, domain: Domain | null, limit: number) => unwrap(commands.facetCounts(query, domain, limit)),
  indexCounts: (domain: Domain | null) => unwrap(commands.indexCounts(domain)),
  libraryStats: (domain: Domain | null) => unwrap(commands.libraryStats(domain)),
  indexCombinations: (domain: Domain | null) => unwrap(commands.indexCombinations(domain)),
  collections: () => unwrap(commands.collections()),
  collection: (id: string, padding: number) => unwrap(commands.collection(id, padding)),
  duplicates: (threshold: number | null = null) => unwrap(commands.duplicates(threshold)),
  exportCollection: (collectionId: string, padding: number) => unwrap(commands.exportCollection(collectionId, padding)),
  checkQuery: (query: string) => unwrap(commands.checkQuery(query)),
  cards: (kinds: string, ids: string[]) => unwrap(commands.cards(kinds, ids)),
  viewerItem: (assetId: string) => unwrap(commands.viewerItem(assetId)),
  cropToPiece: (assetIds: string[]) => unwrap(commands.cropToPiece(assetIds)),
  claudeState: () => unwrap(commands.claudeState()),
  addToClaudeApp: (show: boolean) => unwrap(commands.addToClaudeApp(show)),
  claudeCodeCommand: () => unwrap(commands.claudeCodeCommand()),
  askClaudeApp: (message: string) => unwrap(commands.askClaudeApp(message)),
  linkClaude: (key: string) => unwrap(commands.linkClaude(key)),
  unlinkClaude: () => unwrap(commands.unlinkClaude()),
  premiumState: () => unwrap(commands.premiumState()),
  refreshPremium: () => unwrap(commands.refreshPremium()),
  linkGoogle: () => unwrap(commands.linkGoogle()),
  cancelLinkGoogle: () => unwrap(commands.cancelLinkGoogle()),
  replaceDevice: (id: string) => unwrap(commands.replaceDevice(id)),
  unlinkDevice: (id: string) => unwrap(commands.unlinkDevice(id)),
  buyPremium: () => unwrap(commands.buyPremium()),
  openConsole: () => unwrap(commands.openConsole()),
  identify: (assetIds: string[]) => unwrap(commands.identify(assetIds)),
  answerIdentifyOffer: (accept: boolean) => unwrap(commands.answerIdentifyOffer(accept)),
  retryIdentify: () => unwrap(commands.retryIdentify()),
  useIdentification: (assetId: string) => unwrap(commands.useIdentification(assetId)),
  rejectIdentification: (assetId: string) => unwrap(commands.rejectIdentification(assetId)),
  facets: () => unwrap(commands.facets()),
  tags: (facetId: string | null = null) => unwrap(commands.tags(facetId)),
  people: () => unwrap(commands.people()),
  projects: () => unwrap(commands.projects()),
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
  remapRoot: (id: string, path: string) => unwrap(commands.remapRoot(id, path)),
  rescanRoot: (id: string) => unwrap(commands.rescanRoot(id)),
  updateRoot: (id: string, patch: Parameters<typeof commands.updateRoot>[1]) => unwrap(commands.updateRoot(id, patch)),
  jobs: () => commands.jobs(),
  controlJob: (id: string, action: "pause" | "resume" | "cancel") => commands.controlJob(id, action),
  revealInExplorer: (assetId: string, fileId: string | null = null) => unwrap(commands.revealInExplorer(assetId, fileId)),
  openWithDefaultApp: (assetId: string) => unwrap(commands.openWithDefaultApp(assetId)),
  copyFilePath: (assetId: string) => unwrap(commands.copyFilePath(assetId)),
  copyImage: (assetId: string, regionId: string | null = null, padding: number | null = null) => unwrap(commands.copyImage(assetId, regionId, padding)),
  exportSnip: (regionId: string, padding: number, name: string | null) => unwrap(commands.exportSnip(regionId, padding, name)),
  intakePreview: (paths: string[]) => unwrap(commands.intakePreview(paths)),
  intakeAdd: (folders: string[], files: string[], filing: Parameters<typeof commands.intakeAdd>[2]) => unwrap(commands.intakeAdd(folders, files, filing)),
  listCards: () => unwrap(commands.listCards()),
  cardPhotos: (path: string) => unwrap(commands.cardPhotos(path)),
  importFolders: () => unwrap(commands.importFolders()),
  importPhotos: (ids: string[], domain: Domain, takeOff: boolean) => unwrap(commands.importPhotos(ids, domain, takeOff)),
  fileImported: () => unwrap(commands.fileImported()),
  nameExample: (domain: Domain, folder: string, file: string) => commands.nameExample(domain, folder, file),
  editState: (assetIds: string[]) => unwrap(commands.editState(assetIds)),
  /** Goes online: Wikidata, by name (D-082). */
  lookupWork: (query: string, near: Parameters<typeof commands.lookupWork>[1] = null) => unwrap(commands.lookupWork(query, near)),
  folderRules: () => unwrap(commands.folderRules()),
  previewRule: (rootId: string, glob: string) => unwrap(commands.previewRule(rootId, glob)),
  suggestRules: () => unwrap(commands.suggestRules()),
};

export type Api = typeof api;
