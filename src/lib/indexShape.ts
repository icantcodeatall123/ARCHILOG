// How the index is arranged (D-135): facets grouped by the question they answer, values as
// trees or as an A to Z list. Shared by the Index menu and the full Index page.
import type { FacetValueCount } from "@/ipc/types";
import { strings } from "@/strings";

export type IndexLink = { key: string; label: string; to: string; query?: string };
export type IndexGroup = { key: string; label: string; facets: string[]; links?: IndexLink[] };

/** Facets whose values nest (groups, tags under tags, country › state › city). */
export const TREE_FACETS = new Set(["elements", "materiality", "types", "spaces", "media", "places", "medium", "subjects", "movements"]);

/** Facets never listed on their own: they live inside another (Places) or are not for browsing. */
export const HIDDEN_FACETS = new Set(["cities", "countries", "orientation", "has-boxes", "status", "locations"]);

/** Facets whose values keep the order they come in (colors in the order of the spectrum). */
export const ORDERED_FACETS = new Set(["colors"]);

/** Facets whose values are colors, shown with a swatch (D-141; set by hand, D-146). */
export const SWATCH_FACETS = new Set(["colors"]);

/** The rail: what the image shows, what the work is, who, where, when, how, yours, across. */
export function indexGroups(): IndexGroup[] {
  const g = strings.index.groups;
  return [
    { key: "parts", label: g.parts, facets: ["elements", "spaces", "materiality"], links: [{ key: "atlas", label: strings.atlas.title, to: "/atlas" }] },
    { key: "what", label: g.what, facets: ["subjects", "types", "medium", "buildings", "kinds"], links: [
        { key: "prominent", label: strings.index.prominent, to: "/browse", query: "is:prominent" },
        { key: "element-images", label: strings.index.elementImages, to: "/browse", query: "is:element" },
      ] },
    { key: "who", label: g.who, facets: ["architects", "photographers"] },
    { key: "where", label: g.where, facets: ["places", "museums"] },
    { key: "when", label: g.when, facets: ["decade"], links: [{ key: "timeline", label: strings.timeline.title, to: "/timeline" }] },
    { key: "how", label: g.how, facets: ["styles", "movements", "ideas", "media", "colors"] },
    {
      key: "yours",
      label: g.yours,
      facets: ["collections"],
      links: [
        { key: "favorites", label: strings.index.favorites, to: "/browse", query: "is:favorite" },
        { key: "inbox", label: strings.index.inbox, to: "/inbox" },
        { key: "missing", label: strings.index.missing, to: "/missing" },
      ],
    },
    { key: "across", label: g.across, facets: ["general", "combinations"] },
  ];
}

/** Links that only lead somewhere while a facet is in the index (the atlas is about elements). */
export const LINK_NEEDS: Record<string, string> = { atlas: "elements", "element-images": "elements" };

/** Every facet key the groups above name. A facet the user made goes under "More". */
export const GROUPED_FACETS = new Set(indexGroups().flatMap((g) => g.facets));

export type TreeRow = FacetValueCount & { depth: number };

/**
 * Values in tree order: each one followed by those under it, siblings A to Z. With `keep`, only
 * the values it accepts and whatever leads to them (so a parent stays above a child that matches).
 */
export function treeRows(values: FacetValueCount[], keep?: (v: FacetValueCount) => boolean): TreeRow[] {
  const ids = new Set(values.map((v) => v.id));
  const kids = new Map<string | null, FacetValueCount[]>();
  for (const v of values) {
    const p = v.parentId && ids.has(v.parentId) ? v.parentId : null;
    kids.set(p, [...(kids.get(p) ?? []), v]);
  }
  for (const list of kids.values()) list.sort((a, b) => collator.compare(a.label, b.label));
  const out: TreeRow[] = [];
  const walk = (parent: string | null, depth: number): boolean => {
    let any = false;
    for (const v of kids.get(parent) ?? []) {
      const at = out.length;
      out.push({ ...v, depth });
      const below = walk(v.id, depth + 1);
      if (keep && !keep(v) && !below) out.length = at;
      else any = true;
    }
    return any;
  };
  walk(null, 0);
  return out;
}

/**
 * Rows cut into the runs that belong together, so a column never starts in the middle of one
 * (D-143): a tree's group with everything under it, a letter with its names. A plain list is one
 * row to a run.
 */
export function blocksOf<T extends { depth?: number; heading?: boolean }>(rows: T[], tree: boolean): T[][] {
  const lettered = rows.some((r) => r.heading);
  const out: T[][] = [];
  for (const r of rows) {
    const starts = lettered ? !!r.heading : tree ? (r.depth ?? 0) === 0 : true;
    if (starts || !out.length) out.push([r]);
    else out[out.length - 1]!.push(r);
  }
  return out;
}

const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
export const ALPHABET = ["#", ...LETTERS];

/** The index letter of a label: Ø under O, Ł under L; digits and other scripts under #. */
export function letterOf(label: string): string {
  const ch = label.trim().charAt(0);
  return LETTERS.find((l) => collator.compare(ch, l) === 0) ?? "#";
}

/** A to Z, # first. */
export function byLetter<T extends { label: string }>(vs: T[]): T[] {
  const keyed = vs.map((v) => ({ v, letter: letterOf(v.label) }));
  keyed.sort((a, b) => (a.letter === b.letter ? collator.compare(a.v.label, b.v.label) : a.letter === "#" ? -1 : b.letter === "#" ? 1 : a.letter.localeCompare(b.letter)));
  return keyed.map((k) => k.v);
}

/** Letter headings for an A to Z list: # first, then A to Z, each heading exactly once. */
export function withLetters<T extends { id: string; label: string; heading?: boolean }>(vs: T[]): (T | (T & { heading: true }))[] {
  const out: (T | (T & { heading: true }))[] = [];
  let last = "";
  for (const v of byLetter(vs)) {
    const letter = letterOf(v.label);
    if (letter !== last) {
      out.push({ ...v, id: `letter-${letter}`, label: letter, heading: true });
      last = letter;
    }
    out.push(v);
  }
  return out;
}

/** Every decade from the first to the last with images, the empty ones too, so gaps show. */
export function decadeSpan(values: FacetValueCount[]): { decade: number; value: FacetValueCount | null }[] {
  const by = new Map(values.filter((v) => /^-?\d+$/.test(v.id)).map((v) => [Number(v.id), v]));
  if (!by.size) return [];
  const all = [...by.keys()];
  const out: { decade: number; value: FacetValueCount | null }[] = [];
  for (let d = Math.min(...all); d <= Math.max(...all); d += 10) out.push({ decade: d, value: by.get(d) ?? null });
  return out;
}
