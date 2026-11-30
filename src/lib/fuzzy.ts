// Small fuzzy matcher for type-ahead: accent- and case-insensitive; prefers prefix and word
// starts, then substrings, then in-order subsequences.
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ø/gi, "o")
    .replace(/æ/gi, "ae")
    .toLowerCase();

export function score(query: string, text: string): number {
  const q = fold(query.trim());
  if (!q) return 1;
  const t = fold(text);
  if (t === q) return 100;
  if (t.startsWith(q)) return 80 - Math.min(20, t.length - q.length) / 2;
  if (t.split(/[\s\-/]+/).some((w) => w.startsWith(q))) return 60;
  const i = t.indexOf(q);
  if (i >= 0) return 40 - Math.min(20, i);
  // Subsequence
  let j = 0;
  for (const c of t) if (c === q[j]) j++;
  return j === q.length ? 10 : 0;
}

/** Best score over a name and its aliases. */
export function scoreAll(query: string, name: string, aliases: readonly string[] = []): number {
  let best = score(query, name);
  for (const a of aliases) best = Math.max(best, score(query, a) - 5);
  return best;
}
