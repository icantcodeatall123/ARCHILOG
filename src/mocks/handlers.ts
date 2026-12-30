import type { MockCommandHandlers } from "@/ipc/bindings";
import type { AppSettings, ClaudeState, UpdateStatus } from "@/ipc/types";
import { createFixtureDb } from "./fixtures";
import { MockEngine } from "./engine";

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "light",
  reducedMotion: "system",
  uiScale: 1,
  captions: true,
  cropPadding: 0.05,
  snipContext: 0.5,
  thumbSize: 512,
  previewSize: 2560,
  hideEmptyIndexValues: false,
  indexHoverPreview: true,
  cacheLimitGb: 5,
  gridView: "justified",
  gridSize: 220,
  showFolderTree: false,
  duplicateThreshold: 8,
  shortcuts: {},
  pinnedTags: [],
  fileTypes: ["jpg", "jpeg", "png", "webp", "tif", "tiff", "gif", "bmp", "heic", "heif", "avif"],
  devLatencyMs: 0,
  // Browser mode and tests start past the walkthrough; it opens from Help or the palette.
  tourDone: true,
  libraryDomain: "both",
  cropNewArt: true,
  claudeModel: "claude-opus-5-6",
  identifyNewArt: true,
  identifyNewArchitecture: false,
  fileSureAnswers: true,
  claudeAppLink: false,
  artFolder: null,
  architectureFolder: null,
  importMoves: true,
  fileByWork: true,
  artFolderPattern: "{artist} - {title} ({year})",
  artFilePattern: "{artist} - {title} ({year})",
  architectureFolderPattern: "{architect} - {title} ({year})",
  architectureFilePattern: "{architect} - {title} ({year})",
};

export type MockContext = {
  engine: MockEngine;
  /** The linked Claude: tests link one or give it a problem here. */
  claude: Pick<ClaudeState, "keyEnds" | "problem" | "offered" | "appSeen">;
  settings: AppSettings;
  /** What the updater reports (tests stage an update by setting `ready`). */
  update: UpdateStatus;
  /** Calls recorded for tests (command name and arguments). */
  calls: { cmd: string; args: unknown }[];
};

const LOOKUP_SAMPLES = [
  { wikidataId: "Q1142334", name: "Crystal Bridges Museum of American Art", description: "art museum in Bentonville, Arkansas", architects: ["Moshe Safdie"], makers: [], year: 2011, city: "Bentonville", state: "Arkansas", country: "United States", lat: 36.381854, lon: -94.202653, types: ["art museum", "museum"] },
  { wikidataId: "Q11333440", name: "Fly’s Eye Dome", description: "prototype house designed by R. Buckminster Fuller", architects: [], makers: ["Buckminster Fuller"], year: 1965, city: null, state: null, country: null, lat: null, lon: null, types: ["sculpture"] },
  { wikidataId: "Q213087", name: "HSBC Building", description: "building in the Bund, Shanghai, China", architects: ["P&T Architects & Engineers Ltd."], makers: [], year: 1923, city: "Huangpu District", state: null, country: "People's Republic of China", lat: 31.238055, lon: 121.485555, types: ["multi-story urban building"] },
];

