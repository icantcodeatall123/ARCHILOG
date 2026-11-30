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
      return e.message;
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
  appReady: () => commands.appReady(),
  execute: (command: Parameters<typeof commands.execute>[0]) => unwrap(commands.execute(command)),
  undo: () => unwrap(commands.undo()),
  redo: () => unwrap(commands.redo()),
  undoState: () => commands.undoState(),
  search: (request: Parameters<typeof commands.search>[0]) => unwrap(commands.search(request)),
  facetCounts: (query: string, limit: number) => unwrap(commands.facetCounts(query, limit)),
  indexCounts: () => unwrap(commands.indexCounts()),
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
  getSettings: () => unwrap(commands.getSettings()),
  setSettings: (s: Parameters<typeof commands.setSettings>[0]) => unwrap(commands.setSettings(s)),
};

export type Api = typeof api;
