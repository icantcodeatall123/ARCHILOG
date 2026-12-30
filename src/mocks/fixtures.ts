// Browser-mode fixture library. Images live in public/fixtures (scripts/make-fixtures.mjs).
import manifest from "../../public/fixtures/manifest.json";
import type { Domain, DrawingScale, IdentificationInfo } from "@/ipc/types";
import type { Rect } from "@/lib/snipFrame";

export type MockTag = {
  id: string;
  facetKey: string;
  parentId: string | null;
  name: string;
  color: string | null;
  aliases: string[];
};

export type MockRegion = {
  id: string;
  assetId: string;
  rect: { x: number; y: number; w: number; h: number };
  tagIds: string[];
  label: string | null;
  note: string | null;
  zIndex: number;
  version: number;
  needsReview: boolean;
};

export type MockAsset = {
  id: string;
  file: string;
  fileName: string;
  folder: string;
  width: number;
  height: number;
  projectId: string | null;
  tagIds: string[];
  favorite: boolean;
  /** Of no named work (D-154). */
  anonymous?: boolean;
  title: string | null;
  note: string | null;
  addedAt: string;
  photographerId: string | null;
  /** Other image credits (drawing author, source). */
  credits?: { personId: string; role: string }[];
  status: string;
  /** The scale it is measured with (D-142). */
  scale?: DrawingScale | null;
  /** Architecture when absent (D-168). */
  domain?: Domain;
  /** The piece in the photo (D-169), and whether it was framed by hand. */
  crop?: Rect | null;
  cropByHand?: boolean;
  identification?: IdentificationInfo | null;
};

export type MockPerson = {
  id: string;
  name: string;
  sortName: string;
  kind: "person" | "firm";
  birthYear: number | null;
  deathYear: number | null;
  country: string | null;
  professions: string[];
  /** For a firm: the ids of its people. */
  memberIds?: string[];
};

export type MockProject = {
  id: string;
  name: string;
  /** What the work is; a building when absent. */
  kind?: string;
  yearEnd: number | null;
  city: string | null;
  /** A US state, or a region elsewhere. */
  region?: string | null;
  country: string | null;
  status: string | null;
  /** The image chosen to stand for the work (D-144). */
  heroAssetId?: string | null;
  /** Prominent architecture (D-151). */
  prominent?: boolean;
  /** The full name, when `name` is a nickname (D-153). */
  officialName?: string | null;
  lat?: number | null;
  lon?: number | null;
  /** Architecture when absent (D-168). */
  domain?: Domain;
  medium?: string | null;
  dimensions?: string | null;
  heldAt?: string | null;
  architectIds: string[];
  /** The full team in order; when absent, the architects alone. */
  credits?: { personId: string; role: string }[];
  tagIds: string[];
};

export type MockCollection = {
  id: string;
  name: string;
  kind: "manual" | "smart";
  query: string | null;
  note: string | null;
  updatedAt: string;
  items: { id: string; assetId: string | null; regionId: string | null; note: string | null }[];
};

export type MockDb = {
  facets: { id: string; key: string; name: string; hierarchical: boolean; appliesTo: string; showInIndex: boolean; sortOrder: number }[];
  tags: MockTag[];
  people: MockPerson[];
  projects: MockProject[];
  assets: MockAsset[];
  regions: MockRegion[];
  collections: MockCollection[];
  starterCatalog: string;
};

const FACETS: MockDb["facets"] = [
  { id: "f-elements", key: "elements", name: "Elements", hierarchical: true, appliesTo: "any", showInIndex: true, sortOrder: 10 },
  { id: "f-materiality", key: "materiality", name: "Materiality", hierarchical: true, appliesTo: "any", showInIndex: true, sortOrder: 50 },
  { id: "f-types", key: "types", name: "Types", hierarchical: true, appliesTo: "any", showInIndex: true, sortOrder: 60 },
  { id: "f-spaces", key: "spaces", name: "Spaces", hierarchical: true, appliesTo: "any", showInIndex: true, sortOrder: 70 },
  { id: "f-media", key: "media", name: "Drawings and media", hierarchical: true, appliesTo: "asset", showInIndex: true, sortOrder: 80 },
  { id: "f-medium", key: "medium", name: "Medium", hierarchical: true, appliesTo: "any", showInIndex: true, sortOrder: 82 },
  { id: "f-subjects", key: "subjects", name: "Subject", hierarchical: true, appliesTo: "any", showInIndex: true, sortOrder: 84 },
  { id: "f-movements", key: "movements", name: "Movements", hierarchical: true, appliesTo: "any", showInIndex: true, sortOrder: 86 },
  { id: "f-styles", key: "styles", name: "Styles", hierarchical: false, appliesTo: "any", showInIndex: true, sortOrder: 90 },
  { id: "f-ideas", key: "ideas", name: "Ideas", hierarchical: false, appliesTo: "any", showInIndex: true, sortOrder: 100 },
  { id: "f-colors", key: "colors", name: "Color", hierarchical: false, appliesTo: "any", showInIndex: true, sortOrder: 105 },
  { id: "f-locations", key: "locations", name: "Locations", hierarchical: true, appliesTo: "asset", showInIndex: false, sortOrder: 110 },
];