export function createMockHandlers(ctx?: Partial<MockContext>): { handlers: Partial<MockCommandHandlers>; ctx: MockContext } {
  const c: MockContext = {
    engine: ctx?.engine ?? new MockEngine(createFixtureDb()),
    settings: ctx?.settings ?? { ...DEFAULT_SETTINGS },
    calls: ctx?.calls ?? [],
    claude: ctx?.claude ?? { keyEnds: null, problem: null, offered: 0, appSeen: false },
    update: ctx?.update ?? { build: "dev", enabled: false, ready: null },
  };
  const delay = async () => {
    const ms = c.settings.devLatencyMs;
    if (ms > 0) await new Promise((r) => setTimeout(r, ms));
  };
  const rec = <T>(cmd: string, args: unknown, f: () => T): Promise<T> => {
    c.calls.push({ cmd, args });
    return delay().then(f);
  };
  const handlers: Partial<MockCommandHandlers> = {
    appInfo: () =>
      rec("appInfo", null, () => ({
        name: "Archilog",
        version: "0.1.0",
        build: "dev",
        dataDir: "C:\\Users\\demo\\AppData\\Roaming\\Archilog",
        cacheDir: "C:\\Users\\demo\\AppData\\Local\\Archilog\\cache",
        logsDir: "C:\\Users\\demo\\AppData\\Roaming\\Archilog\\logs",
        libraryId: "mock-library",
        health: { status: "ok" },
        starterCatalog: c.engine.db.starterCatalog,
        smoke: false,
      })),
    appReady: () => undefined,
    updateStatus: () => c.update,
    restartToUpdate: () => rec("restartToUpdate", null, () => null),
    execute: ({ command }) => rec("execute", command, () => c.engine.execute(command)),
    cropToPiece: ({ assetIds }) =>
      // Browser mode has no detector: a frame in the middle stands for what it finds.
      rec("cropToPiece", assetIds, () => c.engine.execute({ type: "setCrop", frames: assetIds.map((assetId) => ({ assetId, rect: { x: 0.25, y: 0.14, w: 0.5, h: 0.58 } })), byHand: true })),
    claudeState: () => rec("claudeState", null, () => ({ ...c.claude, appLink: c.settings.claudeAppLink, counts: c.engine.identifyCounts() })),
    addToClaudeApp: ({ show }) =>
      rec("addToClaudeApp", { show }, () => {
        c.claude = { ...c.claude, appSeen: true };
        return null;
      }),
    claudeCodeCommand: () => rec("claudeCodeCommand", null, () => 'claude mcp add --scope user archilog -- "C:\\Archilog\\archilog.exe" mcp'),
    askClaudeApp: ({ message }) => rec("askClaudeApp", { message }, () => null),
    // Any key that looks like one is accepted.
    linkClaude: ({ key }) =>
      rec("linkClaude", null, () => {
        if (!key.trim().startsWith("sk-ant-")) return "key";
        c.claude = { ...c.claude, keyEnds: key.trim().slice(-4), problem: null };
        return null;
      }),
    unlinkClaude: () =>
      rec("unlinkClaude", null, () => {
        c.claude = { ...c.claude, keyEnds: null, problem: null, offered: 0 };
        return null;
      }),
    openConsole: () => rec("openConsole", null, () => null),
    identify: ({ assetIds }) =>
      rec("identify", assetIds, () => {
        c.engine.identify(assetIds, !!c.claude.keyEnds);
        return assetIds.length;
      }),
    answerIdentifyOffer: ({ accept }) =>
      rec("answerIdentifyOffer", accept, () => {
        c.claude = { ...c.claude, offered: 0 };
        return null;
      }),
    retryIdentify: () =>
      rec("retryIdentify", null, () => {
        c.claude = { ...c.claude, problem: null };
        return null;
      }),
    useIdentification: ({ assetId }) => rec("useIdentification", assetId, () => c.engine.answerIdentification(assetId, true)!),
    rejectIdentification: ({ assetId }) => rec("rejectIdentification", assetId, () => c.engine.answerIdentification(assetId, false)),
    undo: () => rec("undo", null, () => c.engine.undo()),
    redo: () => rec("redo", null, () => c.engine.redo()),
    search: ({ request }) => rec("search", request, () => c.engine.search(request)),
    facetCounts: ({ query, domain }) => rec("facetCounts", query, () => c.engine.facetCounts(query, domain)),
    indexCounts: ({ domain }) => rec("indexCounts", domain, () => c.engine.indexCounts(domain)),
    libraryStats: ({ domain }) => rec("libraryStats", domain, () => c.engine.libraryStats(domain)),
    indexCombinations: ({ domain }) => rec("indexCombinations", domain, () => c.engine.indexCombinations(domain)),
    collections: () => rec("collections", null, () => c.engine.collections()),
    collection: ({ id, padding }) => rec("collection", id, () => c.engine.collection(id, padding ?? 0)),
    duplicates: () => rec("duplicates", null, () => c.engine.duplicates()),
    // Browser mode has no folder dialog: behave as if it was cancelled.
    exportCollection: ({ collectionId }) => rec("exportCollection", collectionId, () => null),
    checkQuery: ({ query }) =>
      rec("checkQuery", query, () => {
        try {
          c.engine.search({ query });
          return null;
        } catch (e) {
          const err = e as { kind?: string; message?: string; start?: number; end?: number };
          if (err.kind === "query") return { message: err.message ?? "", span: { start: err.start ?? 0, end: err.end ?? 0 } };
          throw e;
        }
      }),
    cards: ({ kinds, ids }) => rec("cards", { kinds, ids }, () => c.engine.cards(kinds, ids)),
    viewerItem: ({ assetId }) => rec("viewerItem", assetId, () => c.engine.viewerItem(assetId)),
    facets: () => rec("facets", null, () => c.engine.facets()),
    tags: ({ facetId }) => rec("tags", facetId, () => c.engine.tags(facetId)),
    people: () => rec("people", null, () => c.engine.people()),
    projects: () => rec("projects", null, () => c.engine.projects()),
    starterCatalog: ({ load }) =>
      rec("starterCatalog", load, () => {
        c.engine.db.starterCatalog = load ? "loaded" : "declined";
        return { people: 0, buildings: 0 };
      }),
    roots: () =>
      rec("roots", null, () => [
        {
          id: "root-1",
          path: "D:\\Refs",
          label: "Refs",
          volumeSerial: null,
          status: "online",
          watchMode: "events",
          domain: "architecture",
          readCloudOnly: false,
          exclusions: [],
          fileTypes: [],
          lastScanAt: null,
          picks: null,
          fileCount: c.engine.db.assets.length,
          missingCount: c.engine.db.assets.filter((a) => a.status === "missing").length,
          cloudCount: 0,
          errorCount: 0,
        },
      ]),
    addRoot: ({ path }) => rec("addRoot", path, () => { throw { kind: "invalid", message: `Browser mode can't add ${path}` }; }),
    removeRoot: ({ id }) => rec("removeRoot", id, () => null),
    rescanRoot: ({ id }) => rec("rescanRoot", id, () => null),
    jobs: () => [],
    controlJob: () => true,
    revealInExplorer: ({ assetId }) => rec("revealInExplorer", assetId, () => ({ revealed: true, openedFolder: null, path: assetId })),
    openWithDefaultApp: ({ assetId }) => rec("openWithDefaultApp", assetId, () => null),
    copyFilePath: ({ assetId }) => rec("copyFilePath", assetId, () => assetId),
    copyImage: ({ assetId }) => rec("copyImage", assetId, () => null),
    // Browser mode has no save dialog: behave as if it was cancelled.
    exportSnip: ({ regionId }) => rec("exportSnip", regionId, () => null),
    // Browser mode has no disk: a path with an image extension is a photo, one with no extension a folder.
    intakePreview: ({ paths }) =>
      rec("intakePreview", paths, () => {
        const hasExt = (p: string) => /\.[a-z0-9]+$/i.test(p);
        const photo = (p: string) => /\.(jpe?g|png|webp|tiff?|gif|bmp|heic|heif|avif)$/i.test(p);
        const name = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
        const parent = (p: string) => p.replace(/[\\/][^\\/]+$/, "");
        const groups = new Map<string, string[]>();
        for (const p of paths.filter(photo)) groups.set(parent(p), [...(groups.get(parent(p)) ?? []), p]);
        return {
          items: [
            ...paths.filter((p) => !hasExt(p)).map((p) => ({ kind: "folder", path: p, label: name(p), files: [], count: 248, capped: false, state: /refs$/i.test(p) ? "inLibrary" : "new", note: /refs$/i.test(p) ? "D:\\Refs" : null })),
            ...[...groups].map(([folder, files]) => ({ kind: "photos", path: folder, label: name(folder), files, count: files.length, capped: false, state: "new", note: null })),
          ],
          assetIds: [],
          known: 0,
          skipped: paths.filter((p) => hasExt(p) && !photo(p)).length,
        };
      }),
    intakeAdd: ({ folders, files, filing }) => rec("intakeAdd", { folders, files, filing }, () => ({ folders: folders.length, photos: files.length, errors: [] })),
    editState: ({ assetIds }) => rec("editState", assetIds, () => c.engine.editState(assetIds)),
    // Browser mode never goes online: a few answers shaped like Wikidata's, for names that match.
    lookupWork: ({ query, near }) =>
      rec("lookupWork", { query, near }, () => {
        const found = LOOKUP_SAMPLES.filter((w) => w.name.toLowerCase().includes(query.trim().toLowerCase()) && query.trim().length > 1);
        const city = near?.city?.toLowerCase().replace(/^saint /, "st. ");
        const here = (w: (typeof LOOKUP_SAMPLES)[number]) => !!city && [w.city, w.description].some((t) => t?.toLowerCase().includes(city));
        return [...found.filter(here), ...found.filter((w) => !here(w))];
      }),
    folderRules: () => rec("folderRules", null, () => []),
    previewRule: ({ rootId, pathGlob }) => rec("previewRule", { rootId, pathGlob }, () => ({ fileCount: 0, assetCount: 0, sample: [] })),
    suggestRules: () => rec("suggestRules", null, () => []),
    backups: () =>
      rec("backups", null, () => [
        { fileName: "library-20261130-090000.000-launch.db", path: "C:\\Users\\you\\AppData\\Roaming\\Archilog\\backups\\library-20261130-090000.000-launch.db", reason: "launch", createdAt: "2026-11-30T09:00:00.000Z", bytes: 2_400_000 },
        { fileName: "library-20261129-180000.000-bulk.db", path: "C:\\Users\\you\\AppData\\Roaming\\Archilog\\backups\\library-20261129-180000.000-bulk.db", reason: "bulk", createdAt: "2026-11-29T18:00:00.000Z", bytes: 2_350_000 },
      ]),
    createBackup: () => rec("createBackup", null, () => ({ fileName: "library-now-manual.db", path: "library-now-manual.db", reason: "manual", createdAt: new Date().toISOString(), bytes: 2_400_000 })),
    integrityCheck: () => rec("integrityCheck", null, () => null),
    restoreBackup: ({ fileName }) => rec("restoreBackup", fileName, () => null),
    cacheInfo: () => rec("cacheInfo", null, () => ({ bytes: 182_000_000, entries: 1240, limitGb: c.settings.cacheLimitGb ?? 5, folder: "C:\\Users\\you\\AppData\\Local\\Archilog\\cache" })),
    clearCache: () => rec("clearCache", null, () => null),
    trimCache: () => rec("trimCache", null, () => 0),
    openAppFolder: ({ which }) => rec("openAppFolder", which, () => null),
    keywordMappings: () => rec("keywordMappings", null, () => []),
    // Browser mode has no file dialogs: behave as if they were cancelled.
    exportLibraryJson: () => rec("exportLibraryJson", null, () => null),
    importLibraryJson: () => rec("importLibraryJson", null, () => null),
    exportCsv: ({ query }) => rec("exportCsv", query, () => null),
    getSettings: () => rec("getSettings", null, () => c.settings),
    setSettings: ({ settings }) =>
      rec("setSettings", settings, () => {
        c.settings = { ...c.settings, ...settings } as AppSettings;
        return c.settings;
      }),
  };
  return { handlers, ctx: c };
}
