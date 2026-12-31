// Choosing photos on a memory card (D-173): how they are laid out by day, and what a click selects.
import type { CardPhotoInfo } from "@/ipc/types";

export type Day = { key: string; label: string; photos: CardPhotoInfo[] };
export type Row = { kind: "day"; day: Day } | { kind: "photos"; key: string; photos: CardPhotoInfo[] };

const DAY: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric" };

/** Photos by the day they were taken, in the order they come in. */
export function byDay(photos: CardPhotoInfo[]): Day[] {
  const days: Day[] = [];
  for (const p of photos) {
    const d = new Date(p.taken);
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    if (days.at(-1)?.key !== key) days.push({ key, label: d.toLocaleDateString(undefined, DAY), photos: [] });
    days.at(-1)!.photos.push(p);
  }
  return days;
}

export function toRows(days: Day[], columns: number): Row[] {
  const rows: Row[] = [];
  for (const day of days) {
    rows.push({ kind: "day", day });
    for (let i = 0; i < day.photos.length; i += columns) rows.push({ kind: "photos", key: `${day.key}-${i}`, photos: day.photos.slice(i, i + columns) });
  }
  return rows;
}

/** What "all" means: everything the library doesn't have, or everything when it has it all. */
export function selectable(photos: CardPhotoInfo[]): CardPhotoInfo[] {
  const fresh = photos.filter((p) => !p.known);
  return fresh.length ? fresh : photos;
}

/** Add all of these to a selection, or take them out when they are all in it. */
export function toggleAll(selection: ReadonlySet<string>, photos: CardPhotoInfo[]): Set<string> {
  const next = new Set(selection);
  const some = selectable(photos);
  const all = some.every((p) => next.has(p.id));
  for (const p of all ? photos : some) {
    if (all) next.delete(p.id);
    else next.add(p.id);
  }
  return next;
}

/** Everything between two photos, both included. */
export function between(photos: CardPhotoInfo[], a: string, b: string): string[] {
  const [i, j] = [a, b].map((id) => photos.findIndex((p) => p.id === id)) as [number, number];
  if (i < 0 || j < 0) return [b];
  return photos.slice(Math.min(i, j), Math.max(i, j) + 1).map((p) => p.id);
}
