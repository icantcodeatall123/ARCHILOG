import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Concentric radius: an inner element's radius equals the outer radius minus the padding
 * between them, never below zero. Pass CSS lengths or numbers (px).
 */
export function concentric(outer: number | string, padding: number | string): string {
  const o = typeof outer === "number" ? `${outer}px` : outer;
  const p = typeof padding === "number" ? `${padding}px` : padding;
  return `max(0px, calc(${o} - ${p}))`;
}
