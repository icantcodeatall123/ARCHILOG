// In-memory stand-in for the Rust backend, for browser mode and UI tests. It follows the same
// rules as the store (inheritance, hierarchy, snips) in a simplified form; the real logic lives in Rust.
import { contextFrame, type Rect } from "@/lib/snipFrame";
import { isAuthor } from "@/lib/works";
import type {
  EditState,
  LibraryStats,
  AppError,
  CardView,
  ChangeSet,
  CollectionInfo,
  CollectionView,
  DuplicateGroup,
  Command,
  CommandResult,
  Domain,
  ClaudeState,
  FacetCounts,
  FacetInfo,
  FacetValueCount,
  Identification,
  PersonInfo,
  ProjectInfo,
  RegionView,
  SearchRequest,
  SearchResult,
  TagInfo,
  TagRef,
  UndoResult,
  UndoState,
  ViewerItem,
} from "@/ipc/types";
import type { MockAsset, MockDb, MockRegion } from "./fixtures";

export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ø/gi, "o")
    .replace(/æ/gi, "ae")
    .toLowerCase()
    .trim();

/** A kind of work as it is stored: lowercase, single spaces; a building when empty. */
const workKind = (kind: string | null | undefined) => (kind ?? "").trim().split(/\s+/).join(" ").toLowerCase().slice(0, 40) || "building";
/** The query fields that mean the same thing. */
const FIELD_ALIASES: Record<string, string> = { museums: "museum", artist: "architect", artists: "architect", designer: "architect", by: "architect", architects: "architect", work: "building", works: "building", buildings: "building", project: "building", kinds: "kind" };

const FIELD_FACETS: Record<string, string> = {
  element: "elements", elements: "elements", material: "materiality", materials: "materiality", materiality: "materiality",
  type: "types", types: "types", space: "spaces", spaces: "spaces", media: "media", drawing: "media", style: "styles",
  styles: "styles", idea: "ideas", ideas: "ideas", location: "locations",
  color: "colors", colors: "colors", colour: "colors", colours: "colors",
  medium: "medium", mediums: "medium", subject: "subjects", subjects: "subjects", movement: "movements", movements: "movements",
};
/** The facets that belong to one half of the library (D-168). */
const FACET_DOMAIN: Record<string, Domain> = {
  elements: "architecture", materiality: "architecture", types: "architecture", spaces: "architecture", media: "architecture",
  medium: "art", subjects: "art", movements: "art", museums: "art",
};
const domainOf = (x: { domain?: Domain } | null | undefined): Domain => x?.domain ?? "architecture";
/** A filed answer whose work was taken off again is a suggestion once more, as in the store. */
const identifyStatus = (a: MockAsset) => (a.identification?.status === "applied" && !a.projectId ? "review" : (a.identification?.status ?? null));
const SAMPLE_ANSWER: Identification = {
  work: {
    domain: "art", title: "Water Lilies", creators: [{ name: "Claude Monet", role: "artist" }], kind: "painting", yearStart: null, yearEnd: 1906,
    medium: "Oil on canvas", dimensions: "89.9 × 94.1 cm", heldAt: "Art Institute of Chicago", city: "Chicago", region: "Illinois", country: "United States", tags: ["Oil", "Landscape"],
  },
  piece: null, confidence: "likely", reason: "The pond without a horizon and the signature at the lower right match the 1906 canvas.",
};
/** A number for a frame, as Rust makes one: another frame never has the same picture (D-169). */
const frameVersion = (r: Rect | null | undefined) => {
  if (!r) return null;
  let h = 7;
  for (const v of [r.x, r.y, r.w, r.h]) h = (h * 31 + Math.round(v * 1e6)) % 4_294_967_291;
  return h;
};
/** The shape an image is shown in: its piece when it has one, or the whole photo. */
const shownAspect = (a: MockAsset) => (a.crop ? (a.crop.w * a.width) / (a.crop.h * a.height) : a.width / a.height);

type Clause = { negated: boolean; field: string | null; values: string[]; start: number; end: number };

function appError(e: AppError): never {
  throw e;
}

