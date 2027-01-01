import type { MockCommandHandlers } from "@/ipc/bindings";
import type { AppSettings, CardInfo, CardPhotoInfo, ClaudeState, JobProgress, PremiumDevice, PremiumState, UpdateStatus } from "@/ipc/types";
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
  /** Premium: tests buy it or link a computer here. */
  premium: Omit<PremiumState, "locked" | "imageLimit">;
  /** A build that sells premium: what is for members is locked until `premium.premium`. */
  sells: boolean;
  /** Other computers the Google account is linked to already. */
  otherDevices: PremiumDevice[];
  settings: AppSettings;
  /** Memory cards in this computer, and what is on them. */
  cards: (CardInfo & { photos: CardPhotoInfo[]; other: number })[];
  /** The one library folder. */
  root: { path: string; status: "online" | "offline" };
  jobs: JobProgress[];
  /** What the updater reports (tests stage an update by setting `ready`). */
  update: UpdateStatus;
  /** Calls recorded for tests (command name and arguments). */
  calls: { cmd: string; args: unknown }[];
};

/** A card with two days on it. The library has the last three photos. */
export function createCard(): MockContext["cards"][number] {
  const photos = Array.from({ length: 38 }, (_, i): CardPhotoInfo => {
    const taken = new Date(i < 23 ? "2026-12-28T16:40:00" : "2026-12-26T11:05:00").getTime() - i * 95_000;
    return { id: `card-${i}`, name: `DSCF${4138 - i}.JPG`, taken, size: 9_400_000 + ((i * 7919) % 5_000_000) + (i % 4 === 0 ? 48_000_000 : 0), beside: i % 4 === 0 ? 1 : 0, known: i > 34 };
  });
  return { path: "E:\\", label: "FUJI X-T5", photos, other: 2 };
}

