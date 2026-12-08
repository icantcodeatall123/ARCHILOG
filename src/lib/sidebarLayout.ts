// The library sidebar's sections: which are on and in what order (D-145). The user arranges them
// with the pencil at the bottom of the sidebar; the arrangement is kept in the settings.

/** The sections on by default, in their default order. Any other section starts off. */
export const DEFAULT_SIDEBAR = ["elements", "architects", "kinds", "materiality", "types", "spaces", "media", "styles", "ideas", "cities", "countries", "photographers", "decade", "colors", "orientation", "has-boxes", "status", "collections"];

/**
 * Never offered, being the cities and countries again: places as a tree (which a flat list mixes
 * up), and locations, the place tags of images with no work, already counted in both.
 */
const NOT_OFFERED = new Set(["places", "locations"]);

export type SidebarSection = { key: string; name: string; shown: boolean };

/**
 * Every section the sidebar can show, in the user's order, each marked on or off. A section the
 * saved order does not name (a facet made since, or nothing arranged yet) follows in its default
 * place, on only if it is on by default.
 */
export function sidebarSections(available: { key: string; name: string }[], order: string[], hidden: string[]): SidebarSection[] {
  const offered = available.filter((f) => !NOT_OFFERED.has(f.key));
  const placed = order.map((k) => offered.find((f) => f.key === k)).filter((f): f is { key: string; name: string } => !!f);
  const rank = (k: string) => {
    const i = DEFAULT_SIDEBAR.indexOf(k);
    return i >= 0 ? i : DEFAULT_SIDEBAR.length;
  };
  const rest = offered.filter((f) => !order.includes(f.key)).sort((a, b) => rank(a.key) - rank(b.key));
  return [...placed.map((f) => ({ key: f.key, name: f.name, shown: !hidden.includes(f.key) })), ...rest.map((f) => ({ key: f.key, name: f.name, shown: DEFAULT_SIDEBAR.includes(f.key) }))];
}

/** The settings that keep an arrangement: the whole order and what is off. */
export function sidebarPatch(sections: SidebarSection[]): { sidebarOrder: string[]; sidebarHidden: string[] } {
  return { sidebarOrder: sections.map((s) => s.key), sidebarHidden: sections.filter((s) => !s.shown).map((s) => s.key) };
}

/** The arrangement is the default one: nothing to reset. */
export function isDefaultSidebar(sections: SidebarSection[]): boolean {
  const shown = sections.filter((s) => s.shown).map((s) => s.key);
  const expected = DEFAULT_SIDEBAR.filter((k) => sections.some((s) => s.key === k));
  return shown.length === expected.length && shown.every((k, i) => k === expected[i]);
}

/** Move a section up or down the list by one place. */
export function moveSection(sections: SidebarSection[], index: number, by: -1 | 1): SidebarSection[] {
  const j = index + by;
  if (j < 0 || j >= sections.length) return sections;
  const next = [...sections];
  [next[index], next[j]] = [next[j]!, next[index]!];
  return next;
}