const slug = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** A tag, or a tag with tags under it. Ids are `t-<facet>-<group>-<name>` however deep, like seed keys. */
type MockNode = string | [string, MockNode[]];

function tree(facetKey: string, groups: [string, string | null, MockNode[]][]): MockTag[] {
  const out: MockTag[] = [];
  for (const [group, color, children] of groups) {
    const gid = `t-${facetKey}-${slug(group)}`;
    out.push({ id: gid, facetKey, parentId: null, name: group, color, aliases: [] });
    const add = (nodes: MockNode[], parentId: string) => {
      for (const n of nodes) {
        const [name, kids] = typeof n === "string" ? [n, []] : n;
        const id = `${gid}-${slug(name)}`;
        out.push({ id, facetKey, parentId, name, color, aliases: [] });
        add(kids, id);
      }
    };
    add(children, gid);
  }
  return out;
}
function flat(facetKey: string, names: string[]): MockTag[] {
  return names.map((n) => ({ id: `t-${facetKey}-${slug(n)}`, facetKey, parentId: null, name: n, color: null, aliases: [] }));
}

const TAGS: MockTag[] = [
  ...tree("elements", [
    ["Structure", "structure", ["Beam", "Column", "Cantilever", "Truss", "Vault"]],
    ["Roof", "roof", ["Flat roof", ["Roof edge", ["Eave"]], "Skylight"]],
    ["Envelope and facade", "envelope", ["Curtain wall"]],
    ["Openings", "openings", [["Window", ["Ribbon window"]], "Door", ["Entrance", ["Threshold"]]]],
    ["Circulation", "circulation", [["Stair", ["Indoor stair", "Tread"]], ["Railing", ["Handrail"]], "Ramp"]],
    ["Interior", "interior", ["Ceiling", "Fireplace", "Built-in furniture"]],
    ["Light and climate", "light", [["Sun shading", ["Louvers", "Brise-soleil"]]]],
  ]),
  ...tree("materiality", [
    ["Concrete", null, ["Exposed concrete", "Board-formed concrete"]],
    ["Masonry and earth", null, ["Stone", "Brick"]],
    ["Timber", null, ["Wood", "Glulam"]],
    ["Metal", null, ["Steel", "Copper"]],
    ["Glass and plastics", null, [["Glass", ["Channel glass"]]]],
  ]),
  ...tree("types", [
    ["Residential", null, [["House", ["Villa"]]]],
    ["Culture", null, ["Museum", "Library"]],
    ["Civic and religious", null, ["Church", "Chapel"]],
    ["Health and sport", null, ["Bath and spa"]],
    ["Education and research", null, ["Research center"]],
    ["Transportation", null, ["Airport", "Train station", "Metro station", "Bus station", "Port", "Bridge"]],
    ["Signs and billboards", null, [["Sign", ["Storefront sign", "Roadside sign"]], "Billboard"]],
  ]),
  ...tree("spaces", [["Public", null, ["Lobby", "Reading room", "Worship space"]]]),
  ...tree("media", [
    ["Photograph", null, ["Exterior photo", "Interior photo", "Detail photo"]],
    ["Drawing", null, [["Plan", ["Site plan"]], "Section", "Axonometric"]],
  ]),
  ...flat("styles", ["Modernism", "Brutalism", "Minimalism", "Critical Regionalism"]),
  ...flat("ideas", ["Light and shadow", "Tectonics", "Indoor-outdoor", "Repetition"]),
  // Set by hand (D-146), as in seed/taxonomy.toml.
  ...flat("colors", ["Red", "Orange", "Yellow", "Green", "Blue", "Purple", "Pink", "Brown", "Black", "Gray", "White"]),
];

