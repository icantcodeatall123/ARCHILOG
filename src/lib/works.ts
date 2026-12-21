// A work is what an image shows: a building, or something that is not one. The backend keeps the
// kind as a lowercase word (archilog_core::model::work_kind); any word is allowed.
import type { CreditRole, CreditView, ProjectInfo, ProjectInput, ProjectStatus } from "@/ipc/types";
import { strings } from "@/strings";

/** The kinds offered first, in this order. */
export const WORK_KINDS = Object.keys(strings.works.kinds);

/** A kind as it is stored: lowercase, single spaces. */
export const foldKind = (kind: string) => kind.trim().split(/\s+/).join(" ").toLowerCase();

/** A kind for display: the known ones by name, any other with a capital. */
export function kindLabel(kind: string): string {
  return strings.works.kinds[kind] ?? kind.replace(/^./, (c) => c.toUpperCase());
}

const OPENED = new Set(["building", "interior", "landscape", "pavilion", "folly", "monument", "infrastructure"]);
const MADE = new Set(["installation", "sculpture", "furniture", "object"]);

/** What a work's year is called: a building opened, a sculpture was made, any other kind has a year. */
export function yearLabel(kind: string): string {
  const k = foldKind(kind);
  return OPENED.has(k) ? strings.info.opened : MADE.has(k) ? strings.info.made : strings.info.year;
}

/**
 * A kind from what Wikidata says a work is ("art museum", "sculpture", "suspension bridge"):
 * the first rule that matches, else a building.
 */
export function kindFromTypes(types: string[]): string {
  const t = types.join(" | ").toLowerCase();
  const rules: [RegExp, string][] = [
    [/sculpture|statue|public art|artwork/, "sculpture"],
    [/installation/, "installation"],
    [/pavilion/, "pavilion"],
    [/folly/, "folly"],
    [/monument|memorial|obelisk/, "monument"],
    [/bridge|\bdam\b|tunnel|viaduct|aqueduct/, "infrastructure"],
    [/\bpark\b|garden|landscape/, "landscape"],
    [/chair|furniture|\blamp\b/, "furniture"],
  ];
  return rules.find(([re]) => re.test(t))?.[1] ?? "building";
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
    ...patch,
  };
}

/**
 * One line of facts under a work's name, the same wherever one is shown: kind / year / place.
 * The place is written by the caller's usePlaceText, so it reads "City, State" like every other.
 */
export function workFacts(p: ProjectInfo, place: (city?: string | null, region?: string | null, country?: string | null) => string): string {
  return [p.officialName, kindLabel(p.kind), p.yearEnd ?? p.yearStart, place(p.city, p.region, p.country)].filter(Boolean).join(" / ");
}

/** The group key of images of no named work, grouped by work (D-154), as the store sends it. */
export const ANONYMOUS_GROUP = "\u0001anonymous";

/** A work group's name as shown: the work's name, Elements, or Not ingressed. */
export function groupName(label: string): string {
  return label === ANONYMOUS_GROUP ? strings.grid.elementImages : label || strings.grid.noBuilding;
}
