// Suggestions for the search field: field names, then values of the field being typed.
// Pure; the values come from the index counts already loaded for the index menu.
import { quoteValue } from "@/lib/queryText";
import type { FacetCounts } from "@/ipc/types";

export type Suggestion = {
  /** What the list shows. */
  label: string;
  /** Where it comes from ("Elements", "Field", …). */
  detail: string;
  /** Replaces the token under the caret. */
  insert: string;
  count?: number;
};

/** Query field → facet key in the index counts. */
const FIELD_FACET: Record<string, string> = {
  element: "elements",
  material: "materiality",
  type: "types",
  space: "spaces",
  media: "media",
  style: "styles",
  idea: "ideas",
  architect: "architects",
  building: "buildings",
  photographer: "photographers",
  city: "cities",
  country: "countries",
  collection: "collections",
  decade: "decade",
  orientation: "orientation",
  status: "status",
};

const FIXED: Record<string, string[]> = {
  is: ["favorite", "untagged", "missing", "cloud", "duplicate", "offline"],
  has: ["snips", "building", "tags", "note", "gps"],
  needs: ["review"],
  color: ["red", "orange", "yellow", "green", "blue", "purple", "pink", "brown", "black", "gray", "white"],
  tone: ["light", "dark", "warm", "cool", "mono"],
};

/** Fields in the order they are offered, with an example for the help list. */
export const FIELDS: { name: string; example: string }[] = [
  { name: "element", example: "element:beam" },
  { name: "architect", example: 'architect:"peter zumthor"' },
  { name: "building", example: 'building:"therme vals"' },
  { name: "material", example: "material:concrete" },
  { name: "type", example: "type:museum" },
  { name: "space", example: "space:courtyard" },
  { name: "media", example: "media:section" },
  { name: "style", example: "style:brutalism" },
  { name: "idea", example: "idea:threshold" },
  { name: "city", example: "city:porto" },
  { name: "state", example: "state:missouri" },
  { name: "country", example: "country:japan" },
  { name: "year", example: "year:1960..1975" },
  { name: "decade", example: "decade:1970s" },
  { name: "collection", example: "collection:lecture" },
  { name: "photographer", example: 'photographer:"hélène binet"' },
  { name: "folder", example: 'folder:"refs/stairs"' },
  { name: "color", example: "color:red" },
  { name: "tone", example: "tone:warm" },
  { name: "orientation", example: "orientation:portrait" },
  { name: "is", example: "is:favorite" },
  { name: "has", example: "has:snips" },
  { name: "needs", example: "needs:review" },
];

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export { quoteValue };

/** The token under the caret: its start and text (quotes count as part of the token). */
export function tokenAt(text: string, caret: number): { start: number; token: string } {
  let start = 0;
  let quoted = false;
  for (let i = 0; i < caret; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && /\s/.test(c ?? "")) start = i + 1;
  }
  return { start, token: text.slice(start, caret) };
}

// Folded labels are computed once per index-counts result (the field asks on every key press).
type Value = FacetCounts["values"][number];
const folded = new WeakMap<Value, { l: string; words: string[] }>();
function prep(v: Value) {
  let f = folded.get(v);
  if (!f) {
    const l = fold(v.label);
    f = { l, words: l.split(/[\s-]+/) };
    folded.set(v, f);
  }
  return f;
}

function rank(v: Value, q: string): number {
  const { l, words } = prep(v);
  if (!q) return 1;
  if (l === q) return 4;
  if (l.startsWith(q)) return 3;
  if (words.some((w) => w.startsWith(q))) return 2;
  return l.includes(q) ? 1 : 0;
}

/** Suggestions for the token under the caret. */
export function suggest(text: string, caret: number, counts: FacetCounts[], limit = 8): Suggestion[] {
  const { token } = tokenAt(text, caret);
  const neg = token.startsWith("-") ? "-" : "";
  const body = token.slice(neg.length);
  const colon = body.indexOf(":");
  const byKey = new Map(counts.map((f) => [f.key, f]));

  if (colon >= 0) {
    const field = body.slice(0, colon).toLowerCase();
    // After a comma or a plus, suggest for the value being typed and keep what came before.
    let cut = colon;
    let quoted = false;
    for (let i = colon + 1; i < body.length; i++) {
      if (body[i] === '"') quoted = !quoted;
      else if (!quoted && (body[i] === "," || body[i] === "+")) cut = i;
    }
    const kept = body.slice(0, cut + 1);
    const q = fold(body.slice(cut + 1).replace(/"/g, ""));
    if (FIXED[field]) {
      return FIXED[field]
        .filter((v) => v.startsWith(q))
        .map((v) => ({ label: v, detail: field, insert: `${neg}${kept}${v} ` }));
    }
    const facet = byKey.get(FIELD_FACET[field] ?? field);
    if (!facet) return [];
    return facet.values
      .map((v) => ({ v, r: rank(v, q) }))
      .filter((x) => x.r > 0)
      .sort((a, b) => b.r - a.r || b.v.count - a.v.count || a.v.label.localeCompare(b.v.label))
      .slice(0, limit)
      .map(({ v }) => ({ label: v.label, detail: facet.name, insert: `${neg}${kept}${quoteValue(v.label)} `, count: v.count }));
  }

  const q = fold(body.replace(/"/g, ""));
  if (q.length < 1 || body.startsWith('"')) return [];
  const fields: Suggestion[] = FIELDS.filter((f) => f.name.startsWith(q)).map((f) => ({ label: `${f.name}:`, detail: f.example, insert: `${neg}${f.name}:` }));
  // Values across facets ("beam" → element:beam), most used first.
  const values: (Suggestion & { r: number })[] = [];
  for (const [field, key] of Object.entries(FIELD_FACET)) {
    const facet = byKey.get(key);
    if (!facet || ["decade", "orientation", "status"].includes(key)) continue;
    for (const v of facet.values) {
      const r = rank(v, q);
      if (r >= 2 && v.count > 0) values.push({ label: v.label, detail: facet.name, insert: `${neg}${field}:${quoteValue(v.label)} `, count: v.count, r });
    }
  }
  values.sort((a, b) => b.r - a.r || (b.count ?? 0) - (a.count ?? 0) || a.label.localeCompare(b.label));
  return [...fields.slice(0, 3), ...values.slice(0, limit - Math.min(3, fields.length)).map(({ r: _r, ...s }) => s)];
}

/** Replace the token under the caret with a suggestion; returns the new text and caret. */
export function apply(text: string, caret: number, s: Suggestion): { text: string; caret: number } {
  const { start } = tokenAt(text, caret);
  // Drop the rest of the token after the caret too, keeping quoted phrases whole.
  let end = start;
  let quoted = false;
  for (; end < text.length; end++) {
    const c = text[end];
    if (c === '"') quoted = !quoted;
    else if (!quoted && /\s/.test(c ?? "")) break;
  }
  end = Math.max(end, caret);
  const next = text.slice(0, start) + s.insert + text.slice(end).replace(/^\s+/, "");
  return { text: next, caret: start + s.insert.length };
}