export const T = (facet: string, ...path: string[]) => `t-${facet}-${path.map(slug).join("-")}`;

const PEOPLE: MockPerson[] = [
  { id: "p-zumthor", name: "Peter Zumthor", sortName: "Zumthor, Peter", kind: "person", birthYear: 1943, deathYear: null, country: "Switzerland", professions: ["architect"] },
  { id: "p-corbusier", name: "Le Corbusier", sortName: "Le Corbusier", kind: "person", birthYear: 1887, deathYear: 1965, country: "France", professions: ["architect"] },
  { id: "p-kahn", name: "Louis Kahn", sortName: "Kahn, Louis", kind: "person", birthYear: 1901, deathYear: 1974, country: "United States", professions: ["architect"] },
  { id: "p-ando", name: "Tadao Ando", sortName: "Ando, Tadao", kind: "person", birthYear: 1941, deathYear: null, country: "Japan", professions: ["architect"] },
  { id: "p-ito", name: "Toyo Ito", sortName: "Ito, Toyo", kind: "person", birthYear: 1941, deathYear: null, country: "Japan", professions: ["architect"] },
  { id: "p-komendant", name: "August Komendant", sortName: "Komendant, August", kind: "person", birthYear: 1906, deathYear: 1992, country: "Estonia", professions: [] },
  { id: "p-barragan", name: "Luis Barragán", sortName: "Barragán, Luis", kind: "person", birthYear: 1902, deathYear: 1988, country: "Mexico", professions: ["architect"] },
  { id: "p-salk", name: "Jonas Salk", sortName: "Salk, Jonas", kind: "person", birthYear: 1914, deathYear: 1995, country: "United States", professions: [] },
  { id: "p-binet", name: "Hélène Binet", sortName: "Binet, Hélène", kind: "person", birthYear: null, deathYear: null, country: "United Kingdom", professions: ["photographer"] },
];

const PROJECTS: MockProject[] = [
  { id: "b-vals", name: "Therme Vals", yearEnd: 1996, city: "Vals", country: "Switzerland", status: "built", lat: 46.6178, lon: 9.1791, architectIds: ["p-zumthor"], tagIds: [T("types", "Health and sport", "Bath and spa"), T("materiality", "Masonry and earth", "Stone"), T("styles", "Minimalism")] },
  { id: "b-kolumba", name: "Kolumba", yearEnd: 2007, city: "Köln", country: "Germany", status: "built", lat: 50.9386, lon: 6.9551, architectIds: ["p-zumthor"], tagIds: [T("types", "Culture", "Museum"), T("materiality", "Masonry and earth", "Brick")] },
  { id: "b-savoye", name: "Villa Savoye", yearEnd: 1931, city: "Poissy", country: "France", status: "built", lat: 48.9244, lon: 2.0283, architectIds: ["p-corbusier"], tagIds: [T("types", "Residential", "Villa"), T("styles", "Modernism")] },
  { id: "b-salk", name: "Salk Institute", yearEnd: 1965, city: "La Jolla", region: "California", country: "United States", status: "built", lat: 32.8874, lon: -117.2459, architectIds: ["p-kahn"], credits: [{ personId: "p-kahn", role: "architect" }, { personId: "p-komendant", role: "structural_engineer" }, { personId: "p-barragan", role: "collaborator" }, { personId: "p-salk", role: "client" }], tagIds: [T("types", "Education and research", "Research center"), T("materiality", "Concrete", "Exposed concrete"), T("styles", "Brutalism")] },
  { id: "b-light", name: "Church of the Light", yearEnd: 1989, city: "Ibaraki", country: "Japan", status: "built", lat: 34.8269, lon: 135.5515, architectIds: ["p-ando"], tagIds: [T("types", "Civic and religious", "Church"), T("materiality", "Concrete", "Exposed concrete"), T("ideas", "Light and shadow")] },
  { id: "b-sendai", name: "Sendai Mediatheque", yearEnd: 2001, city: "Sendai", country: "Japan", status: "built", architectIds: ["p-ito"], tagIds: [T("types", "Culture", "Library"), T("materiality", "Metal", "Steel")] },
];