/** What the patterns make of the backend's own example. */
const SAMPLE: Record<"art" | "architecture", Record<string, string>> = {
  art: { artist: "Vincent van Gogh", title: "The Starry Night", year: "1889", kind: "Painting", medium: "Oil on canvas", museum: "Museum of Modern Art", city: "New York", country: "United States", date: "2026-05-14", original: "DSCF0231" },
  architecture: { artist: "Louis Kahn", title: "Salk Institute", year: "1965", city: "San Diego", country: "United States", date: "2026-05-14", original: "DSCF0231" },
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
    premium: ctx?.premium ?? { available: true, email: null, premium: false, devices: [] },
    sells: ctx?.sells ?? false,
    otherDevices: ctx?.otherDevices ?? [],
    cards: ctx?.cards ?? [createCard()],
    root: ctx?.root ?? { path: "D:\\Refs", status: "online" },
    jobs: ctx?.jobs ?? [],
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
  const premium = (): PremiumState => {
    const free = c.sells && !c.premium.premium;
    return { ...c.premium, locked: free ? ["identify", "cardImport", "present", "insights", "duplicates"] : [], imageLimit: free ? 500 : null };
  };
  const linkThis = () => {
    const here: PremiumDevice = { id: "d-this", name: "HOME", platform: "windows", linkedAt: Date.now(), current: true };
    c.premium = { ...c.premium, email: "ada@example.com", devices: [...c.otherDevices, here] };
    return { status: "linked" as const };
  };
  const handlers: Partial<MockCommandHandlers> = {
    premiumState: () => rec("premiumState", null, premium),
    refreshPremium: () => rec("refreshPremium", null, premium),
    linkGoogle: () => rec("linkGoogle", null, () => (c.otherDevices.length < 2 ? linkThis() : { status: "deviceLimit" as const, devices: c.otherDevices })),
    cancelLinkGoogle: () => rec("cancelLinkGoogle", null, () => null),
    replaceDevice: ({ id }) =>
      rec("replaceDevice", id, () => {
        c.otherDevices = c.otherDevices.filter((d) => d.id !== id);
        return linkThis();
      }),
    unlinkDevice: ({ id }) =>
      rec("unlinkDevice", id, () => {
        c.otherDevices = c.otherDevices.filter((d) => d.id !== id);
        const devices = c.premium.devices.filter((d) => d.id !== id);
        c.premium = devices.some((d) => d.current) ? { ...c.premium, devices } : { ...c.premium, email: null, premium: false, devices: [] };
        return null;
      }),
    // Browser mode has no Stripe: it is paid at once.
    buyPremium: () =>
      rec("buyPremium", null, () => {
        c.premium = { ...c.premium, premium: true };
        return true;
      }),
    appInfo: () =>
      rec("appInfo", null, () => ({
        name: "Plinth",
        version: "0.1.0",
        build: "dev",
        dataDir: "C:\\Users\\demo\\AppData\\Roaming\\Plinth",
        cacheDir: "C:\\Users\\demo\\AppData\\Local\\Plinth\\cache",
        logsDir: "C:\\Users\\demo\\AppData\\Roaming\\Plinth\\logs",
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
    claudeCodeCommand: () => rec("claudeCodeCommand", null, () => 'claude mcp add --scope user plinth -- "C:\\Plinth\\plinth.exe" mcp'),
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
          path: c.root.path,
          label: "Refs",
          volumeSerial: null,
          status: c.root.status,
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
    remapRoot: ({ id, path }) =>
      rec("remapRoot", { id, path }, () => {
        c.root = { path, status: "online" };
        return null as never;
      }),
    removeRoot: ({ id }) => rec("removeRoot", id, () => null),
    rescanRoot: ({ id }) => rec("rescanRoot", id, () => null),
    jobs: () => c.jobs,
    listCards: () => rec("listCards", null, () => c.cards.map(({ path, label }) => ({ path, label }))),
    cardPhotos: ({ path }) =>
      rec("cardPhotos", path, () => {
        const card = c.cards.find((x) => x.path === path);
        if (!card) throw { kind: "io", message: "The device is not ready" };
        return { photos: [...card.photos], other: card.other };
      }),
    importFolders: () => rec("importFolders", null, () => ({ art: c.settings.artFolder ?? "C:\\Users\\demo\\Documents\\Art", architecture: c.settings.architectureFolder ?? "C:\\Users\\demo\\Documents\\Architecture" })),
    importPhotos: ({ ids, domain, takeOff }) =>
      rec("importPhotos", { ids, domain, takeOff }, () => {
        for (const card of c.cards) card.photos = takeOff ? card.photos.filter((p) => !ids.includes(p.id)) : card.photos.map((p) => (ids.includes(p.id) ? { ...p, known: true } : p));
        const id = `import-${c.jobs.length}`;
        c.jobs = [...c.jobs, { id, kind: "import", status: "done", label: `Importing ${ids.length} photos`, rootId: null, total: ids.length, done: ids.length, errors: 0, cloudOnly: 0, unsupported: 0, leftOut: 0, filesPerSecond: 0, message: `${ids.length} ${ids.length === 1 ? "photo" : "photos"} imported` }];
        return id;
      }),
    fileImported: () => rec("fileImported", null, () => ({ moved: 12, stuck: 0 })),
    nameExample: ({ domain, folder, file }) => {
      const problem = (p: string) => {
        const bad = [...p.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]!).find((t) => !["architect", "by", "n"].includes(t) && !(t in SAMPLE.art));
        return bad !== undefined ? `There is no {${bad}}` : p.split("{").length !== p.split("}").length ? "A { has no } after it" : null;
      };
      const fill = (p: string, n: number) => p.replace(/\{([^}]*)\}/g, (_, t: string) => (t === "n" ? String(n).padStart(2, "0") : (SAMPLE[domain][t === "architect" || t === "by" ? "artist" : t] ?? ""))).replaceAll("/", "\\");
      const [folderProblem, fileProblem] = [problem(folder), problem(file)];
      return rec("nameExample", { domain, folder, file }, () => ({
        folder: folderProblem ? null : fill(folder, 1),
        folderProblem,
        files: fileProblem ? [] : [1, 2].map((n) => `${fill(file, n)}${n > 1 && !file.includes("{n}") ? ` ${n}` : ""}.jpg`),
        fileProblem,
      }));
    },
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
        { fileName: "library-20261130-090000.000-launch.db", path: "C:\\Users\\you\\AppData\\Roaming\\Plinth\\backups\\library-20261130-090000.000-launch.db", reason: "launch", createdAt: "2026-11-30T09:00:00.000Z", bytes: 2_400_000 },
        { fileName: "library-20261129-180000.000-bulk.db", path: "C:\\Users\\you\\AppData\\Roaming\\Plinth\\backups\\library-20261129-180000.000-bulk.db", reason: "bulk", createdAt: "2026-11-29T18:00:00.000Z", bytes: 2_350_000 },
      ]),
    createBackup: () => rec("createBackup", null, () => ({ fileName: "library-now-manual.db", path: "library-now-manual.db", reason: "manual", createdAt: new Date().toISOString(), bytes: 2_400_000 })),
    integrityCheck: () => rec("integrityCheck", null, () => null),
    restoreBackup: ({ fileName }) => rec("restoreBackup", fileName, () => null),
    cacheInfo: () => rec("cacheInfo", null, () => ({ bytes: 182_000_000, entries: 1240, limitGb: c.settings.cacheLimitGb ?? 5, folder: "C:\\Users\\you\\AppData\\Local\\Plinth\\cache" })),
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