export function parseQuery(text: string): Clause[] {
  const out: Clause[] = [];
  const re = /(-?)(?:([A-Za-z][\w-]*):)?("([^"]*)"(?:[,+](?:"[^"]*"|[^\s,+"]+))*|[^\s,+"]+(?:[,+](?:"[^"]*"|[^\s,+"]+))*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const named = m[2]?.toLowerCase() ?? null;
    const field = named ? (FIELD_ALIASES[named] ?? named) : null;
    const raw = m[3] ?? "";
    // `+` joins groups that must all match; `,` joins alternatives inside a group.
    const pieces = (s: string, sep: string) => {
      const out: string[] = [];
      let cur = "";
      let quoted = false;
      for (const ch of s) {
        if (ch === '"') quoted = !quoted;
        if (ch === sep && !quoted) {
          out.push(cur);
          cur = "";
        } else cur += ch;
      }
      return [...out, cur].filter(Boolean);
    };
    const groups = field ? pieces(raw, "+").map((g) => pieces(g, ",").map((v) => v.replace(/^"|"$/g, ""))) : [[raw.replace(/^"|"$/g, "")]];
    if (field && !(field in FIELD_FACETS) && !["tag", "architect", "building", "kind", "museum", "photographer", "city", "state", "region", "country", "area", "year", "decade", "is", "has", "folder", "collection", "orientation", "status", "needs"].includes(field)) {
      const start = m.index + (m[1] ? 1 : 0);
      appError({ kind: "query", message: `Unknown field \`${field}\``, start, end: start + field.length });
    }
    for (const values of groups) out.push({ negated: m[1] === "-", field, values, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

export class MockEngine {
  db: MockDb;
  private undoStack: { label: string; before: string; after: string }[] = [];
  private redoStack: { label: string; before: string; after: string }[] = [];
  private seq = 1000;

  constructor(db: MockDb) {
    this.db = db;
  }

  private descendants(ids: string[]): Set<string> {
    const out = new Set(ids);
    let grew = true;
    while (grew) {
      grew = false;
      for (const t of this.db.tags) {
        if (t.parentId && out.has(t.parentId) && !out.has(t.id)) {
          out.add(t.id);
          grew = true;
        }
      }
    }
    return out;
  }

  private tagIdsFor(facet: string | null, value: string): string[] {
    const v = fold(value);
    const exact = this.db.tags.filter(
      (t) => (!facet || t.facetKey === facet) && (fold(t.name) === v || t.id === value || t.aliases.some((a) => fold(a) === v)),
    );
    if (exact.length) return exact.map((t) => t.id);
    const singular = v.endsWith("s") ? v.slice(0, -1) : v;
    const plural = this.db.tags.filter((t) => (!facet || t.facetKey === facet) && fold(t.name) === singular);
    if (plural.length) return plural.map((t) => t.id);
    return this.db.tags.filter((t) => (!facet || t.facetKey === facet) && fold(t.name).startsWith(v)).map((t) => t.id);
  }

  private project(id: string | null) {
    return id ? this.db.projects.find((p) => p.id === id) ?? null : null;
  }

  private imageTags(a: MockAsset): Set<string> {
    const s = new Set(a.tagIds);
    for (const t of this.project(a.projectId)?.tagIds ?? []) s.add(t);
    return s;
  }

  private boxTags(a: MockAsset): Set<string> {
    const s = new Set<string>();
    for (const r of this.db.regions) if (r.assetId === a.id) for (const t of r.tagIds) s.add(t);
    return s;
  }

  private text(a: MockAsset): string {
    const p = this.project(a.projectId);
    const tags = [...this.imageTags(a), ...this.boxTags(a)]
      .map((id) => this.db.tags.find((t) => t.id === id)?.name ?? "")
      .join(" ");
    const people = p?.architectIds.map((id) => this.db.people.find((x) => x.id === id)?.name ?? "").join(" ") ?? "";
    const labels = this.db.regions.filter((r) => r.assetId === a.id).map((r) => `${r.label ?? ""} ${r.note ?? ""}`).join(" ");
    return fold(`${a.fileName} ${a.folder} ${a.title ?? ""} ${a.note ?? ""} ${p?.name ?? ""} ${p?.city ?? ""} ${p?.country ?? ""} ${people} ${tags} ${labels}`);
  }

  /** scope: "image" (via boxes or not) or a region. */
  private matches(a: MockAsset, c: Clause, scope: { viaBoxes: boolean } | { region: MockRegion }): boolean {
    const field = c.field;
    const p = this.project(a.projectId);
    let ok: boolean;
    if (!field) {
      const words = fold(c.values[0] ?? "").split(/\s+/).filter(Boolean);
      const t = this.text(a);
      ok = words.every((w) => t.split(/[^\p{L}\p{N}]+/u).some((x) => x.startsWith(w)));
    } else if (field in FIELD_FACETS || field === "tag") {
      const facet = field === "tag" ? null : (FIELD_FACETS[field] ?? null);
      const ids = this.descendants(c.values.flatMap((v) => this.tagIdsFor(facet, v)));
      const pool = new Set(this.imageTags(a));
      if ("region" in scope) for (const t of scope.region.tagIds) pool.add(t);
      else if (scope.viaBoxes || c.negated) for (const t of this.boxTags(a)) pool.add(t);
      ok = [...ids].some((id) => pool.has(id));
    } else if (field === "architect") {
      ok = !!p && p.architectIds.some((id) => c.values.some((v) => fold(this.db.people.find((x) => x.id === id)?.name ?? "").includes(fold(v))));
    } else if (field === "photographer") {
      const name = this.db.people.find((x) => x.id === a.photographerId)?.name ?? "";
      ok = !!a.photographerId && c.values.some((v) => fold(name).includes(fold(v)));
    } else if (field === "building") {
      ok = !!p && c.values.some((v) => fold(p.name).startsWith(fold(v)) || p.id === v);
    } else if (field === "kind") {
      ok = !!p && c.values.some((v) => workKind(p.kind) === workKind(v));
    } else if (field === "museum") {
      ok = !!p?.heldAt && c.values.some((v) => fold(p.heldAt ?? "").startsWith(fold(v)));
    } else if (field === "city") {
      ok = !!p?.city && c.values.some((v) => fold(p.city ?? "").startsWith(fold(v)));
    } else if (field === "state" || field === "region") {
      ok = !!p?.region && c.values.some((v) => fold(p.region ?? "").startsWith(fold(v)));
    } else if (field === "country") {
      ok = !!p?.country && c.values.some((v) => fold(p.country ?? "").startsWith(fold(v)));
    } else if (field === "area") {
      const [south, west, north, east] = (c.values[0] ?? "").split(/\s+/).map(Number) as [number, number, number, number];
      const lat = p?.lat ?? null;
      const lon = p?.lon ?? null;
      ok = lat != null && lon != null && lat >= south && lat <= north && (west <= east ? lon >= west && lon <= east : lon >= west || lon <= east);
    } else if (field === "year") {
      const [from, to] = (c.values[0] ?? "").split("..");
      const y = p?.yearEnd ?? null;
      ok = y !== null && (!from || y >= Number(from)) && (to === undefined ? y === Number(from) : !to || y <= Number(to));
    } else if (field === "decade") {
      const y = p?.yearEnd ?? null;
      ok = y !== null && c.values.some((v) => Math.floor(y / 10) * 10 === Number(v.replace(/s$/, "")));
    } else if (field === "is") {
      const v = c.values[0];
      ok =
        v === "favorite" ? a.favorite
        : v === "prominent" || v === "famous" ? !!p?.prominent
        : v === "art" || v === "architecture" ? domainOf(a) === v
        : v === "element" || v === "anonymous" ? !!a.anonymous
        : v === "untagged" ? identifyStatus(a) === "review" || !a.projectId && (a.tagIds.length === 0 || (!!a.anonymous && !this.elementTag(a.tagIds)))
        : v === "missing" ? a.status === "missing"
        : v === "suggested" ? identifyStatus(a) === "review"
        : v === "identified" ? identifyStatus(a) === "applied"
        : false;
    } else if (field === "has") {
      const v = c.values[0];
      ok = v === "boxes" || v === "snips" ? this.db.regions.some((r) => r.assetId === a.id) : v === "building" ? !!a.projectId : v === "tags" ? a.tagIds.length > 0 : false;
    } else if (field === "orientation") {
      const ar = shownAspect(a);
      const cls = ar >= 2 ? "panorama" : Math.abs(ar - 1) <= 0.05 ? "square" : ar > 1 ? "landscape" : "portrait";
      ok = c.values.includes(cls);
    } else if (field === "collection") {
      ok = this.db.collections.some(
        (col) => c.values.some((v) => fold(col.name).startsWith(fold(v))) && col.items.some((i) => i.assetId === a.id || this.db.regions.find((r) => r.id === i.regionId)?.assetId === a.id),
      );
    } else if (field === "folder") {
      ok = c.values.some((v) => fold(a.folder).includes(fold(v).replace(/^.*refs\\?/, "")));
    } else if (field === "status") {
      ok = !!p?.status && c.values.includes(p.status);
    } else {
      ok = false;
    }
    return c.negated ? !ok : ok;
  }

  search(req: SearchRequest): SearchResult {
    const clauses = parseQuery(req.query);
    const mode = req.mode ?? "snipsAndImages";
    const positiveTagClauses = clauses.filter((c) => !c.negated && c.field && (c.field in FIELD_FACETS || c.field === "tag"));
    const snipsActive = mode !== "fullImages" && positiveTagClauses.length > 0;
    const items: { kind: "a" | "r"; id: string; assetId: string; aspect: number; sortKey: string }[] = [];
    const sorted = this.scoped(req.domain).sort((x, y) => (req.sort === "fileName" ? x.fileName.localeCompare(y.fileName) : y.addedAt.localeCompare(x.addedAt)));
    const padding = req.padding ?? 0;
    for (const a of sorted) {
      if (!(snipsActive && mode === "snipsOnly") && (mode !== "details" || a.anonymous) && clauses.every((c) => this.matches(a, c, { viaBoxes: !snipsActive }))) {
        items.push({ kind: "a", id: a.id, assetId: a.id, aspect: shownAspect(a), sortKey: a.addedAt });
      }
      if (snipsActive) {
        for (const r of this.db.regions.filter((x) => x.assetId === a.id).sort((x, y) => x.zIndex - y.zIndex)) {
          const drives = positiveTagClauses.some((c) => {
            const facet = c.field === "tag" ? null : (FIELD_FACETS[c.field ?? ""] ?? null);
            const ids = this.descendants(c.values.flatMap((v) => this.tagIdsFor(facet, v)));
            return r.tagIds.some((t) => ids.has(t));
          });
          if (drives && clauses.every((c) => this.matches(a, c, { region: r }))) {
            const f = contextFrame(r.rect, padding, a.width, a.height);
            items.push({ kind: "r", id: r.id, assetId: a.id, aspect: (f.w * a.width) / (f.h * a.height), sortKey: a.addedAt });
          }
        }
      }
    }
    // Grouped by work: a work's items stay together, and the works follow the sort (the work whose
    // first item comes first leads). Items with no work are one group, placed the same way.
    const groups: SearchResult["groups"] = [];
    if (req.group === "building" || req.group === "element") {
      // An element group is the tag right under its group (Window for a bay window), as in Rust.
      const elementOf = (tagIds: string[]) => {
        for (const id of tagIds) {
          let t = this.db.tags.find((x) => x.id === id);
          if (!t || t.facetKey !== "elements") continue;
          while (t.parentId && this.db.tags.find((x) => x.id === t!.parentId)?.parentId) t = this.db.tags.find((x) => x.id === t!.parentId)!;
          return t.name;
        }
        return "";
      };
      const runs = new Map<string, typeof items>();
      for (const it of items) {
        let label: string;
        if (req.group === "element") {
          const tags = it.kind === "r" ? (this.db.regions.find((r) => r.id === it.id)?.tagIds ?? []) : (this.db.assets.find((a) => a.id === it.assetId)?.tagIds ?? []);
          label = elementOf(tags);
        } else {
          const a = this.db.assets.find((x) => x.id === it.assetId);
          label = this.db.projects.find((p) => p.id === a?.projectId)?.name ?? (a?.anonymous ? "\u0001anonymous" : "");
        }
        runs.set(label, [...(runs.get(label) ?? []), it]);
      }
      items.length = 0;
      const order = [...runs.keys()];
      if (req.group === "element") order.sort((x, y) => (x === "" ? 1 : y === "" ? -1 : x.localeCompare(y)));
      for (const label of order) {
        const run = runs.get(label)!;
        // A work's title image leads its group, as in Rust (D-144).
        const hero = req.group === "building" ? this.db.projects.find((p) => p.name === label)?.heroAssetId : null;
        if (hero) run.sort((x, y) => Number(y.kind === "a" && y.assetId === hero) - Number(x.kind === "a" && x.assetId === hero));
        groups.push({ label, start: items.length, count: run.length, anonymous: label === "\u0001anonymous" });
        items.push(...run);
      }
    }
    return {
      kinds: items.map((i) => i.kind).join(""),
      ids: items.map((i) => i.id),
      assetIds: items.map((i) => i.assetId),
      aspects: items.map((i) => Math.max(0.05, Math.min(20, i.aspect))),
      groups,
      imageCount: items.filter((i) => i.kind === "a").length,
      snipCount: items.filter((i) => i.kind === "r").length,
      snipsActive,
    };
  }

  /** The images in one half of the library, or in both. */
  private scoped(domain: Domain | null | undefined): MockAsset[] {
    return this.db.assets.filter((a) => !domain || domainOf(a) === domain);
  }

  private resultAssets(query: string, domain?: Domain | null): MockAsset[] {
    const clauses = parseQuery(query);
    return this.scoped(domain).filter((a) => clauses.every((c) => this.matches(a, c, { viaBoxes: true })));
  }

  private counts(assets: MockAsset[], allValues: boolean): FacetCounts[] {
    const out: FacetCounts[] = [];
    for (const f of this.db.facets) {
      const values: FacetValueCount[] = [];
      for (const t of this.db.tags.filter((x) => x.facetKey === f.key)) {
        const ids = this.descendants([t.id]);
        const count = assets.filter((a) => [...this.imageTags(a), ...this.boxTags(a)].some((x) => ids.has(x))).length;
        if (count > 0 || allValues) values.push({ id: t.id, label: t.name, clause: `${fieldFor(f.key)}:${quote(t.name)}`, count, parentId: t.parentId });
      }
      out.push(finish(f.key, f.name, values, allValues));
    }
    const ent = (key: string, name: string, field: string, rows: { id: string; label: string; count: number }[]) =>
      out.push(finish(key, name, rows.filter((r) => allValues || r.count > 0).map((r) => ({ id: r.id, label: r.label, clause: `${field}:${quote(r.label)}`, count: r.count, parentId: null })), allValues));
    ent("architects", "Architects and artists", "architect", this.db.people.filter((p) => p.professions.includes("architect") || this.db.projects.some((w) => w.architectIds.includes(p.id))).map((p) => ({ id: p.id, label: p.name, count: assets.filter((a) => this.project(a.projectId)?.architectIds.includes(p.id)).length })));
    const museums = [...new Set(this.db.projects.flatMap((p) => (p.heldAt ? [p.heldAt] : [])))].sort();
    ent("museums", "Museums", "museum", museums.map((m) => ({ id: m, label: m, count: assets.filter((a) => this.project(a.projectId)?.heldAt === m).length })));
    ent("photographers", "Photographers", "photographer", this.db.people.filter((p) => p.professions.includes("photographer")).map((p) => ({ id: p.id, label: p.name, count: assets.filter((a) => a.photographerId === p.id).length })));
    ent("buildings", "Works", "building", this.db.projects.map((p) => ({ id: p.id, label: p.name, count: assets.filter((a) => a.projectId === p.id).length })));
    ent(
      "kinds",
      "Kind of work",
      "kind",
      [...new Set(this.db.projects.map((p) => workKind(p.kind)))].sort().map((k) => ({ id: k, label: k.replace(/^./, (ch) => ch.toUpperCase()), count: assets.filter((a) => workKind(this.project(a.projectId)?.kind) === k && !!a.projectId).length })),
    );
    const cities = new Map<string, number>();
    const countries = new Map<string, number>();
    for (const p of this.db.projects) {
      const n = assets.filter((a) => a.projectId === p.id).length;
      if (p.city) cities.set(p.city, (cities.get(p.city) ?? 0) + n);
      if (p.country) countries.set(p.country, (countries.get(p.country) ?? 0) + n);
    }
    ent("cities", "Cities", "city", [...cities].map(([label, count]) => ({ id: label, label, count })));
    ent("countries", "Countries", "country", [...countries].map(([label, count]) => ({ id: label, label, count })));
    // Places: country › state › city, as the backend builds it.
    const places = new Map<string, { id: string; label: string; clause: string; count: number; parentId: string | null }>();
    const add = (id: string, label: string, clause: string, parentId: string | null, n: number) => {
      const cur = places.get(id);
      if (cur) cur.count += n;
      else places.set(id, { id, label, clause, count: n, parentId });
    };
    for (const p of this.db.projects) {
      if (!p.country) continue;
      const n = assets.filter((a) => a.projectId === p.id).length;
      const cid = `country:${fold(p.country)}`;
      add(cid, p.country, `country:${quote(p.country)}`, null, n);
      let parent = cid;
      let within = `country:${quote(p.country)}`;
      if (p.region) {
        parent = `state:${fold(p.country)}/${fold(p.region)}`;
        within = `state:${quote(p.region)}`;
        add(parent, p.region, within, cid, n);
      }
      if (p.city) add(`city:${parent}/${fold(p.city)}`, p.city, `city:${quote(p.city)} ${within}`, parent, n);
    }
    out.push(finish("places", "Places", [...places.values()].filter((v) => allValues || v.count > 0), true));
    const decades = new Map<number, number>();
    for (const p of this.db.projects) {
      if (p.yearEnd == null) continue;
      const d = Math.floor(p.yearEnd / 10) * 10;
      decades.set(d, (decades.get(d) ?? 0) + assets.filter((a) => a.projectId === p.id).length);
    }
    out.push(finish("decade", "Decade", [...decades].sort((a, b) => a[0] - b[0]).map(([d, count]) => ({ id: String(d), label: `${d}s`, clause: `decade:${d}s`, count, parentId: null })), true));
    ent("collections", "Collections", "collection", this.db.collections.map((c) => ({ id: c.id, label: c.name, count: c.items.length })));
    return out;
  }

  facetCounts(query: string, domain?: Domain | null): FacetCounts[] {
    return this.counts(this.resultAssets(query, domain), false);
  }

  indexCounts(domain?: Domain | null): FacetCounts[] {
    const all = this.counts(this.scoped(domain), true);
    if (!domain) return all.filter((f) => f.key !== "museums" || f.totalValues > 0);
    return all
      .filter((f) => f.totalValues > 0 || (FACET_DOMAIN[f.key] ?? domain) === domain)
      .map((f) => {
        const tags = this.db.facets.some((x) => x.key === f.key);
        const values = tags && (FACET_DOMAIN[f.key] ?? domain) === domain ? f.values : f.values.filter((v) => v.count > 0);
        return { ...f, values, name: f.key === "architects" ? (domain === "art" ? "Artists" : "Architects") : f.name };
      });
  }

  /** Coverage and capture years (fixture photos get a spread of years by position). */
  libraryStats(domain?: Domain | null): LibraryStats {
    const assets = this.scoped(domain);
    const ids = new Set(assets.map((a) => a.id));
    const regions = this.db.regions.filter((r) => ids.has(r.assetId));
    const boxed = new Set(regions.map((r) => r.assetId));
    const tagged = new Set(regions.filter((r) => r.tagIds.length > 0).map((r) => r.assetId));
    const years = new Map<number, number>();
    assets.forEach((_a, i) => {
      if (i % 3 === 2) return;
      const y = 2014 + ((i * 7) % 12);
      years.set(y, (years.get(y) ?? 0) + 1);
    });
    return {
      images: assets.length,
      snips: regions.length,
      tagged: assets.filter((a) => a.tagIds.length > 0 || tagged.has(a.id)).length,
      withBuilding: assets.filter((a) => a.projectId).length,
      withBoxes: assets.filter((a) => boxed.has(a.id)).length,
      favorites: assets.filter((a) => a.favorite).length,
      takenByYear: [...years].sort((a, b) => a[0] - b[0]).map(([year, count]) => ({ year, count })),
    };
  }

  /** Media × building type pairs with images ("Plans of museums"). */
  indexCombinations(domain?: Domain | null): FacetValueCount[] {
    const leaves = (facetKey: string) => this.db.tags.filter((t) => t.facetKey === facetKey && t.parentId);
    const out: FacetValueCount[] = [];
    for (const m of leaves("media")) {
      if (this.resultAssets(`media:${quote(m.name)}`, domain).length === 0) continue;
      for (const t of leaves("types")) {
        const n = this.resultAssets(`media:${quote(m.name)} type:${quote(t.name)}`, domain).length;
        if (n > 0) out.push({ id: `${m.id}+${t.id}`, label: `${pluralEn(m.name)} of ${pluralEn(t.name).toLowerCase()}`, clause: `media:${quote(m.name)} type:${quote(t.name)}`, count: n, parentId: null });
      }
    }
    return out.sort((a, b) => a.label.localeCompare(b.label));
  }

  private collectionInfo(c: MockDb["collections"][number]): CollectionInfo {
    const first = c.items[0];
    const region = first?.regionId ? this.db.regions.find((r) => r.id === first.regionId) : undefined;
    const assetId = first?.assetId ?? region?.assetId ?? null;
    return {
      id: c.id, name: c.name, kind: c.kind, query: c.query, note: c.note, itemCount: c.items.length, updatedAt: c.updatedAt,
      cover: assetId ? { assetId, contentHash: `mock${assetId}`, regionId: region?.id ?? null, regionVersion: region?.version ?? null, cropVersion: region ? null : frameVersion(this.db.assets.find((a) => a.id === assetId)?.crop ?? null) } : null,
    };
  }

  collections(): CollectionInfo[] {
    return this.db.collections.map((c) => this.collectionInfo(c)).sort((a, b) => a.name.localeCompare(b.name));
  }

  collection(id: string, padding: number): CollectionView {
    const c = this.db.collections.find((x) => x.id === id) ?? appError({ kind: "notFound", entity: "collection", id });
    const result: SearchResult = { kinds: "", ids: [], assetIds: [], aspects: [], groups: [], imageCount: 0, snipCount: 0, snipsActive: false };
    const itemIds: string[] = [];
    const notes: (string | null)[] = [];
    for (const it of c.items) {
      const region = it.regionId ? this.db.regions.find((r) => r.id === it.regionId) : undefined;
      const a = this.db.assets.find((x) => x.id === (region ? region.assetId : it.assetId));
      if (!a) continue;
      if (region) {
        const f = contextFrame(region.rect, padding, a.width, a.height);
        const w = f.w * a.width;
        const h = f.h * a.height;
        result.kinds += "r";
        result.ids.push(region.id);
        result.aspects.push(w / Math.max(1, h));
        result.snipCount++;
      } else {
        result.kinds += "a";
        result.ids.push(a.id);
        result.aspects.push(shownAspect(a));
        result.imageCount++;
      }
      result.assetIds.push(a.id);
      itemIds.push(it.id);
      notes.push(it.note);
    }
    return { info: this.collectionInfo(c), result, itemIds, notes };
  }

  /** Browse mode has no hashes: fixture images that share a picture count as near duplicates. */
  duplicates(): DuplicateGroup[] {
    const byFile = new Map<string, MockAsset[]>();
    for (const a of this.db.assets) byFile.set(a.file, [...(byFile.get(a.file) ?? []), a]);
    const member = (a: MockAsset, distance: number, copies = 1) => ({
      assetId: a.id, contentHash: `mock${a.id}`, width: a.width, height: a.height, distance,
      files: Array.from({ length: copies }, (_, i) => ({ fileId: `${a.id}-f${i}`, path: `D:\\Architecture\\${i ? "Copies\\" : ""}${a.folder}\\${a.fileName}`, status: "ok" })),
    });
    const out: DuplicateGroup[] = [];
    const first = this.db.assets[2];
    if (first) out.push({ kind: "exact", members: [member(first, 0, 2)] });
    for (const group of byFile.values()) if (group.length > 1) out.push({ kind: "near", members: group.map((a, i) => member(a, i === 0 ? 0 : 3)) });
    return out;
  }

  private tagRef(id: string, source: TagRef["source"] = null): TagRef | null {
    const t = this.db.tags.find((x) => x.id === id);
    if (!t) return null;
    const f = this.db.facets.find((x) => x.key === t.facetKey);
    return { id: t.id, name: t.name, facetKey: t.facetKey, facetName: f?.name ?? t.facetKey, color: this.colorOf(t.id), source, origin: source ? null : "manual" };
  }

  private colorOf(tagId: string): string | null {
    let t = this.db.tags.find((x) => x.id === tagId);
    while (t) {
      if (t.color) return t.color;
      t = t.parentId ? this.db.tags.find((x) => x.id === t?.parentId) : undefined;
    }
    return null;
  }

  projectInfo(id: string): ProjectInfo {
    const p = this.db.projects.find((x) => x.id === id) ?? appError({ kind: "notFound", entity: "work", id });
    return {
      id: p.id, name: p.name, domain: domainOf(p), medium: p.medium ?? null, dimensions: p.dimensions ?? null, heldAt: p.heldAt ?? null, kind: workKind(p.kind), aliases: [], yearStart: null, yearEnd: p.yearEnd, status: p.status, city: p.city, region: p.region ?? null,
      country: p.country, address: null, lat: p.lat ?? null, lon: p.lon ?? null, website: null, note: null, heroAssetId: p.heroAssetId ?? null, officialName: p.officialName ?? null, prominent: p.prominent ?? false, isStarter: false,
      credits: (p.credits ?? p.architectIds.map((pid) => ({ personId: pid, role: "architect" }))).map((c) => ({ personId: c.personId, name: this.db.people.find((x) => x.id === c.personId)?.name ?? "", role: c.role })),
      tags: p.tagIds.map((t) => this.tagRef(t)).filter((t): t is TagRef => !!t),
      assetCount: this.db.assets.filter((a) => a.projectId === p.id).length,
    };
  }

  cards(kinds: string, ids: string[]): CardView[] {
    const out: CardView[] = [];
    ids.forEach((id, i) => {
      const region = kinds[i] === "r" ? this.db.regions.find((r) => r.id === id) : undefined;
      const a = this.db.assets.find((x) => x.id === (region ? region.assetId : id));
      if (!a) return;
      const p = this.project(a.projectId);
      const arch = p?.architectIds[0] ? this.db.people.find((x) => x.id === p.architectIds[0]) : undefined;
      const el = region?.tagIds.map((t) => this.db.tags.find((x) => x.id === t)).find((t) => t?.facetKey === "elements");
      out.push({
        id, kind: region ? "r" : "a", domain: domainOf(a), crop: a.crop ? { ...a.crop } : null, cropVersion: frameVersion(a.crop), assetId: a.id, regionId: region?.id ?? null, fileName: a.fileName, folder: a.folder,
        title: a.title, width: a.width, height: a.height, favorite: a.favorite,
        boxCount: this.db.regions.filter((r) => r.assetId === a.id).length, status: a.status,
        building: p ? { id: p.id, name: p.name } : null, prominent: p?.prominent ?? false, anonymous: !!a.anonymous, architect: arch ? { id: arch.id, name: arch.name } : null,
        city: p?.city ?? null, region: p?.region ?? null, country: p?.country ?? null, subjects: region ? this.subjectsOf(region.tagIds, region.label) : this.subjectsOf(a.tagIds), element: region ? (el?.name ?? region.label ?? null) : a.anonymous ? (this.elementTag(a.tagIds)?.name ?? null) : null, elementColor: el ? this.colorOf(el.id) : null,
        rect: region ? { ...region.rect } : null, regionVersion: region?.version ?? null, contentHash: `mock${a.id}`,
      });
    });
    return out;
  }

  private elementTag(tagIds: string[]) {
    return tagIds.map((id) => this.db.tags.find((t) => t.id === id)).find((t) => t?.facetKey === "elements");
  }

  /** Up to two tags that name a picture: from the first facet that has any (elements first), parents left out when a child is there. */
  private subjectsOf(tagIds: string[], label?: string | null): string[] {
    const tags = tagIds.map((id) => this.db.tags.find((t) => t.id === id)).filter((t): t is NonNullable<typeof t> => !!t && t.facetKey !== "colors");
    const leaves = tags.filter((t) => !tags.some((c) => c.parentId === t.id)).sort((a, b) => Number(a.facetKey !== "elements") - Number(b.facetKey !== "elements") || a.name.localeCompare(b.name));
    const first = leaves[0];
    if (!first) return label ? [label] : [];
    return leaves.filter((t) => t.facetKey === first.facetKey).slice(0, 2).map((t) => t.name);
  }

  viewerItem(assetId: string): ViewerItem {
    const a = this.db.assets.find((x) => x.id === assetId) ?? appError({ kind: "notFound", entity: "image", id: assetId });
    const p = this.project(a.projectId);
    const regions: RegionView[] = this.db.regions
      .filter((r) => r.assetId === a.id)
      .sort((x, y) => x.zIndex - y.zIndex)
      .map((r) => {
        const tags = r.tagIds.map((t) => this.tagRef(t)).filter((t): t is TagRef => !!t);
        return { id: r.id, rect: { ...r.rect }, label: r.label, note: r.note, zIndex: r.zIndex, version: r.version, needsReview: r.needsReview, tags, color: tags.find((t) => t.facetKey === "elements")?.color ?? null };
      });
    return {
      id: a.id, contentHash: `mock${a.id}`, domain: domainOf(a), crop: a.crop ? { ...a.crop } : null, cropVersion: frameVersion(a.crop), cropByHand: !!a.cropByHand,
      identification: a.identification ? { ...a.identification, status: identifyStatus(a) ?? "" } : null, width: a.width, height: a.height, orientation: 1, format: "png", takenAt: null,
      camera: null, lens: null, gpsLat: null, gpsLon: null, title: a.title, note: a.note, favorite: a.favorite, anonymous: !!a.anonymous, sourceUrl: null,
      sourceNote: null, licenseNote: null, needsReview: false, addedAt: a.addedAt, fileName: a.fileName, subjects: this.subjectsOf(a.tagIds),
      locations: [{ fileId: `f-${a.id}`, rootId: "root-1", rootLabel: "Refs", rootStatus: "online", path: `D:\\${a.folder}\\${a.fileName}`, relPath: `${a.folder.replace(/^Refs\\/, "")}\\${a.fileName}`, size: 245_000, status: a.status, isPrimary: true }],
      buildings: p ? [this.projectInfo(p.id)] : [],
      credits: this.assetCredits(a).map((c) => ({ ...c, name: this.db.people.find((x) => x.id === c.personId)?.name ?? "" })),
      directTags: a.tagIds.map((t) => this.tagRef(t)).filter((t): t is TagRef => !!t),
      inheritedTags: (p?.tagIds ?? []).filter((t) => !a.tagIds.includes(t)).map((t) => this.tagRef(t, { kind: "building", id: p?.id ?? "", name: p?.name ?? "" })).filter((t): t is TagRef => !!t),
      regions,
      collections: this.db.collections.filter((c) => c.items.some((i) => i.assetId === a.id)).map((c) => ({ id: c.id, name: c.name })),
      drawingScale: a.scale ?? null,
    };
  }

  /** An image's credits: its photographer, then any others. */
  private assetCredits(a: MockDb["assets"][number]): { personId: string; role: string }[] {
    return [...(a.photographerId ? [{ personId: a.photographerId, role: "photographer" }] : []), ...(a.credits ?? [])];
  }

  /** What a set of images carries, with how many of them carry each thing (the edit panel). */
  editState(assetIds: string[]): EditState {
    const assets = [...new Set(assetIds)].map((id) => this.db.assets.find((a) => a.id === id)).filter((a): a is MockDb["assets"][number] => !!a);
    const works = new Map<string, number>();
    const tags = new Map<string, number>();
    const credits = new Map<string, { personId: string; role: string; count: number }>();
    for (const a of assets) {
      if (a.projectId) works.set(a.projectId, (works.get(a.projectId) ?? 0) + 1);
      for (const t of a.tagIds) tags.set(t, (tags.get(t) ?? 0) + 1);
      for (const c of this.assetCredits(a)) {
        const k = `${c.personId}:${c.role}`;
        credits.set(k, { ...c, count: (credits.get(k)?.count ?? 0) + 1 });
      }
    }
    const inSet = new Set(assets.map((a) => a.id));
    return {
      total: assets.length,
      anonymous: assets.filter((a) => a.anonymous).length,
      art: assets.filter((a) => domainOf(a) === "art").length,
      works: [...works].map(([id, count]) => ({ work: this.projectInfo(id), count })).sort((x, y) => y.count - x.count),
      tags: [...tags].flatMap(([id, count]) => {
        const tag = this.tagRef(id);
        return tag ? [{ tag, count }] : [];
      }),
      credits: [...credits.values()].map((c) => ({ ...c, name: this.db.people.find((x) => x.id === c.personId)?.name ?? "" })),
      collections: this.db.collections.flatMap((c) => {
        const items = c.items.filter((i) => i.assetId && inSet.has(i.assetId));
        return items.length ? [{ id: c.id, name: c.name, count: items.length, itemIds: items.map((i) => i.id) }] : [];
      }),
    };
  }

  facets(): FacetInfo[] {
    return this.db.facets.map((f) => ({ id: f.id, key: f.key, name: f.name, sortOrder: f.sortOrder, isSystem: true, hierarchical: f.hierarchical, appliesTo: f.appliesTo, showInIndex: f.showInIndex, color: null }));
  }

  tags(facetId: string | null): TagInfo[] {
    const facetKey = facetId ? this.db.facets.find((f) => f.id === facetId)?.key : null;
    return this.db.tags
      .filter((t) => !facetKey || t.facetKey === facetKey)
      .map((t, i) => ({
        id: t.id, facetId: this.db.facets.find((f) => f.key === t.facetKey)?.id ?? "", facetKey: t.facetKey, parentId: t.parentId,
        name: t.name, slug: t.name.toLowerCase(), aliases: t.aliases, description: null, color: this.colorOf(t.id), seedKey: null,
        isSystem: true, hidden: false, sortOrder: i,
      }));
  }

  people(): PersonInfo[] {
    const ref = (id: string) => ({ id, name: this.db.people.find((x) => x.id === id)?.name ?? id });
    return this.db.people.map(({ memberIds, ...p }) => ({
      ...p,
      website: null,
      note: null,
      aliases: [],
      isStarter: false,
      members: (memberIds ?? []).map(ref),
      firms: this.db.people.filter((f) => f.memberIds?.includes(p.id)).map((f) => ref(f.id)),
    }));
  }

  projects(): ProjectInfo[] {
    return this.db.projects.map((p) => this.projectInfo(p.id));
  }

  /** A work and its images are in one half of the library (D-168). */
  private setWorkDomain(id: string, domain: Domain) {
    const p = this.project(id);
    if (!p) return;
    if (domainOf(p) !== domain && ["building", "artwork"].includes(workKind(p.kind))) p.kind = domain === "art" ? "artwork" : "building";
    p.domain = domain;
    for (const a of this.db.assets) if (a.projectId === id) a.domain = domain;
  }

  private personNamed(name: string, role: string): string {
    const known = this.db.people.find((p) => fold(p.name) === fold(name));
    if (known) return known.id;
    const id = this.nextId("p");
    this.db.people.push({ id, name, sortName: name, kind: "person", birthYear: null, deathYear: null, country: null, professions: [role] });
    return id;
  }

  private applyIdentification(a: MockAsset, found: Extract<Command, { type: "applyIdentification" }>["found"]) {
    const w = found.work;
    if (w) {
      let p = this.db.projects.find((x) => domainOf(x) === w.domain && fold(x.name) === fold(w.title));
      if (!p) {
        const credits = (w.creators ?? []).map((c) => ({ personId: this.personNamed(c.name, c.role), role: c.role as string }));
        p = {
          id: this.nextId("b"), name: w.title, domain: w.domain, kind: workKind(w.kind || (w.domain === "art" ? "artwork" : "building")), yearEnd: w.yearEnd ?? null,
          medium: w.medium ?? null, dimensions: w.dimensions ?? null, heldAt: w.heldAt ?? null, city: w.city ?? null, region: w.region ?? null, country: w.country ?? null,
          status: null, credits, architectIds: credits.filter((c) => isAuthor(c.role)).map((c) => c.personId), tagIds: [],
        };
        this.db.projects.push(p);
      }
      a.projectId = p.id;
      a.anonymous = false;
      a.domain = w.domain;
      for (const name of w.tags ?? []) {
        const tag = this.db.tags.find((t) => fold(t.name) === fold(name));
        if (tag && !p.tagIds.includes(tag.id)) p.tagIds.push(tag.id);
      }
    }
    if (found.piece && !a.cropByHand) a.crop = finiteRect(found.piece);
  }

  /** Browser mode has no Claude: every photo is taken for the same famous painting. */
  identify(assetIds: string[], byKey = true) {
    const now = new Date().toISOString();
    for (const a of this.db.assets.filter((x) => assetIds.includes(x.id))) {
      a.identification = { assetId: a.id, status: "review", source: "api", found: SAMPLE_ANSWER, error: null, model: "claude-opus-5-6", requestedAt: now, finishedAt: now };
      // Without a key it waits until the user asks in their Claude app.
      if (!byKey) Object.assign(a.identification, { status: "waiting", source: null, found: null, model: null, finishedAt: null });
    }
  }

  identifyCounts(): ClaudeState["counts"] {
    const n = (status: string) => this.db.assets.filter((a) => identifyStatus(a) === status).length;
    return { waiting: n("waiting") + n("running"), review: n("review"), applied: n("applied"), unknown: n("unknown"), failed: n("failed") };
  }

  answerIdentification(assetId: string, use: boolean): CommandResult | null {
    const a = this.db.assets.find((x) => x.id === assetId);
    const info = a?.identification;
    if (!a || !info?.found) appError({ kind: "notFound", entity: "suggestion", id: assetId });
    const applied = identifyStatus(a) === "applied";
    const r = use ? this.execute({ type: "applyIdentification", assetId, found: { ...info.found, piece: null } }) : applied ? this.execute({ type: "rejectIdentification", assetId }) : null;
    // Undo puts back a copy of the images, so the mark goes on the image as it is now.
    this.db.assets.find((x) => x.id === assetId)!.identification = { ...info, status: use ? "applied" : "dismissed" };
    return r;
  }

  private nextId(prefix: string) {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  undoState(): UndoState {
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoLabel: this.undoStack.at(-1)?.label ?? null,
      redoLabel: this.redoStack.at(-1)?.label ?? null,
    };
  }

  execute(cmd: Command): CommandResult {
    const before = JSON.stringify(this.db);
    const created: string[] = [];
    const changes: ChangeSet = { entities: [] };
    const touch = (kind: ChangeSet["entities"][number]["kind"], id?: string) => {
      let e = changes.entities.find((x) => x.kind === kind);
      if (!e) changes.entities.push((e = { kind, ids: [] }));
      if (id && !e.ids.includes(id)) e.ids.push(id);
    };
    const asset = (id: string) => this.db.assets.find((a) => a.id === id) ?? appError({ kind: "notFound", entity: "image", id });
    const region = (id: string) => this.db.regions.find((r) => r.id === id) ?? appError({ kind: "notFound", entity: "box", id });
    let label: string;
    let destructive = false;
    switch (cmd.type) {
      case "addTags":
      case "removeTags": {
        label = cmd.type === "addTags" ? "Add tags" : "Remove tags";
        for (const t of cmd.targets) {
          const list = t.kind === "asset" ? asset(t.id).tagIds : t.kind === "region" ? region(t.id).tagIds : (this.db.projects.find((p) => p.id === t.id)?.tagIds ?? []);
          for (const tag of cmd.tagIds) {
            const i = list.indexOf(tag);
            if (cmd.type === "addTags" && i < 0) list.push(tag);
            if (cmd.type === "removeTags" && i >= 0) list.splice(i, 1);
          }
          touch(t.kind === "project" ? "project" : t.kind, t.id);
        }
        touch("tag");
        break;
      }
      case "setDrawingScale": {
        label = cmd.scale ? "Set scale" : "Remove scale";
        const a = asset(cmd.assetId);
        if (cmd.scale && !((cmd.scale.px ?? 0) > 0 && (cmd.scale.meters ?? 0) > 0)) appError({ kind: "invalid", message: "A scale needs a length above zero" });
        a.scale = cmd.scale ?? null;
        touch("asset", a.id);
        break;
      }
      case "setFavorite":
        label = cmd.favorite ? "Favorite" : "Unfavorite";
        for (const id of cmd.assetIds) {
          asset(id).favorite = cmd.favorite;
          touch("asset", id);
        }
        break;
      case "setDomain":
        label = cmd.domain === "art" ? "Move to art" : "Move to architecture";
        for (const id of cmd.assetIds) {
          const a = asset(id);
          a.domain = cmd.domain;
          if (a.projectId) this.setWorkDomain(a.projectId, cmd.domain);
          touch("asset", id);
        }
        touch("project");
        break;
      case "setCrop": {
        label = cmd.frames.every((f) => !f.rect) ? "Show the whole photo" : "Crop to the piece";
        for (const f of cmd.frames) {
          const a = asset(f.assetId);
          a.crop = f.rect ? finiteRect(f.rect) : null;
          a.cropByHand = cmd.byHand;
          touch("asset", a.id);
        }
        break;
      }
      case "applyIdentification":
        label = "Set work";
        this.applyIdentification(asset(cmd.assetId), cmd.found);
        touch("asset", cmd.assetId);
        touch("project");
        touch("person");
        touch("tag");
        break;
      case "rejectIdentification":
        label = "Not this work";
        asset(cmd.assetId).projectId = null;
        touch("asset", cmd.assetId);
        touch("project");
        break;
      case "setBuilding":
        label = "Set work";
        for (const id of cmd.assetIds) {
          asset(id).projectId = cmd.projectId ?? null;
          if (cmd.projectId) {
            asset(id).anonymous = false;
            asset(id).domain = domainOf(this.project(cmd.projectId));
          }
          touch("asset", id);
        }
        touch("project");
        break;
      case "setAnonymous":
        label = cmd.anonymous ? "Set as element" : "Unset element";
        for (const id of cmd.assetIds) {
          if (cmd.anonymous) asset(id).projectId = null;
          asset(id).anonymous = cmd.anonymous;
          if (cmd.tagId && !asset(id).tagIds.includes(cmd.tagId)) asset(id).tagIds.push(cmd.tagId);
          touch("asset", id);
        }
        touch("project");
        break;
      case "addAssetCredit":
      case "removeAssetCredit": {
        label = cmd.type === "addAssetCredit" ? "Add credit" : "Remove credit";
        for (const id of cmd.assetIds) {
          const a = asset(id);
          if (cmd.role === "photographer") {
            if (cmd.type === "addAssetCredit") a.photographerId = cmd.personId;
            else if (a.photographerId === cmd.personId) a.photographerId = null;
          } else {
            const rest = (a.credits ?? []).filter((c) => !(c.personId === cmd.personId && c.role === cmd.role));
            a.credits = cmd.type === "addAssetCredit" ? [...rest, { personId: cmd.personId, role: cmd.role }] : rest;
          }
          touch("asset", id);
        }
        touch("person", cmd.personId);
        break;
      }
      case "updateAsset": {
        label = "Edit image";
        const a = asset(cmd.assetId);
        if (cmd.patch.title !== undefined) a.title = cmd.patch.title;
        if (cmd.patch.note !== undefined) a.note = cmd.patch.note;
        touch("asset", a.id);
        break;
      }
      case "createRegion": {
        label = "Draw box";
        const id = this.nextId("r");
        const z = Math.max(0, ...this.db.regions.filter((r) => r.assetId === cmd.assetId).map((r) => r.zIndex)) + 1;
        this.db.regions.push({ id, assetId: cmd.assetId, rect: finiteRect(cmd.rect), tagIds: [...cmd.tagIds], label: cmd.label ?? null, note: null, zIndex: z, version: 1, needsReview: false });
        created.push(id);
        touch("region", id);
        touch("asset", cmd.assetId);
        break;
      }
      case "updateRegion": {
        label = "Edit box";
        const r = region(cmd.regionId);
        if (cmd.patch.rect) {
          r.rect = finiteRect(cmd.patch.rect);
          r.version += 1;
        }
        if (cmd.patch.label !== undefined) r.label = cmd.patch.label;
        if (cmd.patch.note !== undefined) r.note = cmd.patch.note;
        if (cmd.patch.zIndex != null) r.zIndex = cmd.patch.zIndex;
        touch("region", r.id);
        touch("asset", r.assetId);
        break;
      }
      case "duplicateRegion": {
        label = "Duplicate box";
        const r = region(cmd.regionId);
        const id = this.nextId("r");
        const shift = (p: number, size: number) => (p + 0.02 + size <= 1 ? p + 0.02 : Math.max(0, p - 0.02));
        this.db.regions.push({ ...r, id, rect: { ...r.rect, x: shift(r.rect.x, r.rect.w), y: shift(r.rect.y, r.rect.h) }, tagIds: [...r.tagIds], zIndex: r.zIndex + 1 });
        created.push(id);
        touch("region", id);
        touch("asset", r.assetId);
        break;
      }
      case "deleteRegions":
        label = "Delete box";
        destructive = true;
        for (const id of cmd.regionIds) {
          const r = region(id);
          this.db.regions = this.db.regions.filter((x) => x.id !== id);
          touch("region", id);
          touch("asset", r.assetId);
        }
        break;
      case "removeFromLibrary":
        label = "Remove from library";
        destructive = true;
        for (const id of cmd.assetIds) {
          this.db.assets = this.db.assets.filter((a) => a.id !== id);
          this.db.regions = this.db.regions.filter((r) => r.assetId !== id);
          touch("asset", id);
        }
        break;
      case "createTag": {
        label = "Create tag";
        const facet = this.db.facets.find((f) => f.id === cmd.facetId) ?? appError({ kind: "notFound", entity: "facet", id: cmd.facetId });
        if (this.db.tags.some((t) => t.facetKey === facet.key && (t.parentId ?? null) === (cmd.parentId ?? null) && fold(t.name) === fold(cmd.name))) {
          appError({ kind: "invalid", message: `A tag named "${cmd.name}" already exists here` });
        }
        const id = this.nextId("t");
        this.db.tags.push({ id, facetKey: facet.key, parentId: cmd.parentId ?? null, name: cmd.name.trim(), color: null, aliases: [] });
        created.push(id);
        touch("tag", id);
        break;
      }
      case "createPerson": {
        label = "Add person";
        const id = this.nextId("p");
        this.db.people.push({ id, name: cmd.input.name, sortName: cmd.input.name, kind: cmd.input.kind ?? "person", birthYear: cmd.input.birthYear ?? null, deathYear: cmd.input.deathYear ?? null, country: cmd.input.country ?? null, professions: cmd.input.professions ?? ["architect"] });
        created.push(id);
        touch("person", id);
        break;
      }
      case "createProject": {
        label = "Add work";
        const id = this.nextId("b");
        const nick = cmd.input.nickname?.trim();
        this.db.projects.push({ id, name: nick || cmd.input.name, officialName: nick ? cmd.input.name : null, domain: cmd.input.domain ?? "architecture", medium: cmd.input.medium ?? null, dimensions: cmd.input.dimensions ?? null, heldAt: cmd.input.heldAt ?? null, kind: workKind(cmd.input.kind || (cmd.input.domain === "art" ? "artwork" : null)), credits: (cmd.credits ?? []).map((c) => ({ personId: c.personId, role: c.role })), yearEnd: cmd.input.yearEnd ?? null, city: cmd.input.city ?? null, region: cmd.input.region ?? null, country: cmd.input.country ?? null, status: cmd.input.status ?? null, architectIds: (cmd.credits ?? []).filter((c) => isAuthor(c.role)).map((c) => c.personId), tagIds: [] });
        created.push(id);
        touch("project", id);
        break;
      }
      case "updateProject": {
        label = "Edit work";
        const p = this.db.projects.find((x) => x.id === cmd.projectId) ?? appError({ kind: "notFound", entity: "work", id: cmd.projectId });
        const i = cmd.input;
        if (i.kind != null) p.kind = workKind(i.kind);
        const nick = i.nickname?.trim();
        Object.assign(p, { name: nick || i.name, officialName: nick && nick !== i.name ? i.name : null, yearEnd: i.yearEnd ?? null, city: i.city ?? null, region: i.region ?? null, country: i.country ?? null, status: i.status ?? null, lat: i.lat ?? null, lon: i.lon ?? null, medium: i.medium ?? null, dimensions: i.dimensions ?? null, heldAt: i.heldAt ?? null });
        if (i.domain) this.setWorkDomain(p.id, i.domain);
        touch("project", p.id);
        break;
      }
      case "setHeroAsset": {
        label = "Set hero image";
        const p = this.db.projects.find((x) => x.id === cmd.projectId) ?? appError({ kind: "notFound", entity: "work", id: cmd.projectId });
        p.heroAssetId = cmd.assetId ?? null;
        touch("project", p.id);
        break;
      }
      case "setProminent": {
        label = cmd.prominent ? "Mark as prominent" : "Unmark as prominent";
        for (const id of cmd.projectIds) {
          const p = this.db.projects.find((x) => x.id === id) ?? appError({ kind: "notFound", entity: "work", id });
          p.prominent = cmd.prominent;
          touch("project", p.id);
        }
        break;
      }
      case "setProjectCredits": {
        label = "Edit team";
        const p = this.db.projects.find((x) => x.id === cmd.projectId) ?? appError({ kind: "notFound", entity: "work", id: cmd.projectId });
        p.credits = cmd.credits.map((c) => ({ personId: c.personId, role: c.role }));
        p.architectIds = [...new Set(cmd.credits.filter((c) => isAuthor(c.role)).map((c) => c.personId))];
        touch("project", p.id);
        break;
      }
      case "createCollection": {
        label = "Create collection";
        const id = this.nextId("c");
        this.db.collections.push({ id, name: cmd.name, kind: cmd.kind, query: cmd.query ?? null, note: null, updatedAt: new Date().toISOString(), items: [] });
        created.push(id);
        touch("collection", id);
        break;
      }
      case "updateCollection": {
        label = "Edit collection";
        const c = this.db.collections.find((x) => x.id === cmd.collectionId) ?? appError({ kind: "notFound", entity: "collection", id: cmd.collectionId });
        if (cmd.name) c.name = cmd.name;
        if (cmd.note !== undefined) c.note = cmd.note;
        if (cmd.query !== undefined) c.query = cmd.query;
        touch("collection", c.id);
        break;
      }
      case "updatePerson": {
        label = "Edit person";
        const p = this.db.people.find((x) => x.id === cmd.personId) ?? appError({ kind: "notFound", entity: "person", id: cmd.personId });
        const i = cmd.input;
        Object.assign(p, { name: i.name, sortName: i.sortName ?? i.name, kind: i.kind ?? "person", country: i.country ?? null });
        touch("person", p.id);
        break;
      }
      case "setFirmMembers": {
        label = "Set firm members";
        const f = this.db.people.find((x) => x.id === cmd.firmId) ?? appError({ kind: "notFound", entity: "person", id: cmd.firmId });
        f.memberIds = [...cmd.personIds];
        touch("person", f.id);
        break;
      }
      case "deletePerson":
        label = "Delete person";
        destructive = true;
        this.db.people = this.db.people.filter((x) => x.id !== cmd.personId);
        touch("person", cmd.personId);
        break;
      case "deleteProject":
        label = "Delete work";
        destructive = true;
        this.db.projects = this.db.projects.filter((x) => x.id !== cmd.projectId);
        for (const a of this.db.assets) if (a.projectId === cmd.projectId) a.projectId = null;
        touch("project", cmd.projectId);
        break;
      case "deleteCollection":
        label = "Delete collection";
        destructive = true;
        this.db.collections = this.db.collections.filter((x) => x.id !== cmd.collectionId);
        touch("collection", cmd.collectionId);
        break;
      case "addToCollection": {
        label = "Add to collection";
        const c = this.db.collections.find((x) => x.id === cmd.collectionId) ?? appError({ kind: "notFound", entity: "collection", id: cmd.collectionId });
        for (const it of cmd.items) {
          const assetId = it.kind === "asset" ? it.id : null;
          const regionId = it.kind === "region" ? it.id : null;
          if (c.items.some((x) => x.assetId === assetId && x.regionId === regionId)) continue;
          const id = this.nextId("ci");
          c.items.push({ id, assetId, regionId, note: null });
          created.push(id);
        }
        touch("collection", c.id);
        break;
      }
      case "removeFromCollection": {
        label = "Remove from collection";
        const c = this.db.collections.find((x) => x.id === cmd.collectionId) ?? appError({ kind: "notFound", entity: "collection", id: cmd.collectionId });
        c.items = c.items.filter((x) => !cmd.itemIds.includes(x.id));
        touch("collection", c.id);
        break;
      }
      case "moveCollectionItem": {
        label = "Reorder collection";
        const c = this.db.collections.find((x) => x.items.some((i) => i.id === cmd.itemId)) ?? appError({ kind: "notFound", entity: "item", id: cmd.itemId });
        const item = c.items.find((i) => i.id === cmd.itemId)!;
        c.items = c.items.filter((i) => i.id !== cmd.itemId);
        const at = cmd.beforeItemId ? c.items.findIndex((i) => i.id === cmd.beforeItemId) : -1;
        if (at < 0) c.items.push(item);
        else c.items.splice(at, 0, item);
        touch("collection", c.id);
        break;
      }
      case "setCollectionItemNote": {
        label = "Edit note";
        const c = this.db.collections.find((x) => x.items.some((i) => i.id === cmd.itemId)) ?? appError({ kind: "notFound", entity: "item", id: cmd.itemId });
        c.items.find((i) => i.id === cmd.itemId)!.note = cmd.note ?? null;
        touch("collection", c.id);
        break;
      }
      default:
        label = cmd.type;
    }
    const after = JSON.stringify(this.db);
    this.undoStack.push({ label, before, after });
    this.redoStack = [];
    return { label, created, changes, destructive, undo: this.undoState() };
  }

  undo(): UndoResult {
    const e = this.undoStack.pop() ?? appError({ kind: "nothingToUndo" });
    this.db = JSON.parse(e.before) as MockDb;
    this.redoStack.push(e);
    return { label: e.label, changes: allChanges(), undo: this.undoState() };
  }

  redo(): UndoResult {
    const e = this.redoStack.pop() ?? appError({ kind: "nothingToUndo" });
    this.db = JSON.parse(e.after) as MockDb;
    this.undoStack.push(e);
    return { label: e.label, changes: allChanges(), undo: this.undoState() };
  }
}

function finiteRect(r: { x: number | null; y: number | null; w: number | null; h: number | null }) {
  return { x: r.x ?? 0, y: r.y ?? 0, w: r.w ?? 0, h: r.h ?? 0 };
}

function allChanges(): ChangeSet {
  return { entities: (["asset", "region", "tag", "project", "person", "collection"] as const).map((kind) => ({ kind, ids: [] })) };
}

function fieldFor(key: string) {
  return ({ elements: "element", materiality: "material", types: "type", spaces: "space", media: "media", styles: "style", ideas: "idea", locations: "location", colors: "color" } as Record<string, string>)[key] ?? key;
}

/** Mirrors archilog_core::text::plural_en. */
export function pluralEn(name: string): string {
  const and = name.indexOf(" and ");
  if (and > 0) return `${pluralEn(name.slice(0, and))} and ${pluralEn(name.slice(and + 5))}`;
  const lower = name.toLowerCase();
  const irregular: Record<string, string> = { "mixed-use": "mixed-use buildings" };
  if (irregular[lower]) return name[0] === name[0]?.toUpperCase() ? irregular[lower]![0]!.toUpperCase() + irregular[lower]!.slice(1) : irregular[lower]!;
  const i = Math.max(name.lastIndexOf(" "), name.lastIndexOf("-"));
  const head = name.slice(0, i + 1);
  const last = name.slice(i + 1);
  const l = last.toLowerCase();
  if (!l || ["housing", "mixed-use", "glass", "steel", "timber", "brick", "concrete", "series", "species"].includes(l) || (l.endsWith("s") && !l.endsWith("ss"))) return name;
  if (/[^aeou]y$/.test(l)) return `${head}${last.slice(0, -1)}ies`;
  if (/(ss|x|ch|sh|z)$/.test(l)) return `${head}${last}es`;
  return `${head}${last}s`;
}

function quote(v: string) {
  return /[\s,":]/.test(v) ? `"${v}"` : v;
}

function finish(key: string, name: string, values: FacetValueCount[], keepOrder: boolean): FacetCounts {
  const totalValues = values.filter((v) => v.count > 0).length;
  if (!keepOrder) values.sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  return { key, name, values, totalValues };
}