// Art (D-168), for browser mode and the tests that ask for it.
const ART_TAGS: MockTag[] = [
  ...tree("medium", [
    ["Painting", null, ["Oil", "Acrylic", "Watercolor"]],
    ["Print", null, ["Etching", "Lithograph"]],
    ["Sculpture", null, ["Bronze", "Marble"]],
  ]),
  ...tree("subjects", [
    ["People", null, ["Portrait", "Figure"]],
    ["Places", null, ["Landscape", "Cityscape"]],
    ["Abstract and pattern", null, ["Abstract"]],
  ]),
  ...tree("movements", [
    ["1800 to 1900", null, ["Post-Impressionism", "Impressionism"]],
    ["1900 to 1945", null, ["Neoplasticism", "Cubism"]],
  ]),
];
const ARTISTS: MockPerson[] = [
  { id: "p-gogh", name: "Vincent van Gogh", sortName: "Gogh, Vincent van", kind: "person", birthYear: 1853, deathYear: 1890, country: "Netherlands", professions: ["artist"] },
  { id: "p-mondrian", name: "Piet Mondrian", sortName: "Mondrian, Piet", kind: "person", birthYear: 1872, deathYear: 1944, country: "Netherlands", professions: ["artist"] },
  { id: "p-brancusi", name: "Constantin Brâncuși", sortName: "Brâncuși, Constantin", kind: "person", birthYear: 1876, deathYear: 1957, country: "Romania", professions: ["artist"] },
];
const artist = (id: string) => ({ architectIds: [id], credits: [{ personId: id, role: "artist" }] });
const ART_WORKS: MockProject[] = [
  { id: "w-night", name: "The Starry Night", kind: "painting", domain: "art", yearEnd: 1889, medium: "Oil on canvas", dimensions: "29 x 36 1/4 in", heldAt: "Museum of Modern Art", city: "New York", region: "New York", country: "United States", status: null, prominent: true, ...artist("p-gogh"), tagIds: [T("medium", "Painting", "Oil"), T("subjects", "Places", "Landscape"), T("movements", "1800 to 1900", "Post-Impressionism")] },
  { id: "w-red", name: "Composition with Red, Blue and Yellow", kind: "painting", domain: "art", yearEnd: 1930, medium: "Oil on canvas", dimensions: "18 1/8 x 18 1/8 in", heldAt: "Kunsthaus Zürich", city: "Zürich", country: "Switzerland", status: null, ...artist("p-mondrian"), tagIds: [T("medium", "Painting", "Oil"), T("subjects", "Abstract and pattern", "Abstract"), T("movements", "1900 to 1945", "Neoplasticism")] },
  { id: "w-bird", name: "Bird in Space", kind: "sculpture", domain: "art", yearEnd: 1928, medium: "Bronze", dimensions: null, heldAt: "Museum of Modern Art", city: "New York", region: "New York", country: "United States", status: null, ...artist("p-brancusi"), tagIds: [T("medium", "Sculpture", "Bronze"), T("subjects", "Abstract and pattern", "Abstract")] },
];
/** The work each art fixture shows, in the order of the manifest; null is one nobody has named yet. */
const ART_CYCLE = ["w-night", "w-red", null, "w-red", "w-bird", null, null, null];

type ManifestEntry = { file: string; kind: string; width: number; height: number; art?: boolean; piece?: Rect | null };

const PROJECT_CYCLE = ["b-vals", "b-kolumba", "b-savoye", "b-salk", "b-light", "b-sendai"];

