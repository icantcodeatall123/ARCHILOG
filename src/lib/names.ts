// What an image or a snip is called. File names are whatever a camera or a download produced,
// so they never stand in as a name: the user's title comes first, then what the picture shows
// (its main tags, worked out in Rust as `subjects`) and where. The file name stays available in
// the info panel's location and the list view's file column.
import type { CardView, ViewerItem } from "@/ipc/types";
import { strings } from "@/strings";

const n = strings.names;

function compose(subjects: readonly string[], place: string | null | undefined, fallback: string): string {
  const [a, b] = subjects;
  const subject = a && b ? `${a} ${n.and} ${b}` : (a ?? "");
  return [subject, place].filter(Boolean).join(", ") || fallback;
}

/** The generated name: what it shows, then the building. */
export function generatedName(subjects: readonly string[], place: string | null | undefined, snip = false): string {
  // A snip always says what it is, even untagged, so it never reads as the whole building.
  if (snip) return compose(subjects.length ? subjects : [strings.annotate.untagged], place, strings.annotate.untagged);
  return compose(subjects, place, n.untitled);
}

/** A grid or list item: an image by its title, a snip by what it marks. */
export function cardName(card: Pick<CardView, "kind" | "title" | "subjects" | "building">): string {
  if (card.kind === "r") return generatedName(card.subjects, card.building?.name, true);
  return card.title?.trim() || generatedName(card.subjects, card.building?.name);
}

/** An image in the viewer. */
export function itemName(item: Pick<ViewerItem, "title" | "subjects" | "buildings">): string {
  return item.title?.trim() || generatedName(item.subjects, item.buildings[0]?.name);
}
