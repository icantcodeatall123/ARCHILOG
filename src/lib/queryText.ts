// Reading and rewriting query text on the client: the filters shown as chips, the page title,
// and adding a filter from the sidebar. The grammar itself lives in Rust
// (crates/archilog-core/src/query/parser.rs); this mirrors only its shape:
//   -?field:value[,value][+value…]   "a phrase"   word
// `,` is OR inside a field, `+` is AND inside a field (`element:arch+ceiling`).

const CLAUSE = /-?[A-Za-z][\w-]*:(?:"[^"]*"|[^\s",+]+)(?:[,+](?:"[^"]*"|[^\s",+]+))*|"[^"]*"|\S+/g;
const FIELD = /^(-?)([A-Za-z][\w-]*):(.+)$/s;

/** The clauses of a query as typed. */
export function clausesOf(q: string): string[] {
  return q.match(CLAUSE) ?? [];
}

/** Quote a value for the query language when it needs it. */
export function quoteValue(v: string): string {
  return /[\s,+":()]/.test(v) ? `"${v.replace(/"/g, "")}"` : v;
}

/** One filter: a field with its AND groups (each a list of alternatives), or free text. */
export type Part = {
  negated: boolean;
  /** Lowercase field name, or null for free text. */
  field: string | null;
  /** Field: values that must all match; each entry lists alternatives (OR). Text: [[the text]]. */
  groups: string[][];
  /** Free text exactly as typed (quotes and sign included). */
  raw?: string;
};

function split(s: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (const c of s) {
    if (c === '"') quoted = !quoted;
    if (c === sep && !quoted) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.filter(Boolean);
}

const unquote = (v: string) => v.replace(/^"|"$/g, "");

function parseClause(c: string): Part {
  const m = FIELD.exec(c);
  // `D:\refs` is a drive path typed as text, not a field named `d`.
  if (!m || (m[2]!.length === 1 && /^[\\/]/.test(m[3]!))) {
    const negated = c.length > 1 && c.startsWith("-");
    return { negated, field: null, groups: [[unquote(negated ? c.slice(1) : c)]], raw: c };
  }
  return { negated: m[1] === "-", field: m[2]!.toLowerCase(), groups: split(m[3]!, "+").map((g) => split(g, ",").map(unquote)) };
}

const sameGroup = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v.toLowerCase() === b[i]!.toLowerCase());

/** The filters of a query. Clauses on the same field and sign fold into one, without repeats. */
export function partsOf(q: string): Part[] {
  const out: Part[] = [];
  for (const c of clausesOf(q)) {
    const p = parseClause(c);
    const same = p.field ? out.find((o) => o.field === p.field && o.negated === p.negated) : undefined;
    if (!same) out.push(p);
    else for (const g of p.groups) if (!same.groups.some((x) => sameGroup(x, g))) same.groups.push(g);
  }
  return out;
}

/** Query text for filters: one clause per field, its values joined with `+`. */
export function textOf(parts: Part[]): string {
  return parts
    .filter((p) => p.groups.length > 0)
    .map((p) => (p.field ? `${p.negated ? "-" : ""}${p.field}:${p.groups.map((g) => g.map(quoteValue).join(",")).join("+")}` : (p.raw ?? "")))
    .join(" ");
}

/** Add a clause to a query. A field already filtered on gains the value: `element:arch+ceiling`. */
export function addClause(query: string, clause: string): string {
  return textOf(partsOf(`${query} ${clause}`));
}

/** Remove one value (AND group) of one filter. */
export function removeGroup(query: string, part: number, group: number): string {
  const parts = partsOf(query);
  parts[part]?.groups.splice(group, 1);
  return textOf(parts);
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A query as a heading: the field once, then its values. `element:arch+ceiling material:brick`
 * reads "Element: arch + ceiling / Material: brick". `or` joins alternatives, `not` marks an
 * excluded filter (both come from the UI strings).
 */
export function titleOf(query: string, words: { or: string; not: string }): string {
  const parts = partsOf(query);
  const out: string[] = [];
  let text: string[] = [];
  const flush = () => {
    if (text.length) out.push(text.join(" "));
    text = [];
  };
  for (const p of parts) {
    if (!p.field) {
      text.push(p.raw ?? "");
      continue;
    }
    flush();
    const values = p.groups.map((g) => g.join(` ${words.or} `)).join(" + ");
    out.push(`${p.negated ? `${words.not} ` : ""}${capitalize(p.field)}: ${values}`);
  }
  flush();
  return out.join(" / ");
}

/** The same clause with the opposite sign. */
export const negate = (clause: string): string => (clause.startsWith("-") ? clause.slice(1) : `-${clause}`);

/** Where a one-value clause (`element:Arch`, `-has:snips`) sits in a query, if it is there. */
export function findClause(query: string, clause: string): { part: number; group: number } | null {
  const want = parseClause(clause);
  const value = want.groups[0];
  if (!want.field || !value) return null;
  const parts = partsOf(query);
  for (let pi = 0; pi < parts.length; pi++) {
    const p = parts[pi]!;
    if (p.field !== want.field || p.negated !== want.negated) continue;
    const gi = p.groups.findIndex((g) => sameGroup(g, value));
    if (gi >= 0) return { part: pi, group: gi };
  }
  return null;
}

/** "on" when the query filters on the clause, "off" when it excludes it, null when neither. */
export function clauseState(query: string, clause: string): "on" | "off" | null {
  return findClause(query, clause) ? "on" : findClause(query, negate(clause)) ? "off" : null;
}

/**
 * A pick in the sidebar. A value that is not in the query is added (excluded, with `exclude`).
 * Picking one that is there takes it out again, whichever way it was in; picking a filtered-on
 * value with `exclude` turns it into an exclusion.
 */
export function toggleClause(query: string, clause: string, exclude = false): string {
  const state = clauseState(query, clause);
  const without = (q: string, c: string) => {
    const at = findClause(q, c);
    return at ? removeGroup(q, at.part, at.group) : q;
  };
  const rest = without(without(query, clause), negate(clause));
  if (!state) return addClause(rest, exclude ? negate(clause) : clause);
  if (state === "on" && exclude) return addClause(rest, negate(clause));
  return textOf(partsOf(rest));
}

// Picks in the Elements menu (D-147). Within one field the picks are alternatives (any of them,
// `element:beam,column`); across fields, all must match. A value left out (Alt) goes into the
// field's excluded part, also as an alternative (`-element:door,window`: neither). `has:`, `is:`
// and `needs:` take one value each, so their picks are joined with `+` (all of them).
const ONE_VALUE = new Set(["has", "is", "needs"]);

type Pick = { field: string; negated: boolean; value: string };

/** The field values a menu value stands for: one, or several (a place is its city and its state). */
function picksOf(clause: string): Pick[] {
  return clausesOf(clause)
    .map(parseClause)
    .filter((p) => p.field && p.groups[0]?.[0])
    .map((p) => ({ field: p.field!, negated: p.negated, value: p.groups[0]![0]! }));
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function holds(parts: Part[], k: Pick, negated: boolean): boolean {
  return parts.some((p) => p.field === k.field && p.negated === negated && p.groups.some((g) => g.some((v) => same(v, k.value))));
}

/** "on" when every value it stands for is picked, "off" when every one is left out. */
export function pickState(query: string, clause: string): "on" | "off" | null {
  const parts = partsOf(query);
  const ks = picksOf(clause);
  if (!ks.length) return null;
  if (ks.every((k) => holds(parts, k, k.negated))) return "on";
  if (ks.every((k) => holds(parts, k, !k.negated))) return "off";
  return null;
}

/** A pick: in (or left out, with `exclude`) when it is not already, out again when it is. */
export function togglePick(query: string, clause: string, exclude = false): string {
  const ks = picksOf(clause);
  if (!ks.length) return query;
  const already = pickState(query, clause) === (exclude ? "off" : "on");
  let parts = partsOf(query);
  for (const k of ks) {
    // Out of every part of its field, either sign.
    parts = parts.map((p) => (p.field === k.field ? { ...p, groups: p.groups.map((g) => g.filter((v) => !same(v, k.value))).filter((g) => g.length > 0) } : p)).filter((p) => !p.field || p.groups.length > 0);
    if (already) continue;
    const negated = k.negated !== exclude;
    const part = parts.find((p) => p.field === k.field && p.negated === negated);
    if (!part) parts.push({ field: k.field, negated, groups: [[k.value]] });
    else if (ONE_VALUE.has(k.field)) part.groups.push([k.value]);
    else part.groups[0]!.push(k.value);
  }
  return textOf(parts);
}
