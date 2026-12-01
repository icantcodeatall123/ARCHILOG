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