function boxesFor(kind: string, assetId: string, i: number): MockRegion[] {
  const mk = (n: number, rect: MockRegion["rect"], tagIds: string[], label: string | null = null): MockRegion => ({
    id: `r-${i + 1}-${n}`,
    assetId,
    rect,
    tagIds,
    label,
    note: null,
    zIndex: n,
    version: 1,
    needsReview: false,
  });
  switch (kind) {
    case "frame":
      return [
        mk(1, { x: 0.05, y: 0.17, w: 0.93, h: 0.09 }, [T("elements", "Structure", "Beam")]),
        mk(2, { x: 0.11, y: 0.25, w: 0.05, h: 0.53 }, [T("elements", "Structure", "Column")]),
        mk(3, { x: 0.41, y: 0.47, w: 0.14, h: 0.32 }, [T("elements", "Openings", "Door"), T("elements", "Openings", "Threshold")], "entry"),
        mk(4, { x: 0.85, y: 0.15, w: 0.14, h: 0.12 }, [T("elements", "Structure", "Cantilever")]),
      ];
    case "stair":
      return [
        mk(1, { x: 0.14, y: 0.18, w: 0.76, h: 0.6 }, [T("elements", "Circulation", "Indoor stair")]),
        mk(2, { x: 0.11, y: 0.13, w: 0.8, h: 0.05 }, [T("elements", "Circulation", "Handrail")]),
      ];
    case "facade":
      return [mk(1, { x: 0.12, y: 0.15, w: 0.11, h: 0.11 }, [T("elements", "Openings", "Window")])];
    case "vault":
      return [mk(1, { x: 0, y: 0, w: 1, h: 0.42 }, [T("elements", "Structure", "Vault")])];
    default:
      return [];
  }
}

export function createFixtureDb({ art = false }: { art?: boolean } = {}): MockDb {
  const assets: MockAsset[] = [];
  const regions: MockRegion[] = [];
  const all = manifest as ManifestEntry[];
  all.filter((m) => !m.art).forEach((m, i) => {
    const id = `a-${String(i + 1).padStart(2, "0")}`;
    const projectId = i % 7 === 6 ? null : (PROJECT_CYCLE[i % PROJECT_CYCLE.length] ?? null);
    const project = PROJECTS.find((p) => p.id === projectId);
    const folder = project ? `${project.name}` : "Unsorted";
    const tagIds: string[] = [];
    if (m.kind === "plan") tagIds.push(T("media", "Drawing", "Plan"));
    else tagIds.push(m.kind === "stair" ? T("media", "Photograph", "Interior photo") : T("media", "Photograph", "Exterior photo"));
    if (i % 7 === 6) tagIds.length = 0;
    assets.push({
      id,
      file: `/fixtures/${m.file}`,
      fileName: `${m.kind}-${i + 1}.jpg`,
      folder: `Refs\\${folder}`,
      width: m.width,
      height: m.height,
      projectId,
      tagIds,
      favorite: i % 5 === 0,
      title: null,
      note: null,
      addedAt: new Date(Date.UTC(2026, 10, 1, 12, 0, 0) - i * 3_600_000).toISOString(),
      photographerId: i % 4 === 0 ? "p-binet" : null,
      status: i === 9 ? "missing" : "ok",
    });
    if (i % 7 !== 6) regions.push(...boxesFor(m.kind, id, i));
  });
  if (art) {
    all.filter((m) => m.art).forEach((m, i) => {
      assets.push({
        id: `art-${i + 1}`,
        file: `/fixtures/${m.file}`,
        fileName: `IMG_${4021 + i}.JPG`,
        folder: "Refs\\Art",
        width: m.width,
        height: m.height,
        projectId: ART_CYCLE[i] ?? null,
        tagIds: [],
        favorite: false,
        title: null,
        note: null,
        addedAt: new Date(Date.UTC(2026, 10, 2, 12, 0, 0) - i * 3_600_000).toISOString(),
        photographerId: null,
        status: "ok",
        domain: "art",
        crop: m.piece ?? null,
      });
    });
  }
  return {
    facets: FACETS.filter((f) => art || !["medium", "subjects", "movements"].includes(f.key)).map((f) => ({ ...f })),
    tags: [...TAGS, ...(art ? ART_TAGS : [])].map((t) => ({ ...t, aliases: [...t.aliases] })),
    people: [...PEOPLE, ...(art ? ARTISTS : [])].map((p) => ({ ...p })),
    projects: [...PROJECTS, ...(art ? ART_WORKS : [])].map((p) => ({ ...p, architectIds: [...p.architectIds], tagIds: [...p.tagIds] })),
    assets,
    regions,
    collections: [
      { id: "c-stairs", name: "Stairs", kind: "manual", query: null, note: null, updatedAt: "2026-01-10T10:00:00Z", items: [{ id: "ci-1", assetId: "a-02", regionId: null, note: null }] },
      { id: "c-beams", name: "Exposed beams", kind: "smart", query: 'element:"Beam"', note: "Every beam, as snips.", updatedAt: "2026-01-12T10:00:00Z", items: [] },
    ],
    starterCatalog: "loaded",
  };
}
