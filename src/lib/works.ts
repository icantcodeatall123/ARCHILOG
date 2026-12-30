// A work is what an image shows: a building, or something that is not one. The backend keeps the
// kind as a lowercase word (archilog_core::model::work_kind); any word is allowed.
import type { CreditRole, CreditView, Domain, ProjectInfo, ProjectInput, ProjectStatus } from "@/ipc/types";
import { strings } from "@/strings";

/** The kinds offered first, in this order, for each half of the library (D-168). */
export const WORK_KINDS: Record<Domain, string[]> = {
  architecture: Object.keys(strings.works.kinds),
  art: Object.keys(strings.works.artKinds),
};

/** What a new work is until it is said (archilog_core::model::work_kind_in). */
export const DEFAULT_KIND: Record<Domain, string> = { architecture: "building", art: "artwork" };

/** A kind for a work moved to the other half: kept when that half has it, else that half's default. */
export const kindIn = (domain: Domain, kind: string): string => {
  const other: Domain = domain === "art" ? "architecture" : "art";
  return WORK_KINDS[other].includes(kind) && !WORK_KINDS[domain].includes(kind) ? DEFAULT_KIND[domain] : kind;
};

/** A kind as it is stored: lowercase, single spaces. */
export const foldKind = (kind: string) => kind.trim().split(/\s+/).join(" ").toLowerCase();

/** A kind for display: the known ones by name, any other with a capital. */
export function kindLabel(kind: string): string {
  return strings.works.kinds[kind] ?? strings.works.artKinds[kind] ?? kind.replace(/^./, (c) => c.toUpperCase());
}

const OPENED = new Set(["building", "interior", "landscape", "pavilion", "folly", "monument", "infrastructure"]);
const MADE = new Set(["furniture", "object", ...WORK_KINDS.art]);

/** What a work's year is called: a building opened, a sculpture was made, any other kind has a year. */
export function yearLabel(kind: string): string {
  const k = foldKind(kind);
  return OPENED.has(k) ? strings.info.opened : MADE.has(k) ? strings.info.made : strings.info.year;
}

const ART_TYPES: [RegExp, string][] = [
  [/\bpainting|fresco|altarpiece|triptych|diptych/, "painting"],
  [/\bprint\b|etching|engraving|lithograph|woodcut|screenprint|poster/, "print"],
  [/photograph/, "photograph"],
  [/drawing|sketch/, "drawing"],
  [/mural/, "mural"],
  [/tapestry|textile|quilt/, "textile"],
  [/ceramic|pottery|\bvase\b/, "ceramic"],
];

/** Whether Wikidata says a work is art and nothing but art ("painting", not "sculpture"). */
export const isArtType = (types: string[]): boolean => {
  const t = types.join(" | ").toLowerCase();
  return ART_TYPES.some(([re]) => re.test(t));
};

/**
 * A kind from what Wikidata says a work is ("art museum", "sculpture", "suspension bridge"):
 * the first rule that matches, else a building, or an artwork among art.
 */
export function kindFromTypes(types: string[], domain: Domain = "architecture"): string {
  const t = types.join(" | ").toLowerCase();
  const rules: [RegExp, string][] = [
    ...(domain === "art" ? ART_TYPES : []),
    [/sculpture|statue|public art|artwork/, "sculpture"],
    [/installation/, "installation"],
    [/pavilion/, "pavilion"],
    [/folly/, "folly"],
    [/monument|memorial|obelisk/, "monument"],
    [/bridge|\bdam\b|tunnel|viaduct|aqueduct/, "infrastructure"],
    [/\bpark\b|garden|landscape/, "landscape"],
    [/chair|furniture|\blamp\b/, "furniture"],
  ];
  return kindIn(domain, rules.find(([re]) => re.test(t))?.[1] ?? DEFAULT_KIND[domain]);
}

/** Who a work is by: its architects, artists, and designers (CreditRole::AUTHORS). */
export const AUTHOR_ROLES: CreditRole[] = ["architect", "artist", "designer", "design_architect", "associate_architect", "project_architect", "landscape_architect", "interior_designer"];
const AUTHORS = new Set<string>(AUTHOR_ROLES);
export const isAuthor = (role: string) => AUTHORS.has(role);

/** The role a new credit starts with: a sculpture is by an artist, a building by an architect. */
export function defaultRole(kind: string): CreditRole {
  switch (kind) {
    case "building":
    case "pavilion":
    case "folly":
    case "infrastructure":
      return "architect";
    case "landscape":
      return "landscape_architect";
    case "interior":
      return "interior_designer";
    case "furniture":
    case "object":
      return "designer";
    default:
      return "artist";
  }
}

/** The people a work is by, each once, leads first. */
export function authors(credits: CreditView[]): CreditView[] {
  const by = credits.filter((c) => isAuthor(c.role));
  return by.filter((c, i) => by.findIndex((x) => x.personId === c.personId) === i);
}

/** The full input for updateProject (it replaces every field), with some fields changed. */
export function workInput(p: ProjectInfo, patch: Partial<ProjectInput> = {}): ProjectInput {
  return {
    // A nickname is the name shown; the full name is the official one (D-153).
    name: p.officialName ?? p.name,
    nickname: p.officialName ? p.name : null,
    kind: p.kind,
    aliases: p.aliases,
    yearStart: p.yearStart ?? null,
    yearEnd: p.yearEnd ?? null,
    status: (p.status ?? null) as ProjectStatus | null,
    city: p.city ?? null,
    region: p.region ?? null,
    country: p.country ?? null,
    address: p.address ?? null,
    lat: p.lat ?? null,
    lon: p.lon ?? null,
    website: p.website ?? null,
    note: p.note ?? null,
    domain: p.domain,
    medium: p.medium ?? "",
    dimensions: p.dimensions ?? "",
    heldAt: p.heldAt ?? "",
    ...patch,
  };
}

type PlaceText = (city?: string | null, region?: string | null, country?: string | null) => string;

/** Where a work is: for art, who holds it when that is known. */
export const workPlace = (p: ProjectInfo, place: PlaceText): string => (p.domain === "art" && p.heldAt ? p.heldAt : place(p.city, p.region, p.country));

/**
 * One line of facts under a work's name, the same wherever one is shown: kind / year / place.
 * Art gives its medium for the kind and its museum for the place, as a label does (D-168).
 * The place is written by the caller's usePlaceText, so it reads "City, State" like every other.
 */
export function workFacts(p: ProjectInfo, place: PlaceText): string {
  return [p.officialName, (p.domain === "art" && p.medium) || kindLabel(p.kind), p.yearEnd ?? p.yearStart, workPlace(p, place)].filter(Boolean).join(" / ");
}

/** The group key of images of no named work, grouped by work (D-154), as the store sends it. */
export const ANONYMOUS_GROUP = "\u0001anonymous";

/** A work group's name as shown: the work's name, Elements, or Not ingressed. */
export function groupName(label: string): string {
  return label === ANONYMOUS_GROUP ? strings.grid.elementImages : label || strings.grid.noBuilding;
}
