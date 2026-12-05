// Lengths on a drawing (D-142): what a person types for a length they know, and how a measured
// length reads.
import type { LengthUnit } from "@/ipc/types";

/** Meters in one of each unit. */
export const METERS: Record<LengthUnit, number> = { mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 };

const UNIT_WORDS: [RegExp, LengthUnit][] = [
  [/^(mm|millimet(er|re)s?)$/, "mm"],
  [/^(cm|centimet(er|re)s?)$/, "cm"],
  [/^(m|met(er|re)s?)$/, "m"],
  [/^(in|inch|inches|"|″)$/, "in"],
  [/^(ft|foot|feet|'|′)$/, "ft"],
];

const NUMBER = String.raw`(\d+(?:\.\d+)?|\.\d+)`;
const FEET = String.raw`(?:ft|feet|foot|'|′)`;
const INCHES = String.raw`(?:in|inch|inches|"|″)`;

/**
 * A typed length: `6 m`, `6m`, `600 cm`, `20 ft`, `20'`, `20' 6"`, `20 ft 6 in`, `246"`, `6,5 m`.
 * A bare number is in `fallback`. Gives meters and the unit to show lengths in, or null when it
 * is not a length above zero.
 */
export function parseLength(text: string, fallback: LengthUnit = "m"): { meters: number; unit: LengthUnit } | null {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/,/g, ".")
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ");
  if (!t) return null;
  const feetInches = new RegExp(`^${NUMBER} ?${FEET} ?${NUMBER} ?${INCHES}?$`).exec(t);
  if (feetInches) {
    const meters = Number(feetInches[1]) * METERS.ft + Number(feetInches[2]) * METERS.in;
    return meters > 0 && Number.isFinite(meters) ? { meters, unit: "ft" } : null;
  }
  const one = new RegExp(`^${NUMBER} ?([a-z'"′″]*)$`).exec(t);
  if (!one) return null;
  const n = Number(one[1]);
  const word = one[2] ?? "";
  const unit = word ? UNIT_WORDS.find(([re]) => re.test(word))?.[1] : fallback;
  if (!unit || !(n > 0) || !Number.isFinite(n)) return null;
  return { meters: n * METERS[unit], unit };
}

/** A length as it reads in a unit: `4.25 m`, `425 cm`, `13 ft 11 in`. */
export function formatLength(meters: number, unit: LengthUnit): string {
  if (unit === "ft") {
    const inches = Math.round(meters / METERS.in);
    const ft = Math.floor(inches / 12);
    const rest = inches - ft * 12;
    if (ft === 0) return `${rest} in`;
    return rest ? `${ft.toLocaleString()} ft ${rest} in` : `${ft.toLocaleString()} ft`;
  }
  const v = meters / METERS[unit];
  const digits = unit === "mm" ? 0 : unit === "m" ? (v < 10 ? 2 : 1) : 1;
  return `${v.toLocaleString(undefined, { maximumFractionDigits: digits })} ${unit}`;
}
