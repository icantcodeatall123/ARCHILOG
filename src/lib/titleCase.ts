// Headers are set in title case: "Architects and Artists", "Kind of Work". Copy in strings.ts
// and names from the library stay in sentence case; a header is turned as it is shown.

/** Words that stay small inside a header (the first and last word are always capitalized). */
const SMALL = new Set(["a", "an", "and", "as", "at", "but", "by", "for", "from", "if", "in", "into", "it", "its", "nor", "of", "on", "or", "per", "the", "to", "via", "vs", "with"]);

/**
 * A header in title case. Only plain lowercase words are touched, so a name that already has its
 * own capitals ("iPhone", "van der Rohe" inside quotes) is left as written, and so is anything
 * inside quotation marks (a tag or a collection the user named).
 */
export function titleCase(text: string | null | undefined): string {
  if (!text) return "";
  const words = text.split(" ");
  let quoted = false;
  return words
    .map((word, i) => {
      const opens = /^[“"‘]/.test(word);
      const closes = /[”"’][.,:;?!]*$/.test(word);
      const inside = quoted || opens;
      if (opens && !closes) quoted = true;
      else if (closes) quoted = false;
      if (inside || !/^[a-z][a-z'’-]*[.,:;?!]?$/.test(word)) return word;
      const bare = word.replace(/[.,:;?!]$/, "");
      if (i > 0 && i < words.length - 1 && SMALL.has(bare)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}
